// Keep only meaningful mapping fields. Never feed damaged JSON keys or model
// prose back as a coordinate correction: that can amplify a broken response.
function invalid() {
 return Object.assign(Error('图片定位响应字段不完整，尚未修改已有素材。'), {code:'MODEL_OUTPUT_INVALID_MAPPING'});
}
function object(value){return value&&typeof value==='object'&&!Array.isArray(value);}
function box(value){
 const data=object(value?.data)?value.data:value;
 if(!object(data)||!['left','top','right','bottom'].every(k=>Number.isFinite(data[k])))throw invalid();
 const result=Object.fromEntries(['left','top','right','bottom'].map(k=>[k,data[k]]));
 const mode=value.mode??data.mode;
 if(mode==='detail')result.mode=mode;
 return result;
}
function mappingResponse(value,ids,{regionIds}={}){
 if(!object(value)||typeof value.complete!=='boolean')throw invalid();
 if(!value.complete)return {complete:false,reason:typeof value.reason==='string'?value.reason.slice(0,400):''};
 if(!Array.isArray(value.assets)||value.assets.length!==ids.length)throw invalid();
 const seen=new Set(),assets=value.assets.map(item=>{
  if(!object(item)||!ids.includes(item.assetId)||seen.has(item.assetId))throw invalid();
  seen.add(item.assetId);
  const hasIds=Array.isArray(item.regionIds),hasBoxes=Array.isArray(item.boxes);
  if(hasIds===hasBoxes)throw invalid();
  const parts=hasIds?item.regionIds:item.boxes;
  if(!parts.length||parts.length>24)throw invalid();
  if(hasIds&&!parts.every(n=>Number.isInteger(n)&&n>0))throw invalid();
  if(hasIds&&regionIds&&!parts.every(n=>regionIds.includes(n)))throw invalid();
  const result={assetId:item.assetId,...(hasIds?{regionIds:[...parts]}:{boxes:parts.map(box)})};
  if(item.protectedBox!==undefined)result.protectedBox=box(item.protectedBox);
  if(item.partProtectedBoxes!==undefined){
   if(!Array.isArray(item.partProtectedBoxes)||item.partProtectedBoxes.length!==parts.length)throw invalid();
   result.partProtectedBoxes=item.partProtectedBoxes.map(box);
  }
  return result;
 });
 const result={complete:true,assets};
 if(value.coordinateSpace!==undefined){
  if(!['normalized-1000','pixels'].includes(value.coordinateSpace))throw invalid();
  result.coordinateSpace=value.coordinateSpace;
 }
 if(value.imageSize!==undefined){
  if(!object(value.imageSize)||!['width','height'].every(k=>Number.isFinite(value.imageSize[k])&&value.imageSize[k]>0))throw invalid();
  result.imageSize={width:value.imageSize.width,height:value.imageSize.height};
 }
 return result;
}
const formatFailure=error=>['MODEL_OUTPUT_TRUNCATED','MODEL_OUTPUT_INVALID_JSON','MODEL_OUTPUT_INVALID_MAPPING'].includes(error.code);
module.exports={mappingResponse,formatFailure};
