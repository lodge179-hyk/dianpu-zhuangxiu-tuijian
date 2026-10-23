const fs=require('fs'),path=require('path'),crypto=require('crypto'),sharp=require('sharp');
const {z}=require('zod');
const {askJson,writeJson,redact}=require('./qwen-provider.cjs');
const {quoteImage,editImage}=require('./local-edit-image.cjs');
const {compose}=require('./compose.cjs');
const {validatePlan}=require('./plan.cjs');
const {visualProfileFor}=require('./visual-profile.cjs');
const {signboardPresentation}=require('./signboard-presentation.cjs');
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const activeStatuses=['planning','generating','committing','restoring'];
const renderFiles=['plan.json','page.json','shop.html','layout.json','generation-batches.json'];
const copy=(from,to)=>{fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(from,to+'.tmp');fs.renameSync(to+'.tmp',to);};
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const recordFolder=(run,id)=>{if(!uuid.test(id))throw Error('修改编号无效。');return path.join(run.folder,'edits',id);};
const loadEdit=(run,id)=>JSON.parse(fs.readFileSync(path.join(recordFolder(run,id),'edit.json'),'utf8'));
function publicEdit(e){return {id:e.id,moduleId:e.moduleId,assetIds:e.assetIds,imageAssetIds:(e.changes?.images||[]).map(c=>c.assetId),instruction:e.instruction,status:e.status,message:e.message||'',createdAt:e.createdAt,completedAt:e.completedAt,activeImageStartedAt:e.activeImageStartedAt,generatedImageCount:e.generatedImageCount||0,error:e.error||'',imageCount:e.changes?.images?.length||0,quoteFen:e.quoteFen||0,reservedFen:e.reservedFen||0,canContinue:!!e.canContinue,canRestore:!!e.canRestore};}
function persist(run,e,save){
  writeJson(recordFolder(run,e.id),'edit.json',e);
  const edits=run.state.localEdits||(run.state.localEdits=[]),index=edits.findIndex(x=>x.id===e.id);
  if(index<0)edits.push(publicEdit(e));else edits[index]=publicEdit(e);
  run.state.activeLocalEdit=activeStatuses.includes(e.status)?e.id:null;
  save(run.folder,run.state);
}
function target(run,moduleId,assetIds){
  const m=run.state.plan?.modules.find(m=>m.id===moduleId);if(!m)throw Error('请先选择要调整的模块。');
  if(!Array.isArray(assetIds)||new Set(assetIds).size!==assetIds.length||assetIds.some(id=>!m.props.assetIds.includes(id)))throw Error('选择的图片不属于此模块。');
  if(assetIds.some(id=>!run.state.filledAssets.includes(id)))throw Error('请等选中的图片生成完成后再修改。');
  if(assetIds.some(id=>run.state.plan.modules.some(other=>other.id!==m.id&&other.props.assetIds.includes(id))))throw Error('这张素材被多个模块共用，无法保证只修改选中模块。');
  return m;
}
function snapshot(run,e){
  const module=target(run,e.moduleId,e.assetIds);
  return {module:structuredClone(module),shopName:module.type.startsWith('signboard.')?run.state.plan.shop.name:null,
    assets:e.assetIds.map(id=>({id,definition:run.state.plan.assets.find(a=>a.id===id),hash:hash(fs.readFileSync(path.join(run.folder,'assets',id+'.png')))}))};
}
const fingerprint=(run,e)=>hash(JSON.stringify(snapshot(run,e)));
function startEdit(run,request,save){
  if(!uuid.test(request.requestId||''))throw Error('缺少有效的修改请求编号。');
  const folder=recordFolder(run,request.requestId);
  if(fs.existsSync(path.join(folder,'edit.json'))){const e=loadEdit(run,request.requestId);if(e.moduleId!==request.moduleId||e.instruction!==request.instruction?.trim()||JSON.stringify(e.assetIds)!==JSON.stringify(request.assetIds))throw Error('修改请求编号已用于其他内容。');return {edit:e,existing:true};}
  if(run.state.status!=='ready')throw Error('请等当前创作完成后再调整。');
  const instruction=typeof request.instruction==='string'?request.instruction.trim():'';
  if(!instruction||instruction.length>2000)throw Error('请描述希望怎样调整，最多 2000 字。');
  target(run,request.moduleId,request.assetIds);
  for(const previous of run.state.localEdits||[])if(previous.status==='proposed'&&previous.moduleId===request.moduleId&&previous.assetIds.length===request.assetIds.length&&previous.assetIds.every(id=>request.assetIds.includes(id))){const old=loadEdit(run,previous.id);old.status='superseded';persist(run,old,save);}
  const e={id:request.requestId,moduleId:request.moduleId,assetIds:request.assetIds,instruction,status:'planning',createdAt:new Date().toISOString(),reservedFen:0};
  e.base=snapshot(run,e);e.baseFingerprint=fingerprint(run,e);
  fs.mkdirSync(folder,{recursive:true});for(const id of e.assetIds)copy(path.join(run.folder,'assets',id+'.png'),path.join(folder,'before',id+'.png'));
  persist(run,e,save);return {edit:e,existing:false};
}
const changesSchema=z.object({
  message:z.string().trim().min(1).max(1600),
  images:z.array(z.object({assetId:z.string(),prompt:z.string().trim().min(1).max(5000),copy:z.object({heading:z.string().max(24),body:z.string().max(80)}).optional()})).max(9).default([]),
  text:z.object({shopName:z.string().trim().min(1).max(30).optional(),text:z.string().max(180).optional(),labels:z.array(z.string().max(24)).max(5).optional(),titles:z.array(z.string().max(48)).max(9).optional()}).default({}),
});
function changedPlan(run,e,changes){
  const parsed=changesSchema.safeParse(changes);if(!parsed.success)throw Error('未能完整理解这次修改要求，请补充或简化描述后发送；原作品保留。');
  const change=parsed.data,m=target(run,e.moduleId,e.assetIds),plan=structuredClone(run.state.plan),next=plan.modules.find(x=>x.id===e.moduleId);
  if(new Set(change.images.map(x=>x.assetId)).size!==change.images.length||change.images.some(x=>!e.assetIds.includes(x.assetId)))throw Error('修改方案涉及未选中的图片，已停止；请重新说明要调整的部分。');
  for(const image of change.images)if(image.copy){const asset=plan.assets.find(a=>a.id===image.assetId);if(asset.artwork)Object.assign(asset.artwork,image.copy);}
  for(const [key,value]of Object.entries(change.text)){
    if(key==='shopName'){if(!m.type.startsWith('signboard.'))throw Error('只能在招牌模块修改店铺名称。');plan.shop.name=value;}
    else{const family=m.type.split('.')[0],allowed={text:['text'],navigation:['labels'],showcase:['titles']}[family]||[];
      if(!allowed.includes(key))throw Error('修改方案包含不属于这个模块的文字字段，原作品保留。');
      // A single image selection must not change a neighbouring item's caption.
      if(Array.isArray(value)&&e.assetIds.length<m.props.assetIds.length&&value.some((v,i)=>!e.assetIds.includes(m.props.assetIds[i])&&v!==m.props[key][i]))throw Error('修改方案改变了未选中图片的标题，原作品保留。');
      next.props[key]=value;
    }
  }
  validatePlan(plan);
  return {plan,changes:change};
}
async function planEdit(run,e,save,{fetcher,ask=askJson}={}){
  try{
    const m=target(run,e.moduleId,e.assetIds),assets=run.state.plan.assets.filter(a=>e.assetIds.includes(a.id));
    const images=[];for(const a of assets){const data=await sharp(fs.readFileSync(path.join(run.folder,'assets',a.id+'.png'))).resize({width:1200,height:1600,fit:'inside',withoutEnlargement:true}).jpeg({quality:85}).toBuffer();images.push('data:image/jpeg;base64,'+data.toString('base64'));}
    const presentation=signboardPresentation(m.type);
    const context={request:e.instruction,selected:{moduleId:m.id,assetIds:e.assetIds},module:m,assets,shop:run.state.plan.shop,style:run.state.plan.style,
      ...(presentation?{presentation}:{}),
      preserveProducts:!!run.state.plan.studio?.options.preserveProducts,
      neighbours:run.state.plan.modules.slice(Math.max(0,run.state.plan.modules.indexOf(m)-1),run.state.plan.modules.indexOf(m)+2).filter(x=>x.id!==m.id).map(x=>({type:x.type,purpose:x.purpose})),
      attachments:assets.map((a,i)=>({attachment:i+1,assetId:a.id})),
      conversation:(run.state.localEdits||[]).filter(x=>x.moduleId===m.id&&x.id!==e.id).slice(-12).map(x=>({user:x.instruction,assistant:x.message,status:x.status,assets:x.assetIds}))};
    const system='你是店铺局部设计编辑。理解用户针对已选模块/图片的自然语言调整，保持其他满意部分。附件是当前真实画面，原描述仅作背景，当前画面与本次要求优先。只修改selected.assetIds内确有必要修改的图片；不要为了凑齐模块重生全部图片。图片内的字必须通过图片编辑修改；模块外的原生文字使用text字段。导航labels与橱窗titles需返回完整数组，但未选图的标题保持原样。shopName只适用于招牌，text.text只适用于文字模块。不要改模块类型、顺序、尺寸或增加图片。若用户要求超出该局部范围或存在必须澄清的歧义，在message直接询问，并返回空images与空text；不要谎称已修改。只输出JSON：{"message":"将如何修改，或需要澄清的问题","images":[{"assetId":"已选编号","prompt":"针对附件原图的明确编辑指令，写清保留什么及改变什么"}],"text":{}}。图内文案有变化时，在对应images项附copy:{"heading":"新标题","body":"新正文"}同步文字记录，未改文字不需要copy。只列需要的字段，没有文字变化用{}，没有图片变化用[]。尽量直接执行清楚的要求，不让用户重新设计方案。报价与费用由程序计算，不自行承诺。';
    run.state.planningRequestAttempts=(run.state.planningRequestAttempts||0)+1;run.state.localEditPlanningRequests=(run.state.localEditPlanningRequests||0)+1;save(run.folder,run.state);
    const displayRules=presentation?'\n【当前招牌组件显示规则】'+presentation.instruction+'这是当前组件的真实显示方式，优先于旧方案和历史对话中为平台信息预留固定留白的描述。用户要求去除底部留白时，应提出连续铺满背景的图片修改，不把旧留白当作必须保留的设计。':'';
    const result=await ask(recordFolder(run,e.id),'interpret',system+displayRules,context,{images,jsonMode:false,maxTokens:6000,fetcher});
    const checked=changedPlan(run,e,result.value);e.changes=checked.changes;e.message=e.changes.message;
    e.quoteFen=e.changes.images.reduce((sum,c)=>sum+quoteImage(run.state.plan,run.state.plan.assets.find(a=>a.id===c.assetId)).reservedFen,0);
    const hasText=JSON.stringify(checked.plan)!==JSON.stringify(run.state.plan);
    e.status=e.changes.images.length||hasText?'proposed':'clarify';persist(run,e,save);
  }catch(error){fail(run,e,error,save);}
}
function fail(run,e,error,save){e.status='failed';e.reservedFen=require('./image-budget.cjs').readBudget(recordFolder(run,e.id)).reservedFen;e.error=redact(error.message||'局部修改未完成。').slice(0,600);e.canContinue=!!e.changes&&(e.changes.images||[]).every(c=>{const f=recordFolder(run,e.id),prefix=c.assetId+'-attempt-1';return !fs.existsSync(path.join(f,prefix+'-call.json'))||fs.existsSync(path.join(f,prefix+'-image.json'))||fs.existsSync(path.join(f,prefix+'-source.png'));});persist(run,e,save);}
function scopedRestorePlan(run,e){const plan=structuredClone(run.state.plan);plan.modules[plan.modules.findIndex(m=>m.id===e.moduleId)]=e.base.module;if(e.base.shopName!==null)plan.shop.name=e.base.shopName;for(const a of e.base.assets)plan.assets[plan.assets.findIndex(x=>x.id===a.id)]=a.definition;return plan;}
function commit(run,e,plan,assetSources,save,status){
  const folder=recordFolder(run,e.id),transaction=path.join(folder,'transaction'),oldState=structuredClone(run.state),textChanged=JSON.stringify(plan)!==JSON.stringify(run.state.plan);
  fs.mkdirSync(transaction,{recursive:true});let compiled;
  if(textChanged){const rendered=path.join(folder,'rendered');compiled=compose(rendered,plan,{visualProfile:visualProfileFor(run.state)});fs.writeFileSync(path.join(rendered,'plan.json'),JSON.stringify(compiled.plan,null,2));}
  const files=[...assetSources.map(s=>'assets/'+s.id+'.png'),...(textChanged?renderFiles:[])];
  for(const file of files)copy(path.join(run.folder,file),path.join(transaction,file));
  e.transaction={files,status};e.status=status==='restored'?'restoring':'committing';persist(run,e,save);
  try{
    for(const {id,file}of assetSources)copy(file,path.join(run.folder,'assets',id+'.png'));
    if(textChanged){for(const file of renderFiles)copy(path.join(folder,'rendered',file),path.join(run.folder,file));Object.assign(run.state,compiled);run.state.renderRevision=(run.state.renderRevision||0)+1;}
    run.state.assetRevisions={...run.state.assetRevisions,...Object.fromEntries(assetSources.map(s=>[s.id,Date.now()]))};
    e.status=status;e.completedAt=new Date().toISOString();e.canContinue=false;e.error='';e.canRestore=status==='applied';
    if(status==='applied')e.appliedFingerprint=fingerprint(run,e);
    persist(run,e,save);delete e.transaction;writeJson(folder,'edit.json',e);
  }catch(error){for(const file of files)copy(path.join(transaction,file),path.join(run.folder,file));run.state=oldState;delete e.transaction;throw error;}
}
function assertApplicable(run,e){
  if(!['proposed','failed'].includes(e.status)||e.status==='failed'&&!e.canContinue)throw Error('这次修改目前不能应用，请重新发送调整要求。');
  if(fingerprint(run,e)!==e.baseFingerprint)throw Error('这个模块已发生变化，请根据当前结果重新发送修改要求。');
  changedPlan(run,e,e.changes);
}
async function applyEdit(run,e,save,{fetcher,generate=editImage}={}){
  if(e.status==='applied')return;
  assertApplicable(run,e);
  const {plan}=changedPlan(run,e,e.changes);e.status='generating';e.error='';e.generatedImageCount=0;persist(run,e,save);
  try{
    const folder=recordFolder(run,e.id),sources=[];
    for(const c of e.changes.images){
      e.activeImageStartedAt=new Date().toISOString();persist(run,e,save);
      const raw=await generate(run,folder,c,{fetcher,onRequest:quote=>{e.reservedFen+=quote.reservedFen;run.state.imageGenerationCallsByThisTool=(run.state.imageGenerationCallsByThisTool||0)+1;run.state.localEditImageRequests=(run.state.localEditImageRequests||0)+1;persist(run,e,save);}});
      const meta=await sharp(fs.readFileSync(path.join(folder,'before',c.assetId+'.png'))).metadata();
      const output=path.join(folder,'after',c.assetId+'.png');fs.mkdirSync(path.dirname(output),{recursive:true});
      // Signboards use the platform's cover behavior; contain would bake a
      // palette strip into the image behind the native identity overlay.
      const signboard=signboardPresentation(plan.modules.find(m=>m.id===e.moduleId).type);
      await sharp(raw,{limitInputPixels:40000000}).resize(meta.width,meta.height,signboard?{fit:'cover',position:'centre'}:{fit:'contain',background:run.state.plan.style.palette[0]||'#ffffff'}).png().toFile(output);
      sources.push({id:c.assetId,file:output});
      e.generatedImageCount=sources.length;persist(run,e,save);
    }
    commit(run,e,plan,sources,save,'applied');
  }catch(error){fail(run,e,error,save);}
}
function restoreEdit(run,e,save){
  if(e.status==='restored')return;
  if(e.status!=='applied'||fingerprint(run,e)!==e.appliedFingerprint)throw Error('此模块已有后续变化，请先恢复较新的修改，避免覆盖后来的结果。');
  const plan=scopedRestorePlan(run,e);validatePlan(plan);
  const sources=e.changes.images.map(c=>({id:c.assetId,file:path.join(recordFolder(run,e.id),'before',c.assetId+'.png')}));
  try{commit(run,e,plan,sources,save,'restored');}catch(error){e.status='applied';e.canRestore=true;e.error='恢复未完成：'+redact(error.message).slice(0,500);delete e.transaction;persist(run,e,save);throw error;}
}
function recoverInterrupted(run,save){
  const folder=path.join(run.folder,'edits');if(!fs.existsSync(folder))return;
  for(const id of fs.readdirSync(folder).filter(id=>uuid.test(id))){
    const e=loadEdit(run,id);if(!activeStatuses.includes(e.status)&&!e.transaction){if(run.state.activeLocalEdit===id)persist(run,e,save);continue;}
    const saved=run.state.localEdits?.find(x=>x.id===id);
    if(e.transaction&&saved?.status===e.transaction.status){e.status=saved.status;delete e.transaction;writeJson(recordFolder(run,id),'edit.json',e);continue;}
    if(e.transaction){for(const file of e.transaction.files)copy(path.join(recordFolder(run,id),'transaction',file),path.join(run.folder,file));delete e.transaction;}
    fail(run,e,Error('服务中断了这次局部修改，原作品已保留；没有自动重新调用模型。'),save);
  }
}
module.exports={startEdit,planEdit,applyEdit,restoreEdit,recoverInterrupted,loadEdit,changedPlan,fingerprint,assertApplicable};
