// The model identifies complete artwork bounds. Pixels only refine a nearby
// straight edge; missing frames never prevent semantic localization.
function locateAssets(value,sheet,ids){
 if(value?.complete!==true||!Array.isArray(value.assets))throw Error('视觉识别尚未确认完整素材'+(typeof value?.reason==='string'?'：'+value.reason.slice(0,180):'，已保留总图。'));
 const assets=new Set(),regions=[],hints=new Map(sheet.regions.map(r=>[r.id,r]));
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
   const left=Math.floor(b.left*sheet.width/size.width),top=Math.floor(b.top*sheet.height/size.height),right=Math.ceil(b.right*sheet.width/size.width),bottom=Math.ceil(b.bottom*sheet.height/size.height);
   if(Math.min(right-left,bottom-top)<24)throw Error('视觉定位区域过小，未裁剪。');
   return refineEdges({left,top,width:right-left,height:bottom-top},sheet);
  }):item.regionIds.map(id=>{if(!hints.has(id))throw Error('恢复引用了不存在的辅助区域。');return hints.get(id).rect;});
  return {assetId:item.assetId,regionIds:rects.map(rect=>{const id=regions.length+1;regions.push({id,rect});return id;})};
 });
 if(assets.size!==ids.length)throw Error('视觉定位遗漏素材，未写入不完整批次。');
 for(let i=0;i<regions.length;i++)for(let j=0;j<i;j++){
  const a=regions[i].rect,b=regions[j].rect,w=Math.min(a.left+a.width,b.left+b.width)-Math.max(a.left,b.left),h=Math.min(a.top+a.height,b.top+b.height)-Math.max(a.top,b.top);
  if(w>0&&h>0)throw Error('视觉定位区域重叠，未重复裁取同一画面。');
 }
 return {value:{complete:true,assets:assignments},regions};
}
function refineEdges(rect,sheet){
 const {width,height,pixel}=sheet;
 // Let the model identify the artwork, then use an actual closed border for
 // precision. This also removes a neighboring gutter accidentally included by
 // an approximate box. Never snap to a small detail or merge several panels.
 const matches=(sheet.regions||[]).map(({rect:r})=>{
  const w=Math.max(0,Math.min(rect.left+rect.width,r.left+r.width)-Math.max(rect.left,r.left));
  const h=Math.max(0,Math.min(rect.top+rect.height,r.top+r.height)-Math.max(rect.top,r.top));
  return {rect:r,iou:w*h/(rect.width*rect.height+r.width*r.height-w*h)};
 }).filter(r=>r.iou>=.72).sort((a,b)=>b.iou-a.iou);
 if(matches.length===1)rect={...matches[0].rect};
 const bounds=[rect.left,rect.top,rect.left+rect.width,rect.top+rect.height];
 function snap(axis,coordinate,start,end,inward){
  const dimension=axis==='x'?width:height,radius=Math.min(48,Math.ceil(dimension*.025));
  let best=null;
  for(let p=Math.max(2,coordinate-radius);p<=Math.min(dimension-3,coordinate+radius);p++){
   let strong=0,total=0,sum=0;
   for(let q=Math.ceil(start+(end-start)*.08);q<end-(end-start)*.08;q+=Math.max(1,Math.floor((end-start)/160))){
    const a=axis==='x'?pixel(p-2,q):pixel(q,p-2),b=axis==='x'?pixel(p+2,q):pixel(q,p+2),d=Math.max(...a.map((v,c)=>Math.abs(v-b[c])));total++;if(d>25)strong++;sum+=d;
   }
   if(total&&strong/total>=.72){const score=sum/total-Math.abs(p-coordinate)*4;if(!best||score>best.score)best={p,score};}
  }
  return best?Math.max(0,Math.min(dimension,best.p+inward*3)):coordinate;
 }
 let left=snap('x',bounds[0],bounds[1],bounds[3],1),right=snap('x',bounds[2],bounds[1],bounds[3],-1),top=snap('y',bounds[1],bounds[0],bounds[2],1),bottom=snap('y',bounds[3],bounds[0],bounds[2],-1);
 // A long saturated strip just outside an edge confirms a separator. Then
 // remove its antialiased fringe too; dark fringes otherwise contaminate padding.
 // Color inside the artwork never triggers trimming on its own.
 function fraction(side,offset,weak=false){
  let count=0,total=0;
  const vertical=side==='left'||side==='right',start=vertical?top:left,end=vertical?bottom:right;
  for(let q=Math.ceil(start+(end-start)*.05);q<end-(end-start)*.05;q+=3){
   const p=side==='left'?left+offset:side==='right'?right-1-offset:side==='top'?top+offset:bottom-1-offset;
   const x=vertical?p:q,y=vertical?q:p;if(x<0||x>=width||y<0||y>=height)continue;
   const[r,g,b]=pixel(x,y);total++;
   if(weak?r-g>18&&b-g>12:r>150&&b>75&&g<140&&r-g>75&&b-g>50)count++;
  }
  return total?count/total:0;
 }
 for(const side of ['left','right','top','bottom']){
  if(![0,-2,-4,-6,-8].some(offset=>fraction(side,offset)>=.7))continue;
  for(let n=0;n<24&&fraction(side,0,true)>.1;n++){
   if(side==='left')left++;else if(side==='right')right--;else if(side==='top')top++;else bottom--;
  }
 }
 if(right-left<24||bottom-top<24)throw Error('视觉定位边界不足以保留完整画面。');
 return {left,top,width:right-left,height:bottom-top};
}
module.exports={locateAssets,refineEdges};
