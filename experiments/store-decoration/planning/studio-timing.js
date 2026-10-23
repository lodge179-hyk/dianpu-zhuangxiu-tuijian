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
   if(spent>p.preparation[1])return '方案准备比预估更久，仍在处理中';
   const count=state.batches?.length||p.typicalBatches;
   return '预计还需 '+duration(Math.max(30,p.preparation[0]-spent)+count*p.batch[0],Math.max(30,p.preparation[1]-spent)+count*p.batch[1]);
  }
  if(state.generationKind==='restore')return '正在恢复已保存的图片与排版';
  const count=state.batches?.filter(b=>!state.generationDeferredBatches?.includes(b.id)&&!b.rows.flat().every(id=>state.filledAssets?.includes(id))).length;
  if(count===0)return state.generationDeferredBatches?.length?'正在保存已完成的图片':'图片已完成，正在完成排版';
  const active=state.batches?.find(b=>b.id===state.generationActiveBatchId),inFlight=active&&!active.rows.flat().every(id=>state.filledAssets?.includes(id));
  const spent=inFlight?elapsed(state.generationBatchStartedAt,now):0;
  if(spent>p.batch[1])return `当前图片处理较慢，已等待 ${Math.max(1,Math.floor(spent/60))} 分钟`;
  return '预计还需 '+remaining(count||p.typicalBatches,p.batch,spent);
 }
 function local(edit,profile={},now=Date.now()){
  if(!edit?.imageCount||!['proposed','generating','failed'].includes(edit.status)||edit.status==='failed'&&!edit.canContinue)return '';
  const p={...defaults,...profile},count=Math.max(0,edit.imageCount-(edit.generatedImageCount||0));
  if(!count)return edit.status==='generating'?'图片已完成，正在应用修改':'图片已保存，继续后恢复排版';
  const spent=edit.status==='generating'?elapsed(edit.activeImageStartedAt,now):0;
  if(spent>p.localImage[1])return `本次生图比预估更久，已等待 ${Math.max(1,Math.floor(spent/60))} 分钟`;
  return (edit.status==='generating'?'预计还需 ':'预计生图 ')+remaining(count,p.localImage,spent);
 }
 const api={whole,local,duration};if(typeof module==='object'&&module.exports)module.exports=api;else root.studioTiming=api;
})(typeof window==='undefined'?this:window);
