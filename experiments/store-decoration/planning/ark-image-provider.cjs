const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { writeJson, recoverSheet } = require('./qwen-provider.cjs');
const { prepareGenerationReferences } = require('./visual-skill.cjs');

const MODEL = 'doubao-seedream-5-0-pro-260628';
function imageSettings(env = require('./credential-context.cjs').credentialEnv()) {
  return { key: env.ARK_API_KEY || '', model: env.ARK_IMAGE_MODEL || MODEL, endpoint: env.ARK_IMAGE_ENDPOINT || 'https://ark.cn-beijing.volces.com/api/v3/images/generations' };
}
function publicImageSettings(env = require('./credential-context.cjs').credentialEnv()) {
  const c = imageSettings(env);
  return { imageConfigured: !!c.key && c.model === MODEL, imageProvider: '火山引擎', imageModel: c.model, imageConfigurationError: c.model !== MODEL ? '请将 ARK_IMAGE_MODEL 配置为 ' + MODEL : !c.key ? '请配置 ARK_API_KEY' : null };
}
async function generateSheet(folder, plan, batch, attempt, { fetcher = fetch, remainingBatches = 1, onRequest = () => {} } = {}) {
  const c = imageSettings();
  if (c.model !== MODEL) throw Error('本流程使用原来的火山 Seedream 5 Pro，请将 ARK_IMAGE_MODEL 配置为 ' + MODEL + '。未调用其他模型。');
  if (!c.key) throw Error('尚未配置 ARK_API_KEY，未发起生图。');
  const stage = `${batch.id}-attempt-${attempt}`;
  const body = { model: c.model, prompt: batch.prompt, stream: false, response_format: 'b64_json', watermark: false };
  const visual = await prepareGenerationReferences(folder, batch.visualReferences);
  const images = [...visual.images];
  const products = await require('./product-references.cjs').prepareProductReferences(folder,batch,images.length);
  images.push(...products.images);
  let previousSheetAttachment = null;
  // Seedream 5 Pro produces one sheet; do not send Qwen parameters or group-generation options.
  if (batch.referenceBatchId) {
    const file = path.join(folder, `${batch.referenceBatchId}-source.png`);
    if (!fs.existsSync(file)) throw Error('上一批总图尚未成功填入，暂不能生成本批。');
    const image = await sharp(file).resize({ width: 1800, height: 2400, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
    images.push('data:image/jpeg;base64,' + image.toString('base64'));
    previousSheetAttachment = images.length;
  }
  // The official image API accepts a string or string[]. Keep legacy single-reference requests unchanged.
  if(images.length>10)throw Error('参考图片超过当前模型的10张输入上限，未发起生图。');
  if (images.length) body.image = images.length === 1 ? images[0] : images;
  if (visual.records.length) {
    const cohesive = batch.backgroundGuidance === 'campaign-identity-v1';
    const digitalCampaign = batch.campaignDomain === 'digital';
    const categoryCampaign = ['apparel', 'footwear', 'fragrance', 'bags'].includes(batch.campaignDomain);
    const master = cohesive ? visual.records.find(ref => ref.campaign) : null;
    if (cohesive && !master) throw Error('本批缺少全套摄影基准图片，尚未请求生图。');
    const referenceBackground = batch.backgroundGuidance === 'reference-background-v1';
    const campaignReference = batch.backgroundGuidance === 'campaign-reference-v1';
    const plannedReference = batch.backgroundGuidance === 'planned-reference-v1' || campaignReference;
    const referenceGuide = batch.studio ? [
      '视觉案例只借构图和光影方法，用户选定风格与每格图像形式优先；line-art和flat-icon保持图形语言，不继承摄影背景。案例商品与标识不复制。',
      ...visual.records.filter(ref=>ref.referenceKind==='page').map(ref=>`附件${ref.attachment}是整页案例，只借色彩、图形、文字与留白关系。不要把整页截图画进任何一格，不复制其中的商品、文案、网格、按钮或平台控件；每格画面、比例及总图分隔以本批正文为准。`),
      ...visual.records.map(ref=>`附件${ref.attachment}为视觉参考：${ref.campaign ? ref.campaign.borrow : ''}；${ref.uses.map(use=>`第${use.row}行第${use.column}格借鉴${use.borrow}，避免${use.avoid}`).join('；')}`),
      previousSheetAttachment ? `附件${previousSheetAttachment}为上一批，仅参考符合本次设计的色彩联系，不能覆盖原商品身份或把摄影形式强加给图标。` : '',
    ].filter(Boolean).join('\n\n') : cohesive ? [
      `【全套视觉基准】参考图片${master.attachment}是整页共同的摄影基准，适用于所有格子，不只用于首图。借鉴：${master.campaign.borrow}；不继承：${master.campaign.avoid}。全套色彩、光质和后期首先服从正文的“全套摄影约定”，这张参考提供实现这些约定的视觉依据。`,
      digitalCampaign || categoryCampaign ? '【参考分工】这是一家店铺的同一组产品摄影，场景与静物共享视觉语言。下面的局部案例只借姿态、机位、空间或局部构图，不各自带入新的色系、光质或后期。统一摄影语言仍需保留主视觉冲击力、使用关系和产品外观变化，不能把所有照片拍成同一素底。' : '【参考分工】这是一家店铺的同一组广告摄影，人物与静物共享视觉语言。下面的局部案例只借姿态、机位、空间或局部构图，不各自带入新的调色、背景色系、光质或后期；不要将多张案例拼成不同品牌的拼贴。统一摄影语言仍需保留主视觉冲击力、人物参与和不同款式的变化，不能把所有照片拍成同一素底。',
      ...visual.records.filter(ref => ref.uses.length).map(ref => `参考图片${ref.attachment}的局部构图用途（共同摄影基准优先）：\n` + ref.uses.map(use => `第${use.row}行第${use.column}格：借鉴${use.borrow}；不继承${use.avoid}。只把适合的姿态或空间关系带入本套光色体系。`).join('\n')),
      previousSheetAttachment ? `参考图片${previousSheetAttachment}是同任务上一批成图。延续其符合全套约定的白平衡、高光、颗粒和表面质感；不要重画上一批商品或布景。若其局部偏离约定，仍以固定基准图和全套约定为准，不放大偏差。` : '',
      categoryCampaign ? '参考只借光影、表面、空间、尺度和画面关系，不复制原人物身份、商标、专属纹样、商品外形或文案；不把案例的产品当成本店经营品类。人物为原创成年人，穿着、携带、摆放或使用关系按本格商品决定，香氛不强塞佩戴、箱包不套饰品姿势。所有行列、比例和洋红分隔带按正文执行。' : digitalCampaign ? '参考中的人物身份、产品、商标、文案、参数和系统UI不复制；商品以本店经营方向及逐格设计为准。只借光影、表面、尺度及使用构图，不复制蓝色桌面或白色耳机成为所有图的模板。人物为原创成年人，手持、操作或佩戴关系按该格产品决定。所有行列、比例和洋红分隔带按正文执行。' : '参考中的人物身份、商品、品牌、文字和UI不复制；商品与款式以正文中的本店设计为准。人物为原创成年人，佩戴关系自然。所有行列、比例和洋红分隔带按正文执行。',
    ].filter(Boolean).join('\n\n') : [
      campaignReference ? '本套包含人物佩戴与静物摄影，分别按各格方案执行。人物参考只借姿态、服装配合、景别和光线，创作新的成年人物与本格饰品，不复制案例人物身份或商品。不得把人物画面改为无人的静物台。' : '',
      plannedReference
        ? '【输入图片用途与整页计划】按下文各格已定的商品、场景、构图、尺度及明暗安排创作总图，不拼贴输入图片。参考照片只用于该格“借鉴”所明确的焦点、空间或光影关系，不自动继承整套背景；实际场景和视觉强度以该格描述为准，不能把清楚浏览图改成与主图相同的复杂布景，也不能把丰富场景简化成素底摆拍。案例商品、品牌、文字、UI和真实商品属性不继承。行列、比例和洋红分隔带按正文要求。'
        : referenceBackground
        ? '【输入图片用途与优先关系】请新创作下述总图，不拼贴输入图片。商品内容、经营类型及主要外观方向以各格描述为准；行列、比例和洋红分隔带以正文要求为准。案例中的商品、品牌、文字、UI、价格及无关道具不继承。仅在背景表现上，各格指定案例及“保留”说明优先于泛化的深暗背景、冷硬光、哑光台面等文字，也优先于上一批总图。保留所选案例的亮暗面积分布、过渡方向、表面纹理与阴影/倒影关系；可沿用适合商品的背景颜色，需要换色时仍保留上述关系，不能把大面积亮面变成暗底上的小光斑。背景颜色不改变商品本色或材质。'
        : '【输入图片用途】请新创作下述总图，不是编辑、拼贴或复制输入图片。案例照片只提供视觉语言，商品内容完全以各格描述为准。案例中的商品、品牌、文字、UI、价格、配色及道具不自动继承，不增加未经营品类，不改变本次商品的经营类型及主要外观方向。总图的行列、比例和洋红分隔带以正文要求为准。',
      ...visual.records.map(ref => `参考图片${ref.attachment}是视觉案例，仅用于以下格子：\n` + ref.uses.map(use => referenceBackground
        ? `第${use.row}行第${use.column}格：保留：${use.borrow}；排除：${use.avoid}`
        : `第${use.row}行第${use.column}格：借鉴${use.borrow}；不继承${use.avoid}`).join('\n')),
      previousSheetAttachment ? (plannedReference
        ? `参考图片${previousSheetAttachment}是上一批总图，仅辅助保持表面质感与色彩联系；本批的场景、明暗、主次尺度和款式以各格已定计划为准，不复制上一批布景。`
        : referenceBackground
        ? `参考图片${previousSheetAttachment}是本任务上一批总图，只辅助保持商品本色与表面表现，不用于决定本批背景、色温、反差、布景或格子布局。本批背景按上面各格指定案例与“保留”说明呈现。`
        : `参考图片${previousSheetAttachment}是本任务上一批总图，只维持色彩关系、白平衡、反差和质感；不复刻其商品、布景或格子布局。各格的视觉力度遵循指定案例与本图提示，不将已有平淡画面当作质量上限。`) : '',
    ].filter(Boolean).join('\n\n');
    body.prompt = referenceGuide + '\n\n' + batch.prompt;
  }
  if(products.records.length)body.prompt = '【保真原图，最高商品身份依据】\n'+products.records.map(r=>`附件${r.attachment}是用户上传的第${r.imageIndex}张原图。${r.products.map(p=>p.evidenceId+'：'+p.description).join('；')}。只取指定商品外观，不取截图UI、价格或无关背景；不要替换成视觉案例中的商品。`).join('\n')+'\n\n'+body.prompt;
  body.prompt=require('./signboard-presentation.cjs').withSignboardGuidance(body.prompt,plan,batch);
  body.prompt=require('./carousel-presentation.cjs').withCarouselGuidance(body.prompt,plan,batch);
  // Reserve synchronously with the call audit before any network request.
  // Preserve each request estimate; the budget reader excludes confirmed review
  // rejections and keeps uncertain outcomes separate from completed requests.
  if(fs.existsSync(path.join(folder,`${stage}-call.json`)))throw Error('此图片请求已有记录，请继续恢复已有结果，不能覆盖计费记录。');
  const allocation=require('./image-budget.cjs').allocateRequest(folder,plan,batch,images.length,remainingBatches);
  body.size=allocation.size;
  fs.writeFileSync(path.join(folder, `${stage}-prompt.txt`), body.prompt);
  writeJson(folder, `${stage}-settings.json`, { provider: 'volcengine', model: c.model, size: body.size, stream: false, response_format: body.response_format, watermark: false, referenceBatchId: batch.referenceBatchId, visualReferences:visual.records, previousSheetAttachment, inputImageCount:images.length, backgroundGuidance:batch.backgroundGuidance, preserveProducts:!!batch.studio?.options.preserveProducts, productReferences:products.records.length ? products.records : '创意示意模式；未附上传商品原图' });
  const record = { provider: 'volcengine', stage, model: c.model, ...allocation, startedAt: new Date().toISOString(), requestAttempts: 1, automaticRetries: 0, status: 'started' };
  const audit = `${stage}-call.json`, start = Date.now(); writeJson(folder, audit, record);
  onRequest();
  let response, raw;
  try {
    response = await fetcher(c.endpoint, { method: 'POST', headers: { Authorization: `Bearer ${c.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(600000) });
    record.httpStatus = response.status;
    raw = await response.text();
  } catch {
    record.status = 'transport-unknown'; record.durationMs = Date.now() - start; writeJson(folder, audit, record);
    throw Error('火山生图请求连接中断或超时，结果及计费未确认；没有自动重试。');
  }
  record.durationMs = Date.now() - start;
  let data; try { data = JSON.parse(raw); } catch { data = null; }
  if (!response.ok || data?.error || data?.data?.[0]?.error) {
    const detail=data?.error||data?.data?.[0]?.error||data;
    record.status = 'failed'; record.code = String(detail?.code || '').slice(0, 100); record.message = String(detail?.message || '').slice(0, 600); writeJson(folder, audit, record);
    throw require('./image-failure.cjs').responseError(response.status,record.code);
  }
  if (!data || typeof data !== 'object') { record.status = 'invalid-response'; writeJson(folder, audit, record); throw Error('火山生图未返回有效的响应对象，没有自动重试。'); }
  const part = data.data?.[0];
  if (!part?.b64_json && !part?.url) { record.status = 'invalid-response'; writeJson(folder, audit, record); throw Error('火山生图接口没有返回图片，未重试。'); }
  // Persist the response before normalization so download/crop errors never require a new generation.
  writeJson(folder, `${stage}-image.json`, { provider: 'volcengine', url: part.b64_json ? 'data:image/png;base64,' + part.b64_json : part.url, receivedAt: new Date().toISOString() });
  record.status = 'completed'; record.usage = data.usage || null; writeJson(folder, audit, record);
  return recoverSheet(folder, batch, attempt, { fetcher });
}
module.exports = { MODEL, imageSettings, publicImageSettings, generateSheet, recoverSheet };
