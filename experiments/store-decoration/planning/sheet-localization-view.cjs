const sharp=require('sharp');

const xml=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));

// These views expose coordinate arithmetic, not inferred artwork boundaries.
// Keep the source dimensions unchanged so every guide uses the same 0–1000 axes.
async function localizationView(image,sheet,located,prepared){
 const {width,height}=await sharp(image).metadata(),font=Math.max(11,Math.round(Math.min(width,height)*.018));
 const marks=[];
 for(let n=100;n<1000;n+=100){
  const x=n*width/1000,y=n*height/1000;
  marks.push(`<path d="M${x} 0V${height}M0 ${y}H${width}" stroke="#00a8ef" stroke-opacity=".5" stroke-dasharray="4 5"/>`,
   `<text x="${x+2}" y="${font+3}">${n}</text><text x="2" y="${y-3}">${n}</text>`);
 }
 const regions=new Map((located?.regions||[]).map(r=>[r.id,r])),crops=[];
 for(const asset of located?.value.assets||[])for(const id of asset.regionIds){
  const rect=regions.get(id).rect,x=rect.left/sheet.width*width,y=rect.top/sheet.height*height,w=rect.width/sheet.width*width,h=rect.height/sheet.height*height;
  marks.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="#ed421c" stroke-width="3"/><text x="${x+4}" y="${Math.min(height-font,y+font+4)}">${xml(asset.assetId)}</text>`);
  crops.push({assetId:asset.assetId,rect});
 }
 const overlay=Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><g font-family="sans-serif" font-size="${font}" font-weight="bold" fill="#102530" stroke="white" stroke-width="2" paint-order="stroke">${marks.join('')}</g></svg>`);
 const guide=await sharp(image).composite([{input:overlay}]).jpeg({quality:90}).toBuffer();
 let previews;
 const previewItems=prepared?.map(p=>({assetId:p.report.assetId,buffer:p.buffer}))||crops;
 if(previewItems.length){
  const w=400,h=340,columns=Math.min(3,previewItems.length),overlays=[];
  for(const [i,crop]of previewItems.entries()){
   const source=crop.buffer?sharp(crop.buffer):sharp(sheet.normalized).extract(crop.rect);
   const thumb=await source.resize({width:w-16,height:h-40,fit:'inside',withoutEnlargement:true}).png().toBuffer(),meta=await sharp(thumb).metadata(),left=i%columns*w,top=Math.floor(i/columns)*h;
   overlays.push({input:Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="32"><text x="8" y="24" font-family="sans-serif" font-size="20">${xml(crop.assetId)}</text></svg>`),left,top},
    {input:Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${meta.width+2}" height="${meta.height+2}"><rect width="100%" height="100%" fill="#313b44"/></svg>`),left:left+Math.floor((w-meta.width)/2)-1,top:top+35},
    {input:thumb,left:left+Math.floor((w-meta.width)/2),top:top+36});
  }
  previews=await sharp({create:{width:columns*w,height:Math.ceil(previewItems.length/columns)*h,channels:3,background:'#c7cfd5'}}).composite(overlays).jpeg({quality:90}).toBuffer();
 }
 return {guide,previews,crops};
}
module.exports={localizationView};
