const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { z } = require('zod');
const { planSchema, validatePlan } = require('./plan.cjs');
const { compileContent, evidenceFor } = require('./content-plan.cjs');
const { applyDesign } = require('./model-contracts.cjs');
const { campaignPrompt, usesCampaignIdentity, campaignVisualSchema, campaignBackdropSchema } = require('./campaign-contract.cjs');
const { storefrontContentSchema, normalizeStudioContent } = require('./storefront-contract.cjs');
const { usesNarrativePage } = require('./narrative-contract.cjs');
const { compileNarrative } = require('./narrative-plan.cjs');
const { prepareVisualReferences } = require('./visual-skill.cjs');
const { askJson, writeJson } = require('./qwen-provider.cjs');
const { stages, nextStage, cachedStage } = require('./stage-cache.cjs');
const { referenceRepairTargets, applyReferenceRepair, referenceRepairPrompt } = require('./studio-reference-repair.cjs');
const { outlineRevisionInput } = require('./studio-outline-revision.cjs');
const { moduleTypeIssue, moduleSchemaFeedback } = require('./studio-module-feedback.cjs');
const { layoutRepairContext, applyLayoutRepair, normalizeLayoutResponse, reviseLayoutAdditions,
  layoutRevisionTargets, layoutBudgetOptions, layoutTypeOptions, applyLayoutBudgetChoice, layoutRepairPrompt, layoutRevisionPrompt, layoutBudgetPrompt } = require('./studio-layout-repair.cjs');

const creativeSchema = z.object({
  concept: z.string().trim().min(1).max(100), reason: z.string().trim().min(1).max(300),
  style: planSchema.shape.style,
  anchors: z.array(z.string().trim().min(1).max(120)).min(1).max(3),
  content: z.unknown(),
});

// An otherwise substantive draft may omit module copy or need field corrections.
// Keep that draft for the existing design pass; it is never executable.
// Empty/malformed responses still stop instead of fabricating missing content.
const reviewDraftSchema = creativeSchema.extend({
  concept: z.string().trim().min(1).max(1000),
  reason: z.string().trim().min(1).max(3000),
  content: z.object({
    narrative: z.string().trim().min(1),
    reason: z.string().trim().min(1),
    reference: z.object({ id: z.string().min(1) }).passthrough(),
    pageDesign: z.object({}).passthrough(),
    collection: z.array(z.object({ id: z.string().min(1), category: z.string().min(1), appearance: z.string().min(1) }).passthrough()).min(1).max(48),
    modules: z.array(z.object({ type: z.string().min(1), chapter: z.string().min(1), message: z.string().min(1) }).passthrough()
      .refine(m => m.type.startsWith('text.') ? m.text === undefined || typeof m.text === 'string' : Array.isArray(m.visuals))).min(1).max(32),
  }).passthrough(),
});
// Some otherwise useful responses are page outlines: renamed collection fields,
// module headings and descriptions, or modules nested under "display". They are
// evidence for the existing revision call, never a plan or an alias conversion.
const outlineDraftSchema = reviewDraftSchema.extend({
  content: reviewDraftSchema.shape.content.extend({
    collection: z.array(z.object({ id: z.string().trim().min(1).max(80) }).passthrough()).min(1).max(48),
    modules: z.array(z.object({ type: z.string().trim().min(1).max(80) }).passthrough()).min(1).max(32),
  }),
});
function reviewDraftDetails(value, profile) {
  if (reviewDraftSchema.safeParse(value).success) return { structureIssues: [] };
  if (!(profile?.studio?.version >= 2) || !outlineDraftSchema.safeParse(value).success) return null;
  const structureIssues = [];
  let count = 0;
  const text = value => typeof value === 'string' && value.trim().length > 0;
  function visit(modules, prefix, depth) {
    if (depth > 32) return false;
    for (const [index, module] of modules.entries()) {
      const location = `${prefix}.${index}`;
      if (++count > 32) return false;
      if (!module || typeof module !== 'object' || Array.isArray(module) || !text(module.type)) {
        if (depth === 0) return false;
        structureIssues.push({ path: location, reason: '此嵌套项不是模块对象；原内容保留供修订辨认，不能作为模块或画面执行。' });
        continue;
      }
      if (!(text(module.chapter) || text(module.title))
        || !(text(module.message) || text(module.description))) return false;
      if (!Array.isArray(module.visuals)) structureIssues.push({
        path: `${location}.visuals`,
        reason: '缺少逐图设计数组。按真实槽位补齐subject、evidenceIds、imageForm、copy和visualPlan；用途描述不是可执行画面。',
      });
      // Inspect only explicit module containers. Do not move nodes or interpret
      // arbitrary artwork/text as a module; the model decides the final hierarchy.
      for (const field of ['display', 'modules', 'visuals']) {
        const children = module[field];
        if (!Array.isArray(children) || !children.some(child => text(child?.type))) continue;
        structureIssues.push({
          path: `${location}.${field}`,
          reason: '包含嵌套模块。content.modules必须是按浏览顺序排列的平级数组；visuals只能存放本模块的画面，不能存放下一个模块。',
        });
        if (!visit(children, `${location}.${field}`, depth + 1)) return false;
      }
    }
    return true;
  }
  return visit(value.content.modules, 'content.modules', 0) ? { structureIssues } : null;
}
function fieldIssue(issue, value) {
  const actual = issue.path.reduce((item, key) => item?.[key], value);
  let reason = issue.message;
  if (/^content\.modules\.\d+\.type$/.test(issue.path.join('.'))) reason = moduleTypeIssue(actual).reason;
  else if (issue.code === 'too_big' || issue.code === 'too_small') {
    const limit = issue.code === 'too_big' ? `最多 ${issue.maximum}` : `至少 ${issue.minimum}`;
    reason = typeof actual === 'string' ? `${limit} 个字符，当前 ${actual.trim().length} 个`
      : Array.isArray(actual) ? `${limit} 项，当前 ${actual.length} 项` : `${limit}，当前 ${actual}`;
  } else if (actual === undefined) reason = '缺少此字段';
  else if (issue.code === 'invalid_value') reason = `只允许 ${issue.values.join(' / ')}，当前为 ${JSON.stringify(actual)}`;
  else if (issue.path.includes('evidenceIds')) reason = `当前为${JSON.stringify(actual)}；此字段只能引用输入evidence的product-*商品资料，不能填写视觉案例编号；款式放designIds，案例放visualReference.id`;
  return { path: issue.path.join('.'), reason };
}

// Source SKU observations stay in recognition.json. Creative calls receive only the
// AI-authored business scope; the program does not choose or rewrite its traits.
function creativeRecognition(recognition) {
  const scope = recognition.businessScope;
  return {
    categories: recognition.categories,
    products: recognition.categories.map(category => ({ category, description: scope.categories.find(c => c.category === category).traits })),
    observations: [], uncertainties: ['示意设计，不证明真实材质、品质或功能，不要求复刻上传SKU'],
  };
}
function compileCreativeValue(value, recognition, profile, { draft = false } = {}) {
  if(profile?.studio?.version>=2 && value && typeof value==='object') value={...value,content:normalizeStudioContent(value.content,profile,evidenceFor(recognition,profile))};
  const parsed = creativeSchema.safeParse(value);
  const issues = parsed.success ? [] : [...parsed.error.issues];
  if (profile?.studio) {
    const content = storefrontContentSchema(campaignVisualSchema, campaignBackdropSchema, { studio: true, studioVersion:profile.studio.version, allowEmptyProductReferences:profile.studio.version>=2 }).safeParse(value?.content);
    if (!content.success) issues.push(...content.error.issues.map(issue => ({ ...issue, path: ['content', ...issue.path] })));
  }
  if (issues.length) {
    const schemaIssues = issues.map(issue => fieldIssue(issue, value));
    const error = Error('整页创作字段不符合要求：' + schemaIssues.slice(0, 4).map(i => `${i.path}（${i.reason}）`).join('；') + '。已保存响应，可从本阶段继续。');
    error.schemaIssues = schemaIssues;
    const reviewDetails = profile?.studio && reviewDraftDetails(value, profile);
    if (reviewDetails) {
      if (reviewDetails.structureIssues.length) {
        error.message = '已保存整店创意草稿，但模块层级和逐图设计尚未完整。继续后会沿用已有主题与内容，修正字段和模块结构、补齐画面设计；无需重新上传图片。';
      }
      error.creativeDraft = {
        creative: structuredClone(value),
        reviewContext: { requiredChanges: { schemaIssues, ...reviewDetails,
          instruction: 'draft是已保存的创意资料，尚不可执行，可能只有章节大纲或使用了错误字段名。逐项修正schemaIssues与structureIssues，并检查全部模块而非只修第一处。collection每项明确填写category和appearance，不用classic/description/data替代约定字段；商品来源须重新对照evidence，不能凭编号猜对应关系。content.modules必须是平级模块数组，不能把下一模块塞进display/visuals。保留有价值的主题、款式和章节意图，为每个图片槽位补齐真正的visual及visualPlan，不把模块用途说明当成逐图构图。文字模块必须填写实际text字符串，不能把message或空对象当展示文案。保持用户选择，同步检查真实组件图数、商品引用、图文容量、预算、长度和事实边界，返回完整有效终稿。程序没有映射含义不确定的别名、重排模块或补造画面。',
        } },
      };
      if (draft) return error.creativeDraft;
    }
    throw error;
  }
  const creative = parsed.data;
  // This is optional display copy, never an input required for generation.
  // Keep an actual supplied summary, but do not fabricate one or block a plan
  // because the model omitted this nonessential field. Content is validated below.
  if (typeof value.revisionSummary === 'string' && value.revisionSummary.trim()) creative.revisionSummary = value.revisionSummary.trim().slice(0, 400);
  const brief = {
    version: 1, shop: { name: profile?.studio?.options.shopName || '店铺装修参考', category: recognition.categories.join('、').slice(0, 100), observations: [], uncertainties: recognition.uncertainties },
    categories: recognition.categories, theme: creative.concept, style: creative.style, navigationStyle: 'auto', featuredCategory: null,
  };
  let skeleton;
  try {
    skeleton = usesNarrativePage(profile)
      ? compileNarrative(brief, creative.content, recognition, profile)
      : compileContent(brief, creative.content, recognition, { visualProfile: profile });
  } catch (error) {
    if (profile.pageComposition === 'platform-slots-v1'
      && ['STOREFRONT_IMAGE_BUDGET', 'STOREFRONT_COPY_LAYOUT', 'STOREFRONT_PRODUCT_REFERENCES', 'STOREFRONT_STUDIO_REQUIREMENTS', 'STOREFRONT_STRUCTURE'].includes(error.code) && error.reviewDraft) {
      const { content, ...reviewContext } = error.reviewDraft;
      error.creativeDraft = { creative: { ...creative, content }, reviewContext };
      if (draft) return error.creativeDraft;
    }
    // A complete draft with a semantic validation problem belongs in the
    // existing revision pass, just like field/geometry problems. Do not discard
    // the entire response and require another content call on user continuation.
    if(!error.creativeDraft && profile?.studio && reviewDraftSchema.safeParse(value).success && error.name==='Error'
      && /方案引用|款式|经营品类|橱窗或导航|模块的图片数|圆形导航|招牌下部/.test(error.message)){
      error.creativeDraft={creative:structuredClone(value),reviewContext:{requiredChanges:{
        code:'STOREFRONT_SEMANTIC',semanticIssues:[error.message],
        instruction:'保留已有完整草稿，修正商品引用、品类覆盖或真实组件冲突，再返回完整终稿。不可猜造商品或删掉用户要求；同时检查相关画面、名称与已知事实。'
      }}};
      if(draft)return error.creativeDraft;
    }
    throw error;
  }
  return { creative: { ...creative, content: skeleton.content }, skeleton };
}

function compileCreative(value, recognition, profile, options) {
  const enrich = result => {
    if (profile?.studio?.version >= 2 && result?.reviewContext?.requiredChanges)
      result.reviewContext.requiredChanges.componentFeedback = moduleSchemaFeedback(result.creative.content, profile.studio, evidenceFor(recognition, profile));
    return result;
  };
  try { return enrich(compileCreativeValue(value, recognition, profile, options)); }
  catch (error) { enrich(error.creativeDraft); throw error; }
}

async function planCampaign(run, profile, save, { fetcher, reuse, setStage }) {
  const preserveProducts = !!profile.studio?.options.preserveProducts;
  const recognition = preserveProducts ? run.state.recognition : creativeRecognition(run.state.recognition);
  const businessScope = run.state.recognition.businessScope;
  const visual = await prepareVisualReferences(profile, { includePage: true });
  const productAttachments = preserveProducts ? await Promise.all(run.state.inputs.map(async (input,index)=>({
    imageIndex:index+1, attachment:visual.images.length+index+1, role:'原商品身份依据；保留商品，不继承拍摄背景',
    data:'data:image/jpeg;base64,'+(await require('sharp')(path.join(run.folder,input.file)).resize({width:1400,height:2400,fit:'inside',withoutEnlargement:true}).jpeg({quality:90}).toBuffer()).toString('base64'),
  }))) : [];
  const context = {
    businessScope, evidence: evidenceFor(recognition, profile),
    visualReferences: visual.references, pageReferences: visual.pageReferences,
    attachmentRoles: preserveProducts ? 'visualReferences和pageReferences仅用于设计表现；productAttachments是上传的原商品图片，商品身份以它们和对应evidence为准。' : '附图均为视觉案例，不是商品原图；摄影案例用于画面表现，整页案例用于浏览节奏。经营方向仅来自 businessScope。',
    productAttachments:productAttachments.map(({data,...metadata})=>metadata),
    ...(profile.studio ? { userRequirements:profile.studio } : {}),
    ...(profile.studio?.version>=3 ? {designResearch:profile.designResearch} : {}),
    assetBudget: profile.studio?.maxAssets || 12, maxBatches: profile.studio?.maxBatches || 2,
    ...(profile.editorialReferences ? { editorialReferences: profile.editorialReferences } : {}),
  };
  const parse = (value, base) => compileCreative(value, recognition, profile, { draft: base === 'content' });
  const validationFailures = new Map();
  let incompleteRevision = null;
  const cachedCreative = base => cachedStage(run.folder, base, value => {
    try { return parse(value, base); }
    catch (error) {
      // Feed the actual failure into the existing user-requested continuation.
      // No extra call, automatic retry, or program-selected creative changes.
      if (profile.pageComposition === 'platform-slots-v1') validationFailures.set(base, { error: error.message, ...(error.schemaIssues ? { schemaIssues: error.schemaIssues } : {}) });
      // A user-requested continuation repairs the latest revision, not the older
      // content draft. Only reached for a matching draft signature below.
      if (base === 'design' && error.creativeDraft) incompleteRevision = error.creativeDraft;
      throw error;
    }
  });
  const call = async (base, input, review) => {
    const stage = nextStage(run.folder, base);
    run.state.planningRequestAttempts++; save(run.folder, run.state);
    // Long multimodal creative documents use prompt JSON. Provider JSON Object
    // mode does not constrain this schema and has returned repetitive, truncated
    // documents for this workflow; extraction callers retain their own mode.
    const request = !input.reconstruction && validationFailures.has(base) ? { ...input, validationFeedback: validationFailures.get(base) } : input;
    const repairing = review && !!input.requiredChanges;
    const payload = repairing ? { ...request,
      repairChecklist: [...(input.requiredChanges.schemaIssues || []).map(i => `${i.path}：${i.reason}`), ...(input.requiredChanges.componentFeedback?.summary || [])],
      attachmentRoles: '本轮修订已保存的完整设计，视觉参考沿用已选编号与说明，不重复附案例像素；如有附图，仅为需要保真的用户原商品。',
      productAttachments: productAttachments.map(({data,...item},index)=>({...item,attachment:index+1})),
    } : request;
    const result = await askJson(run.folder, stage.name, campaignPrompt(profile, { review }), payload, { images: [...(repairing?[]:visual.images),...productAttachments.map(i=>i.data)], jsonMode: false, ...(profile.studio ? { maxTokens:profile.studio.version>=2?40000:24000 } : {}), fetcher });
    return parse(result.value, base);
  };
  const saveCreative = result => {
    const { creative, skeleton } = result;
    run.state.contentPlan = creative.content;
    run.state.research = {
      concept: creative.concept, reason: creative.reason, style: creative.style, anchors: creative.anchors,
      selectedSources: [], sources: [], visualSkill: profile.visualSkill, visualReferences: visual.references, pageReferences: visual.pageReferences,
      basis: profile.editorialReferences ? '实际读取所附品类摄影案例，结合已核对官网的叙事记录，依据经营边界统一创作；整页附图以pageReferences为准，运行时不联网搜索，效果待用户生图验收。' : '实际读取所附整页、人物佩戴和静物案例，依据AI提炼的经营边界统一创作；本流程不执行网页检索。效果待用户生图验收。',
    };
    writeJson(run.folder, 'style-research.json', run.state.research);
    writeJson(run.folder, 'content-plan.json', creative.content);
    if (skeleton) writeJson(run.folder, 'structure-plan.json', skeleton.plan);
    save(run.folder, run.state);
  };
  setStage(run, 'planning-content', usesNarrativePage(profile) ? '正在组织章节与模块，设计整页图文' : '正在看案例，统一创作款式、整页与画面提示词', save);
  const draft = (reuse ? cachedCreative('content')?.value : null) || await call('content', context, false);
  writeJson(run.folder, 'creative-draft.json', draft.creative);
  saveCreative(draft);

  setStage(run, 'designing', usesNarrativePage(profile) ? '正在修订内容衔接、图文表达与视觉一致性' : usesCampaignIdentity(profile) ? '正在修订整页的一致性、视觉焦点与画面变化' : '正在进行一次整套修订：款式变化、人物佩戴与案例运用', save);
  const signatureForDraft = creative => createHash('sha256').update(JSON.stringify({ creative, businessScope, profile })).digest('hex');
  const draftSignature = signatureForDraft(draft.creative);
  const previous = reuse ? stages(run.folder, 'design')[0] : null;
  let reviewed = null;
  if (previous) {
    try {
      const input = JSON.parse(fs.readFileSync(path.join(run.folder, previous.name + '-input.json'), 'utf8'));
      // Deterministic reference normalization must not discard an already-saved
      // revision. Require both the original signature and the same parsed draft;
      // different content, scope or profile still invalidates this cache.
      const sameDraft = input.draftSignature === draftSignature
        || (input.draft && signatureForDraft(input.draft) === input.draftSignature
          && signatureForDraft(parse(input.draft, 'content').creative) === draftSignature);
      if (sameDraft) reviewed = cachedCreative('design')?.value || null;
    } catch {}
  }
  // A later transport/syntax failure contains no usable revision. Recover the
  // most recent readable revision for repair, never silently publish an older
  // final in place of the failed attempt. A different source draft cannot match.
  if (reuse && previous && !reviewed && !incompleteRevision) {
    for (const stage of stages(run.folder, 'design').slice(1)) {
      try {
        const audit = JSON.parse(fs.readFileSync(path.join(run.folder, stage.name + '-call.json'), 'utf8'));
        const input = JSON.parse(fs.readFileSync(path.join(run.folder, stage.name + '-input.json'), 'utf8'));
        if (audit.status !== 'completed' || audit.finishReason === 'length' || input.draftSignature !== draftSignature) continue;
        const value = require('./qwen-provider.cjs').parseJson(fs.readFileSync(path.join(run.folder, stage.name + '-response.txt'), 'utf8'));
        try { incompleteRevision = parse(value, 'design'); }
        catch (error) { incompleteRevision = error.creativeDraft || null; }
        if (incompleteRevision) break;
      } catch {}
    }
  }
  const reviewDraft = incompleteRevision || draft;
  const repairReferences = async revision => {
    const repairTargets = referenceRepairTargets(revision, recognition, profile);
    if (!repairTargets) return null;
    const base = 'reference-repair', repairSignature = signatureForDraft(revision.creative);
    let repaired = null;
    let repairFailure;
    const applyRepair = response => {
      try { return parse(applyReferenceRepair(revision.creative, repairTargets, response), 'design'); }
      catch (error) { repairFailure = { error: error.message }; throw error; }
    };
    const priorRepair = stages(run.folder, base)[0];
    if (priorRepair) {
      try {
        const input = JSON.parse(fs.readFileSync(path.join(run.folder, priorRepair.name + '-input.json'), 'utf8'));
        if (input.repairSignature === repairSignature) repaired = cachedStage(run.folder, base, applyRepair)?.value || null;
      } catch {}
    }
    if (!repaired) {
      setStage(run, 'designing', `正在修复${repairTargets.length}张画面的商品选择与构图，保留已有整页`, save);
      const stage = nextStage(run.folder, base);
      run.state.planningRequestAttempts++; save(run.folder, run.state);
      const result = await askJson(run.folder, stage.name, referenceRepairPrompt, {
        repairSignature, concept: revision.creative.concept, style: revision.creative.style,
        businessScope, collection: revision.creative.content.collection,
        evidence: evidenceFor(recognition, profile),
        productAttachments: productAttachments.map(({ data, ...item }, index) => ({ ...item, attachment: index + 1 })),
        visuals: repairTargets, ...(repairFailure ? { validationFeedback: repairFailure } : {}),
      }, { images: productAttachments.map(item => item.data), jsonMode: false,
        maxTokens: Math.min(24000, Math.max(3000, repairTargets.length * 1600)), fetcher });
      repaired = applyRepair(result.value);
    }
    return repaired;
  };
  if (!reviewed) reviewed = await repairReferences(incompleteRevision);
  // A complete revision may still need real vertical content. Use the same
  // focused completion on its first pass and on continuation, once per attempt.
  // The model authors additions; the full compiler still checks the merged page.
  const completeLayout = async revision => {
    const layoutRepair = layoutRepairContext(revision, profile);
    if (!layoutRepair) return null;
    const advisory = profile.studio.version >= 3 && !!revision?.skeleton;
    let completed = null;
    const base = 'layout-repair';
    const repairSignature = createHash('sha256').update(JSON.stringify({
      version: layoutRepair.version, creativeSignature: signatureForDraft(revision.creative),
    })).digest('hex');
    let repairFailure;
    const applyRepair = (response, currentAdditions, budgetOptions, auditName = base) => {
      let additions = response;
      try {
        if (budgetOptions?.length) additions = applyLayoutBudgetChoice(currentAdditions, budgetOptions, response);
        else if (currentAdditions) additions = reviseLayoutAdditions(currentAdditions, response);
        return parse(applyLayoutRepair(revision.creative, layoutRepair, additions), 'design');
      }
      catch (error) {
        // Duplicate detection must not hide length, adjacency or schema errors.
        // Compile only for diagnostics; even a valid candidate still fails the
        // duplicate check and can never become the published result.
        let candidateError;
        if (error.repairCandidate) {
          try { parse(error.repairCandidate, 'design'); }
          catch (failure) { candidateError = failure; }
        }
        repairFailure = { error: error.message, ...(error.schemaIssues ? { schemaIssues: error.schemaIssues } : {}),
          ...(error.repairFeedback ? { ...error.repairFeedback } : {}),
          ...((Array.isArray(additions?.insertions) || currentAdditions) ? {
            previousInsertions: normalizeLayoutResponse({ insertions: additions?.insertions || currentAdditions }, layoutRepair).insertions,
          } : {}),
          ...(error.creativeDraft?.reviewContext?.requiredChanges ? { requiredChanges: error.creativeDraft.reviewContext.requiredChanges } : {}) };
        if (candidateError) {
          repairFailure.mergedPageError = candidateError.message;
          if (candidateError.schemaIssues) repairFailure.schemaIssues = candidateError.schemaIssues;
          if (candidateError.creativeDraft?.reviewContext?.requiredChanges)
            repairFailure.requiredChanges = candidateError.creativeDraft.reviewContext.requiredChanges;
          error.message += ' 合并页面同时需要修正：' + candidateError.message;
        }
        writeJson(run.folder, auditName + '-feedback.json', repairFailure);
        throw error;
      }
    };
    const priorRepair = stages(run.folder, base)[0];
    let matchingPrior = false;
    if (priorRepair) {
      try {
        const input = JSON.parse(fs.readFileSync(path.join(run.folder, priorRepair.name + '-input.json'), 'utf8'));
        const mergeFile = path.join(run.folder, priorRepair.name + '-merge.json');
        const merge = fs.existsSync(mergeFile) ? JSON.parse(fs.readFileSync(mergeFile, 'utf8')) : input;
        if (input.repairSignature === repairSignature && merge.repairSignature === repairSignature) {
          matchingPrior = true;
          completed = cachedStage(run.folder, base, value => applyRepair(value, merge.currentAdditions, merge.budgetOptions, priorRepair.name))?.value || null;
        }
      } catch {}
    }
    const requestAdditions = async () => {
      setStage(run, 'designing', '正在补充章节内容，完善整页浏览层次', save);
      const stage = nextStage(run.folder, base);
      run.state.planningRequestAttempts++; save(run.folder, run.state);
      const { componentOptions, existingModules, ...layout } = layoutRepair;
      const creative = revision.creative, content = creative.content;
      const previousInsertions = repairFailure?.previousInsertions;
      const currentAdditions = previousInsertions?.length && previousInsertions.every(p =>
        Number.isInteger(p?.afterModuleIndex) && Array.isArray(p?.modules) && p.modules.length
        && p.modules.every(m => m && typeof m === 'object' && !Array.isArray(m))) ? previousInsertions : undefined;
      const validationFeedback = repairFailure && Object.fromEntries(Object.entries(repairFailure).filter(([key]) => key !== 'previousInsertions'));
      const budgetOptions = currentAdditions ? layoutBudgetOptions(layoutRepair, currentAdditions) : [];
      const input = {
        ...context, repairSignature, layout, componentOptions, existingModules,
        concept: creative.concept, style: creative.style, anchors: creative.anchors,
        narrative: content.narrative, reference: content.reference, pageDesign: content.pageDesign, collection: content.collection,
        ...(currentAdditions ? { currentAdditions } : {}),
        ...(budgetOptions.length ? { budgetOptions } : {}),
        ...(validationFeedback ? { validationFeedback } : {}),
      };
      if (currentAdditions) {
        // Repair explicit saved designs, not another visual interpretation of
        // seven reference images. Keep product originals when fidelity is on.
        input.repairTargets = layoutRevisionTargets(layoutRepair, currentAdditions, validationFeedback);
        input.layoutTypeOptions = layoutTypeOptions(layoutRepair, currentAdditions);
        input.existingModules = existingModules.map(({ visuals, ...module }) => ({ ...module, images: visuals.length }));
        input.productAttachments = productAttachments.map(({ data, ...item }, index) => ({ ...item, attachment: index + 1 }));
        input.attachmentRoles = '本轮修订使用已保存设计与参考说明；如附图，仅为需要保真的用户原商品。';
      }
      // Save the complete merge context for exact replay, but send only the
      // content decision when dimensions and budgets already have valid choices.
      const budgetInput = budgetOptions.length ? {
        repairSignature, concept: creative.concept, narrative: content.narrative,
        existingChapters: existingModules.map(m => ({ chapter: m.chapter, message: m.message })),
        additions: currentAdditions.flatMap(p => p.modules.map(m => ({ chapter: m.chapter, message: m.message }))),
        options: budgetOptions,
      } : null;
      if (budgetInput) writeJson(run.folder, stage.name + '-merge.json', { repairSignature, currentAdditions, budgetOptions });
      const result = await askJson(run.folder, stage.name, budgetInput ? layoutBudgetPrompt : currentAdditions ? layoutRevisionPrompt : layoutRepairPrompt,
        budgetInput || input, { images: budgetInput ? [] : [...(currentAdditions ? [] : visual.images), ...productAttachments.map(i => i.data)], jsonMode: false,
          maxTokens: budgetInput ? 2000 : Math.min(24000, Math.max(6000, layoutRepair.remainingImages * 1800 + layoutRepair.remainingModules * 400)), fetcher });
      return applyRepair(result.value, currentAdditions, budgetOptions, stage.name);
    };
    if (advisory) {
      // A complete v3 design is usable before optional enrichment. Keep valid
      // cached additions, but never turn a length preference into a failed job
      // or repeatedly charge for an unsuccessful enrichment on continuation.
      const better = candidate => candidate?.skeleton?.layoutAssessment.currentHeight > revision.skeleton.layoutAssessment.currentHeight ? candidate : revision;
      const finish = (candidate, outcome, error) => {
        const result = better(candidate);
        writeJson(run.folder, 'layout-enrichment.json', { repairSignature, outcome,
          baseHeight: revision.skeleton.layoutAssessment.currentHeight,
          finalHeight: result.skeleton.layoutAssessment.currentHeight,
          ...(error ? { reason: error.message } : {}), automaticRequestLimit: 1 });
        return result;
      };
      if (matchingPrior) return finish(completed, completed ? 'reused-valid-additions' : 'kept-valid-plan');
      let priorDecision;
      try { priorDecision = JSON.parse(fs.readFileSync(path.join(run.folder, 'layout-enrichment.json'), 'utf8')); } catch {}
      if (priorDecision?.repairSignature === repairSignature && priorDecision.outcome !== 'natural-ending') return revision;
      if (!revision.skeleton.layoutAssessment.shouldEnrich) return finish(revision, 'natural-ending');
      writeJson(run.folder, 'layout-enrichment.json', {repairSignature,outcome:'request-started',automaticRequestLimit:1});
      try { return finish(await requestAdditions(), 'enrichment-reviewed'); }
      catch (error) { return finish(null, 'kept-valid-plan', error); }
    }
    if (!completed) {
      const correctingSaved = !!repairFailure?.previousInsertions?.length;
      try { completed = await requestAdditions(); }
      catch (error) {
        // One focused correction for a newly returned duplicate proposal. A
        // saved failure already enters that correction directly. Never retry a
        // transport failure or start an unbounded planning/image request loop.
        if (correctingSaved || !repairFailure?.duplicateVisuals?.length) throw error;
        completed = await requestAdditions();
      }
    }
    return completed;
  };
  if (!reviewed) reviewed = await completeLayout(incompleteRevision);
  const reconstruction = outlineRevisionInput(reviewDraft, profile);
  const review = () => call('design', {
    ...context, draftSignature,
    ...(reviewDraft.skeleton?.layoutAssessment ? {layoutAdvice:reviewDraft.skeleton.layoutAssessment} : {}),
    ...(reconstruction || { draft: reviewDraft.creative, ...(reviewDraft.reviewContext || {
      pageOrder: reviewDraft.skeleton.plan.modules.map(m => ({ type: m.type, purpose: m.purpose, assetIds: m.props.assetIds, ...(m.story ? { story: m.story } : {}), ...(m.narrative ? { narrative: m.narrative } : {}) })),
      currentSlots: reviewDraft.skeleton.tasks.map(t => ({ id: t.id, aspect: t.aspect, display: t.display, safeArea: t.safeArea, designIds: t.visualPlan.designIds })),
    }) }),
    reviewScope: reconstruction ? '本次是从内容资料完成可执行设计，不是照抄损坏JSON。以creativeContext的最新方向为依据，阅读全部chapterNotes，返回包含所有图片构图的完整终稿，并遵守userRequirements。没有生成结果，不声称已看图验收。' : profile.studio ? `${incompleteRevision ? 'draft是最新已保存的修订稿，已完成的导航、文案和引用修正应保留；当前仍未达标的项目以本次requiredChanges为准。' : ''}依据本次已保存的模块、风格、保真要求修订完整页面；按requiredChanges修复问题。若含layoutFeedback，必须在modules及visuals中实际补足缺少的纵向内容，不能只在revisionSummary声称已修好。${profile.studio.maxAssets}张以内，最多${profile.studio.maxBatches}批，内容丰富但不重复，不声称看过生成结果。` : incompleteRevision
      ? 'draft是上次已保存但未通过交付检查的最新修订稿。按requiredChanges修正明确问题及关联构图，保留其他已完成内容；需要时可调整相关组件和文案，返回完整终稿。仍遵守12张和两批预算，不声称看过尚未生成的成图。'
      : '这些槽位描述初稿显示方式，不冻结创意。可以修正款式、图片数量、顺序与组件组合，返回完整终稿；仍遵守12张和两批预算。只评审计划和参考，不声称看过尚未生成的成图。',
  }, true);
  if (!reviewed) {
    try { reviewed = await review(); }
    catch (error) {
      // Resolve isolated product conflicts once, using the model to choose
      // products and rewrite the affected composition. Failed repairs propagate
      // directly: no full-page fallback or automatic retry loop.
      reviewed = await repairReferences(error.creativeDraft);
      // Only an otherwise valid, under-height page with enough capacity qualifies.
      // Additions stay local; duplicate proposals get at most one correction.
      if (!reviewed) reviewed = await completeLayout(error.creativeDraft);
      if (!reviewed) throw error;
    }
  }
  if (profile.studio?.version >= 3 && reviewed.skeleton) reviewed = await completeLayout(reviewed) || reviewed;

  const { creative, skeleton } = reviewed;
  let plan = applyDesign(skeleton.plan, {
    artDirection: { concept: creative.concept, narrative: creative.content.narrative, anchors: creative.anchors },
    assets: skeleton.tasks.map(task => ({
      id: task.id, prompt: task.visualPlan.picture, camera: task.visualPlan.camera,
      treatment: task.visualPlan.treatment, visualReference: task.visualPlan.visualReference,
    })),
  }, { visualProfile: profile });
  if (usesCampaignIdentity(profile)) {
    // Carry the AI's existing hero reference and collection through to generation.
    // No extra model fields, inferred product features or newly generated master image.
    const taskDesigns = new Map(skeleton.tasks.map(task => [task.id, task.visualPlan.designIds]));
    plan = validatePlan({
      ...plan,
      campaign: { reference: usesNarrativePage(profile) ? creative.content.reference : creative.content.heroVisualPlan.visualReference, collection: creative.content.collection },
      assets: plan.assets.map(asset => ({ ...asset, designIds: taskDesigns.get(asset.id) })),
    }).plan;
  }
  // Publish the generation-ready plan only after the full reviewed result is valid.
  writeJson(run.folder, 'creative-final.json', creative);
  saveCreative(reviewed);
  run.state.reviewSummary = creative.revisionSummary;
  if (skeleton.layoutAssessment) run.state.layoutAssessment = skeleton.layoutAssessment;
  run.state.plan = plan;
  run.state.recommendation = { ...skeleton.recommendation, name: usesNarrativePage(profile) ? '章节叙事与视觉一致性驱动的整页创作' : '经营方向与视觉案例驱动的整页创作', sources: [] };
  save(run.folder, run.state);
}

module.exports = { planCampaign, planJewelryCampaign: planCampaign, compileCreative };
