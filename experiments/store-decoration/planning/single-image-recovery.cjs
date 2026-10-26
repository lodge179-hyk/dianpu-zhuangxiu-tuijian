const fs=require('node:fs'),path=require('node:path'),sharp=require('sharp');
const {generateSheet,recoverSheet}=require('./ark-image-provider.cjs');
const {aspectRatios}=require('./plan.cjs');
const {classify}=require('./image-failure.cjs');

function singleBatch(plan,batch,asset){
 const studio=batch.studio||plan.studio;
 return {...batch,id:`single-${batch.id}-${asset.id}`,rows:[[asset.id]],panelCount:1,referenceBatchId:null,studio,
  productReferences:asset.productReferences||[],
  visualReferences:(batch.visualReferences||[]).flatMap(ref=>{const uses=(ref.uses||[]).filter(u=>u.assetId===asset.id).map(u=>({...u,row:1,column:1}));return uses.length||ref.campaign?[{...ref,uses}]:[];}),
  prompt:[`生成一张独立、完整的店铺装修图片，宽高比 ${asset.aspect}。这是单张图片，不是素材总图。不要画拼图、网格、分隔线、洋红边框、其他画面或额外的文字区。背景连续铺满画布，商品与完整文案都放在图内。`,batch.styleLock||'',
   `本图主体：${asset.subject||asset.prompt||''}\n构图：${asset.composition||asset.prompt||''}\n${asset.layoutBrief||''}`,
   studio?.options.preserveProducts?'保留所附原商品的外形、颜色、纹样和可见标识；不替换成视觉案例商品，不混合款式。':'按本图商品与设计方向创作，不复制视觉案例中的商品或标识。',
   asset.artwork?`本图仅绘制这些设计文案：标题“${asset.artwork.heading||''}”；说明“${asset.artwork.body||''}”。无文案则不加字。文字与主体分离、完整可读，不添加价格或平台控件。`:''].filter(Boolean).join('\n\n')};
}
async function fitSingle(bytes,ratio){
 // A whole single-image response has no regions to assign or split. Preserve
 // its complete composition if the provider misses the requested aspect ratio.
 const {fitArtwork}=require('./artwork-fit.cjs');
 try{return await fitArtwork(bytes,ratio,{protectedBox:{left:0,top:0,right:1000,bottom:1000}});}
 catch(error){
  if(!/目标比例无法保留/.test(error.message))throw error;
  const {width,height}=await sharp(bytes).metadata(),w=Math.ceil(Math.max(width,height*ratio)),h=Math.ceil(Math.max(height,width/ratio));
  const scale=Math.min(1,Math.sqrt(16000000/(w*h))),outWidth=Math.floor(w*scale),outHeight=Math.floor(h*scale);
  return {buffer:await sharp(bytes).resize({width:outWidth,height:outHeight,fit:'contain',background:'#ffffff'}).png().toBuffer(),fitMethod:'whole-image-contain',removedAreaPercent:0,paddingAreaPercent:+((1-width*height/(w*h))*100).toFixed(2)};
 }
}
async function recoverSingles(run,batch,save,{fetcher,acknowledgeUncertain=false,onStatus=()=>{},retryDelayMs=1500}={}){
 const state=run.state,folder=run.folder;
 state.singleImageRecovery||={};const record=state.singleImageRecovery[batch.id]||={attempts:{},failures:{},completed:[],startedAt:new Date().toISOString()};
 const reports=[];
 for(const id of batch.rows.flat()){
  if(state.filledAssets.includes(id))continue;
  const asset=state.plan.assets.find(a=>a.id===id),single=singleBatch(state.plan,batch,asset);let attempt=record.attempts[id]||0;
  state.generationActiveBatchId=batch.id;state.generationBatchStartedAt=new Date().toISOString();
  onStatus(`正在单独补全第 ${batch.rows.flat().indexOf(id)+1} / ${batch.rows.flat().length} 张图片`);
  let bytes=await recoverSheet(folder,single,attempt,{fetcher});
  if(!bytes&&attempt){let audit;try{audit=JSON.parse(fs.readFileSync(path.join(folder,`${single.id}-attempt-${attempt}-call.json`),'utf8'));}catch{}const failure=record.failures[id]||classify(audit||{status:'unknown'});if(failure.retry==='blocked'||failure.retry==='confirm'&&!acknowledgeUncertain)throw Object.assign(Error(failure.message),{imageFailure:failure});}
  let transientRetries=0;
  while(!bytes){
   attempt++;record.attempts[id]=attempt;delete record.failures[id];save(folder,state);
   try{bytes=await generateSheet(folder,state.plan,single,attempt,{fetcher,onRequest:()=>{state.imageGenerationCallsByThisTool=(state.imageGenerationCallsByThisTool||0)+1;save(folder,state);}});}
   catch(error){
    // A saved response is recoverable without another generation charge.
    if(error.phase==='download'){try{bytes=await recoverSheet(folder,single,attempt,{fetcher});if(bytes)break;}catch{}}
    let audit;try{audit=JSON.parse(fs.readFileSync(path.join(folder,`${single.id}-attempt-${attempt}-call.json`),'utf8'));}catch{}
    const info=error.imageFailure||classify(audit||{status:'unknown'});record.failures[id]={...info,assetId:id,code:audit?.code};save(folder,state);
    if(info.retry==='later'&&transientRetries++===0){onStatus('单张补图服务暂时繁忙，正在自动重试一次');await new Promise(r=>setTimeout(r,retryDelayMs));continue;}
    throw Object.assign(error,{imageFailure:info,phase:'generation'});
   }
  }
  const fitted=await fitSingle(bytes,aspectRatios[asset.aspect]);
  const target=path.join(folder,'assets',id+'.png'),temp=target+'.recovering';fs.writeFileSync(temp,fitted.buffer);fs.renameSync(temp,target);
  const report={assetId:id,method:'single-image-recovery',source:`${single.id}-attempt-${attempt}-source.png`,fitMethod:fitted.fitMethod,removedAreaPercent:fitted.removedAreaPercent,paddingAreaPercent:fitted.paddingAreaPercent||0};
  fs.writeFileSync(path.join(folder,`${single.id}-fit.json`),JSON.stringify(report,null,2));reports.push(report);
  state.filledAssets=[...new Set([...state.filledAssets,id])];state.assetRevisions={...state.assetRevisions,[id]:Date.now()};record.completed=[...new Set([...record.completed,id])];delete record.failures[id];save(folder,state);
 }
 // Later batches may refer to this batch. Build their reference from the
 // completed images so successful single-image recovery satisfies that dependency.
 const overlays=[];let top=0;
 for(const row of batch.rows){const cellWidth=Math.floor(960/row.length),height=Math.round(cellWidth/aspectRatios[state.plan.assets.find(a=>a.id===row[0]).aspect]);for(const [i,id]of row.entries())overlays.push({input:await sharp(path.join(folder,'assets',id+'.png')).resize({width:cellWidth,height,fit:'contain',background:'#ffffff'}).png().toBuffer(),left:i*cellWidth,top});top+=height;}
 await sharp({create:{width:960,height:top,channels:3,background:'#ffffff'}}).composite(overlays).png().toFile(path.join(folder,batch.id+'-source.png'));
 record.completedAt=new Date().toISOString();state.importedBatches=[...new Set([...(state.importedBatches||[]),batch.id])];save(folder,state);
 return {batchId:batch.id,method:'single-image-recovery',crops:reports};
}
module.exports={singleBatch,fitSingle,recoverSingles};
