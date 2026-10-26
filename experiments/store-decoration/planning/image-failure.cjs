const fs=require('node:fs'),path=require('node:path');
const uncertain=()=>({category:'uncertain',retry:'confirm',title:'图片请求结果尚未确认',message:'未取得完整有效的图片结果，是否已生成及计费尚未确认。已完成图片保留，不会自动重试。'});
// Classify provider response fields, never infer a reason from image contents.
function classify(record={}){
 const code=String(record.code||record.errorCode||''),http=Number(record.httpStatus);
 if(['transport-unknown','started','invalid-response','unknown'].includes(record.status))return uncertain();
 if(/SensitiveContentDetected\.PolicyViolation/i.test(code))return {category:'policy',reason:'copyright',retry:'blocked',title:'这部分图片未通过版权审核',message:'图片服务判断本次'+(/^Input/i.test(code)?'输入内容':'生成结果')+'可能涉及版权限制，未返回可用图片。这不表示账户欠费；请检查相关素材，或凭请求编号向服务方核查。已完成图片保留。'};
 if(/SensitiveContent|PolicyViolation|ContentFilter|ContentPolicy/i.test(code))return {category:'policy',retry:'blocked',title:'这部分图片未通过服务审核',message:'图片服务未通过本次内容审核，没有返回可用图片。请检查设计方向与参考素材后创建新设计；已完成图片保留。'};
 if(/Overdue|Balance|Arrearage|InsufficientQuota/i.test(code))return {category:'balance',retry:'after-fix',title:'图片账户额度不足',message:'请检查图片服务账户余额与额度，再继续未完成图片。已完成图片保留。'};
 if(http===401||http===403||/AccessDenied|Unauthorized|InvalidApiKey|Authentication/i.test(code))return {category:'credentials',retry:'after-fix',title:'图片服务连接需要检查',message:'请在“我的密钥”中检查火山方舟密钥与模型权限，再继续未完成图片。已完成图片保留。'};
 if(http===429||/RateLimit|TooManyRequests|Throttl/i.test(code))return {category:'rate-limit',retry:'later',title:'图片服务暂时繁忙',message:'图片服务正在限流，请稍后继续未完成图片。已完成图片保留。'};
 if(http>=500)return {category:'unavailable',retry:'later',title:'图片服务暂时不可用',message:'图片服务暂时未能完成请求，请稍后继续。已完成图片保留。'};
 if(http>=400&&http<500)return {category:'invalid-request',retry:'blocked',title:'这次图片请求未被接受',message:'图片服务未接受这次请求。请检查详细原因和设计设置；已完成图片保留，不会原样重发。'};
 return uncertain();
}
function responseError(httpStatus,code){
 const info=classify({httpStatus,code});return Object.assign(Error(info.message+`（HTTP ${httpStatus}${code?' / '+code:''}）`+(info.retry==='later'?'':'没有自动重试。')),{imageFailure:info,providerCode:code,httpStatus});
}
function batchFailure(folder,state,batch){
  if(batch.rows.flat().every(id=>state.filledAssets?.includes(id)))return null;
  const singleFailure=Object.values(state.singleImageRecovery?.[batch.id]?.failures||{}).find(f=>!state.filledAssets?.includes(f.assetId));
  if(singleFailure)return {...singleFailure,batchId:batch.id};
  const attempt=state.generationAttempts?.[batch.id]||0,prefix=path.join(folder,batch.id+'-attempt-'+attempt);
  // A saved result always wins over an uncertain call record; recover it first.
  if(fs.existsSync(prefix+'-source.png')||fs.existsSync(prefix+'-image.json'))return null;
  let record;try{record=JSON.parse(fs.readFileSync(prefix+'-call.json','utf8'));}catch{if(attempt>0)record={status:'unknown'};}
  if(record)return {...classify(record),batchId:batch.id,...(record.code?{code:record.code}:{}),...(String(record.message||'').match(/Request\s*id\s*:\s*([\w-]+)/i)?{requestId:String(record.message).match(/Request\s*id\s*:\s*([\w-]+)/i)[1]}:{})};
 return null;
}
function recoverableBatches(folder,state){
 const issues=state.generationIssues||(state.generationFailure?[state.generationFailure]:[]);
 return (state.batches||[]).flatMap(batch=>{
  if(batch.rows.flat().every(id=>state.filledAssets?.includes(id)))return [];
  const attempt=state.generationAttempts?.[batch.id]||state.generatedSheets?.[batch.id]||0,prefix=path.join(folder,`${batch.id}-attempt-${attempt}`);
  const source=fs.existsSync(prefix+'-source.png'),manifest=fs.existsSync(prefix+'-image.json');
  if(!source&&!manifest)return [];
  return [{batchId:batch.id,kind:issues.find(i=>i.batchId===batch.id)?.kind||(source?'crop':'download'),imageCount:batch.rows.flat().length}];
 });
}
function issueDetails(folder,state){
 const issues=state.generationIssues||(state.generationFailure?[{...state.generationFailure,message:state.generationError}]:[]);
 return issues.flatMap(issue=>{const batch=state.batches?.find(b=>b.id===issue.batchId);if(!batch||batch.rows.flat().every(id=>state.filledAssets?.includes(id))&&issue.kind!=='assembly')return [];
  const info=batchFailure(folder,state,batch);return [{...issue,...(info||{}),imageCount:batch.rows.flat().length}];
 });
}
function remainingIndependent(folder,state){
 const issues=state.generationIssues||(state.generationFailure?[state.generationFailure]:[]);
 if(issues.some(i=>['assembly','budget'].includes(i.kind)))return [];
 const globalCategories=['balance','credentials','rate-limit','unavailable','invalid-request'];
 if(issues.some(i=>{const batch=state.batches?.find(b=>b.id===i.batchId);return globalCategories.includes(i.category||(batch?batchFailure(folder,state,batch)?.category:null));}))return [];
 const failed=new Set((state.generationIssues||[]).map(i=>i.batchId));if(state.generationFailure)failed.add(state.generationFailure.batchId);
 return (state.batches||[]).filter(b=>!b.rows.flat().every(id=>state.filledAssets?.includes(id))&&!failed.has(b.id)&&!batchFailure(folder,state,b)&&(!b.referenceBatchId||fs.existsSync(path.join(folder,b.referenceBatchId+'-source.png'))));
}
function recoveryInfo(folder,state){
 if(!state.generationError)return null;
 if(['assembly','budget'].includes(state.generationFailure?.kind))return null;
 const candidates=state.generationFailure?.batchId?[...(state.batches||[]).filter(b=>b.id===state.generationFailure.batchId),...(state.batches||[]).filter(b=>b.id!==state.generationFailure.batchId)]:state.batches||[];
 const info=candidates.map(b=>batchFailure(folder,state,b)).find(Boolean);
 return info?{...info,remainingIndependent:remainingIndependent(folder,state).length}:null;
}
function assertContinuation(folder,state,{acknowledgeUncertain=false,batchId}={}){
 if(batchId!==undefined){
  const batch=state.batches?.find(b=>b.id===batchId);if(!batch)throw Object.assign(Error('要处理的图片批次不存在。'),{status:400});
  const info=batchFailure(folder,state,batch);
  if(info&&(info.retry==='blocked'||info.retry==='confirm'&&!acknowledgeUncertain))throw Object.assign(Error(info.message),{status:409,imageFailure:info});
  return;
 }
 const info=recoveryInfo(folder,state);if(!info)return;
 if(info.remainingIndependent||recoverableBatches(folder,state).length)return;
 if(info.retry==='blocked'||info.retry==='confirm'&&!acknowledgeUncertain)throw Object.assign(Error(info.message+(info.retry==='confirm'?' 如需重新请求，请明确确认可能再次计费。':'')),{status:409,imageFailure:info});
}
module.exports={classify,responseError,batchFailure,recoveryInfo,remainingIndependent,recoverableBatches,issueDetails,assertContinuation};
