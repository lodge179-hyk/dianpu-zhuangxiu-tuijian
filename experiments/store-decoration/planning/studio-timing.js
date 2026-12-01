(function(root){
 const defaults={batch:[60,180],localImage:[45,180],preparation:[120,360],typicalBatches:7};
 const elapsed=(start,now)=>Number.isFinite(Date.parse(start))?Math.max(0,(now-Date.parse(start))/1000):0;
 function duration(low,high){const a=Math.max(1,Math.floor(low/60)),b=Math.max(a,Math.ceil(high/60));return a===b?`约 ${b} 分钟`:`${a}–${b} 分钟`;}
 const remaining=(count,range,spent=0)=>duration(Math.max(30,count*range[0]-spent),Math.max(30,count*range[1]-spent));
 function whole(state,profile={},now=Date.now()){
  if(!state||!['planning','generating'].includes(state.status))return '';
  const p={...defaults,...profile};
  if(state.status==='planning'){
   const spent=elapsed(state.preparationStartedAt||state.createdAt,now);
   if(spent>p.preparation[1])return '比预计慢一些，仍在处理';
   const count=state.batches?.length||p.typicalBatches;
   return '预计还需 '+duration(Math.max(30,p.preparation[0]-spent)+count*p.batch[0],Math.max(30,p.preparation[1]-spent)+count*p.batch[1]);
  }
  if(state.generationKind==='restore')return '正在恢复图片和排版';
  const count=state.batches?.filter(b=>!state.generationDeferredBatches?.includes(b.id)&&!b.rows.flat().every(id=>state.filledAssets?.includes(id))).length;
  if(count===0)return state.generationDeferredBatches?.length?'正在保存已完成图片':'图片已完成，正在整理页面';
  const active=state.batches?.find(b=>b.id===state.generationActiveBatchId),inFlight=active&&!active.rows.flat().every(id=>state.filledAssets?.includes(id));
  const spent=inFlight?elapsed(state.generationBatchStartedAt,now):0;
  if(spent>p.batch[1])return `图片处理较慢，已等待 ${Math.max(1,Math.floor(spent/60))} 分钟`;
  return '预计还需 '+remaining(count||p.typicalBatches,p.batch,spent);
 }
 function local(edit,profile={},now=Date.now()){
  if(!edit?.imageCount||!['proposed','generating','failed'].includes(edit.status)||edit.status==='failed'&&!edit.canContinue)return '';
  const p={...defaults,...profile},count=Math.max(0,edit.imageCount-(edit.generatedImageCount||0));
  if(!count)return edit.status==='generating'?'图片已完成，正在保存修改':'图片已保存，可继续恢复排版';
  const spent=edit.status==='generating'?elapsed(edit.activeImageStartedAt,now):0;
  if(spent>p.localImage[1])return `图片生成较慢，已等待 ${Math.max(1,Math.floor(spent/60))} 分钟`;
  return (edit.status==='generating'?'预计还需 ':'图片预计需')+remaining(count,p.localImage,spent);
 }
 const api={whole,local,duration};if(typeof module==='object'&&module.exports)module.exports=api;else root.studioTiming=api;
})(typeof window==='undefined'?this:window);
