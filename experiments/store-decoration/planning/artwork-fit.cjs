const sharp=require('sharp');

// AI identifies the necessary product and ALL native text. Geometry fits that
// protected area to the actual slot without palette bars or product distortion.
async function fitArtwork(bytes,ratio,{protectedBox,allowCenterCrop=.03}={}){
 const mode=protectedBox?.mode||protectedBox?.data?.mode;
 protectedBox=protectedBox?.data||protectedBox;
 const {width,height}=await sharp(bytes).metadata();
 const cropWidth=Math.min(width,Math.floor(height*ratio)),cropHeight=Math.min(height,Math.floor(width/ratio));
 const removed=1-cropWidth*cropHeight/(width*height);
 let left=Math.floor((width-cropWidth)/2),top=Math.floor((height-cropHeight)/2);
 if(protectedBox){
  const b=protectedBox,v=[b.left,b.top,b.right,b.bottom];
  if(v.some(n=>typeof n!=='number'||!Number.isFinite(n)||n<0||n>1000)||b.right<=b.left||b.bottom<=b.top)throw Error('构图保护区域坐标无效。');
  const l=Math.floor(b.left*width/1000),r=Math.ceil(b.right*width/1000),t=Math.floor(b.top*height/1000),bottom=Math.ceil(b.bottom*height/1000);
  // A detail image intentionally shows part of a product. The visual model
  // can explicitly choose its focal area instead of claiming that every pixel
  // of the surrounding product must fit. Text-bearing artwork uses protection.
  if(mode==='detail'){
   left=Math.max(0,Math.min(width-cropWidth,Math.round((l+r-cropWidth)/2)));top=Math.max(0,Math.min(height-cropHeight,Math.round((t+bottom-cropHeight)/2)));
   const cropRect={left,top,width:cropWidth,height:cropHeight};
   return {buffer:await sharp(bytes).extract(cropRect).png().toBuffer(),fitMethod:'detail-focus',removedAreaPercent:+(removed*100).toFixed(2),cropRect};
  }
  // A few pixels of ratio drift should not force removal of boundary content.
  // This bounded edge continuation is only for <=3%; large mismatches require
  // a verified content window and never fall back to wide artificial wings.
  if((r-l>cropWidth||bottom-t>cropHeight)&&removed<=.03){
   const dx=Math.max(0,Math.ceil(height*ratio)-width),dy=Math.max(0,Math.ceil(width/ratio)-height);
   const buffer=await sharp(bytes).extend({left:Math.floor(dx/2),right:Math.ceil(dx/2),top:Math.floor(dy/2),bottom:Math.ceil(dy/2),extendWith:'copy'}).png().toBuffer();
   return {buffer,fitMethod:'near-native-edges',removedAreaPercent:0,paddingAreaPercent:+((1-width*height/((width+dx)*(height+dy)))*100).toFixed(2),cropRect:{left:0,top:0,width,height}};
  }
  // Vision boxes are approximate and independently rounded to source pixels.
  // Do not send a valid composition back to the model for a 1–4px discrepancy.
  const tolerance=Math.max(2,Math.ceil(Math.min(width,height)*.004));
  if(r-l>cropWidth+tolerance||bottom-t>cropHeight+tolerance)throw Error(`目标比例无法保留指定的商品与完整文案：保护区域 ${r-l}×${bottom-t}px，可用窗口 ${cropWidth}×${cropHeight}px，需要重新确认必要内容的边界。`);
  const mx=Math.min(Math.round(width*.02),Math.max(0,Math.floor((cropWidth-(r-l))/2))),my=Math.min(Math.round(height*.02),Math.max(0,Math.floor((cropHeight-(bottom-t))/2)));
  left=Math.min(width-cropWidth,Math.max(0,r+mx-cropWidth,Math.min(left,l-mx)));top=Math.min(height-cropHeight,Math.max(0,bottom+my-cropHeight,Math.min(top,t-my)));
 }else if(removed>allowCenterCrop)throw Error('比例偏差需要构图保护区域，不能用补边或盲目居中裁剪适配。');
 if(Math.min(cropWidth,cropHeight)<24)throw Error('适配后的素材过小。');
 const cropRect={left,top,width:cropWidth,height:cropHeight};
 return {buffer:await sharp(bytes).extract(cropRect).png().toBuffer(),fitMethod:protectedBox?'protected-cover':'bounded-center-crop',removedAreaPercent:+(removed*100).toFixed(2),cropRect};
}
async function fitParts(parts,ratio,axis,protectedBoxes){
 if(!Array.isArray(protectedBoxes)||protectedBoxes.length!==parts.length)throw Error('多幅图组成一个素材时，需按上到下或左到右提供 partProtectedBoxes，每个子画面单独保护主体后合并，不能整体居中裁掉其中一幅。');
 const vertical=axis==='vertical',sizes=await Promise.all(parts.map(p=>sharp(p).metadata()));
 const breadth=Math.min(...sizes.map(s=>vertical?s.width:s.height));
 const length=vertical?Math.floor(breadth/ratio):Math.floor(breadth*ratio),total=sizes.reduce((sum,s)=>sum+(vertical?s.height:s.width),0);
 const fitted=[],partFits=[];let offset=0,removed=0,outputBreadth=breadth;
 for(let i=0;i<parts.length;i++){
  const share=i===parts.length-1?length-offset:Math.round(length*(vertical?sizes[i].height:sizes[i].width)/total);
  const targetRatio=vertical?breadth/share:share/breadth;
  const fit=await fitArtwork(parts[i],targetRatio,{protectedBox:protectedBoxes[i]});
  const actual=await sharp(fit.buffer).metadata();outputBreadth=Math.min(outputBreadth,vertical?actual.width:actual.height);
  fitted.push({buffer:fit.buffer,share});partFits.push({cropRect:fit.cropRect,protectedBox:protectedBoxes[i],fitMethod:fit.fitMethod});offset+=share;removed+=fit.removedAreaPercent/parts.length;
 }
 const outputLength=Math.floor(length*outputBreadth/breadth),overlays=[];offset=0;
 for(const [i,f] of fitted.entries()){
  const share=i===fitted.length-1?outputLength-offset:Math.round(f.share*outputBreadth/breadth);
  const input=await sharp(f.buffer).resize(vertical?{width:outputBreadth,height:share,fit:'fill'}:{width:share,height:outputBreadth,fit:'fill'}).png().toBuffer();
  overlays.push({input,left:vertical?0:offset,top:vertical?offset:0});offset+=share;
 }
 const buffer=await sharp({create:{width:vertical?outputBreadth:outputLength,height:vertical?outputLength:outputBreadth,channels:3,background:'#ffffff'}}).composite(overlays).png().toBuffer();
 return {buffer,fitMethod:'protected-parts',partFits,removedAreaPercent:+removed.toFixed(2),paddingAreaPercent:0};
}
function protectionBox(item){
 if(item.protectedBox)return item.protectedBox.data||item.protectedBox;
 if(item.partProtectedBoxes?.length){
  const boxes=item.partProtectedBoxes.map(b=>b.data||b);
  return {left:Math.min(...boxes.map(b=>b.left)),top:Math.min(...boxes.map(b=>b.top)),right:Math.max(...boxes.map(b=>b.right)),bottom:Math.max(...boxes.map(b=>b.bottom))};
 }
}
module.exports={fitArtwork,fitParts,protectionBox};
