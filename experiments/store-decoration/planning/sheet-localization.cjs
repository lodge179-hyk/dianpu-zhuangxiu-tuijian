// The model identifies complete artwork bounds. Explicit boxes are authoritative;
// pixels must not move them toward a stronger neighboring border or divider.
function locateAssets(value,sheet,ids){
 if(value?.complete!==true||!Array.isArray(value.assets))throw Error('视觉识别尚未确认完整素材'+(typeof value?.reason==='string'?'：'+value.reason.slice(0,180):'，已保留总图。'));
 const assets=new Set(),regions=[],owners=[],hints=new Map(sheet.regions.map(r=>[r.id,r]));
 // Coordinates have one explicit frame of reference. Legacy saved responses
 // use normalized coordinates; never clamp or infer a scale from invalid boxes.
 const scale=value.coordinateSpace||'normalized-1000';
 if(!['normalized-1000','pixels'].includes(scale))throw Error('视觉定位坐标系无效，未裁剪。');
 const size=scale==='pixels'?sheet.visionSize:{width:1000,height:1000};
 if(!size||scale==='pixels'&&(value.imageSize?.width!==size.width||value.imageSize?.height!==size.height))throw Error('视觉定位图片尺寸不一致，未裁剪。');
 const assignments=value.assets.map(item=>{
  if(!ids.includes(item.assetId)||assets.has(item.assetId))throw Error('恢复结果包含未知或重复的素材。');assets.add(item.assetId);
  const hasBoxes=Array.isArray(item.boxes)&&item.boxes.length>0,hasIds=Array.isArray(item.regionIds)&&item.regionIds.length>0;
  if(hasBoxes===hasIds)throw Error('每个素材需提供一种明确的区域定位。');
  const rects=hasBoxes?item.boxes.map(b=>{
   const v=[b.left,b.top,b.right,b.bottom];
   if(v.some(n=>typeof n!=='number'||!Number.isFinite(n)||n<0)||b.right>size.width||b.bottom>size.height||b.right<=b.left||b.bottom<=b.top)throw Error('视觉定位坐标无效，未裁剪。');
   // Shared coordinates must map to the same pixel edge. Opposite floor/ceil
   // rounding creates a false one-pixel overlap between adjacent regions.
   const left=Math.round(b.left*sheet.width/size.width),top=Math.round(b.top*sheet.height/size.height),right=Math.round(b.right*sheet.width/size.width),bottom=Math.round(b.bottom*sheet.height/size.height);
   if(Math.min(right-left,bottom-top)<24)throw Error('视觉定位区域过小，未裁剪。');
   return {left,top,width:right-left,height:bottom-top};
  }):item.regionIds.map(id=>{if(!hints.has(id))throw Error('恢复引用了不存在的辅助区域。');return hints.get(id).rect;});
  return {assetId:item.assetId,regionIds:rects.map((rect,partIndex)=>{const id=regions.length+1;regions.push({id,rect});owners.push({assetId:item.assetId,partIndex});return id;})};
 });
 if(assets.size!==ids.length)throw Error('视觉定位遗漏素材，未写入不完整批次。');
 const conflicts=[];
 for(let i=0;i<regions.length;i++)for(let j=0;j<i;j++){
  const a=regions[i].rect,b=regions[j].rect,w=Math.min(a.left+a.width,b.left+b.width)-Math.max(a.left,b.left),h=Math.min(a.top+a.height,b.top+b.height)-Math.max(a.top,b.top);
  if(w>0&&h>0){
   const left=Math.max(a.left,b.left),top=Math.max(a.top,b.top);
   conflicts.push({assets:[owners[j],owners[i]],overlapBox:{left:left/sheet.width*1000,top:top/sheet.height*1000,right:(left+w)/sheet.width*1000,bottom:(top+h)/sheet.height*1000}});
  }
 }
 if(conflicts.length)throw Object.assign(Error('视觉定位区域重叠，未重复裁取同一画面。'),{code:'SHEET_LOCALIZATION_OVERLAP',conflicts});
 return {value:{complete:true,assets:assignments},regions};
}
module.exports={locateAssets};
