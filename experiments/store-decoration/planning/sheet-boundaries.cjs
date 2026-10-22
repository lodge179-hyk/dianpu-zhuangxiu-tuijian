const sharp = require('sharp');
const { framedRegions } = require('./crop.cjs');

// Alternative separator colors are accepted only when long straight edges form
// closed, rectangular panels. No planned grid, equal split or model coordinates.
async function outlinedRegions(bytes) {
  const { data, info } = await sharp(bytes).resize({ width: 720, height: 720, fit: 'inside', withoutEnlargement: true }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info, mask = new Uint8Array(width * height);
  const distance = (a, b) => Math.max(...[0, 1, 2].map(c => Math.abs(data[a * channels + c] - data[b * channels + c])));
  const minimum = Math.max(30, Math.floor(Math.min(width, height) * .18));
  function markLine(length, index, edge) {
    let start = -1, last = -1;
    for (let p = 0; p <= length + 2; p++) {
      if (p < length && edge(p)) { if (start < 0) start = p; last = p; }
      if (start >= 0 && p - last > 2) {
        if (last - start + 1 >= minimum) for (let q = start; q <= last; q++) mask[index(q)] = 1;
        start = -1;
      }
    }
  }
  for (let y = 2; y < height - 2; y++) markLine(width, x => y * width + x, x => distance((y - 2) * width + x, (y + 2) * width + x) > 30);
  for (let x = 2; x < width - 2; x++) markLine(height, y => y * width + x, y => distance(y * width + x - 2, y * width + x + 2) > 30);
  // Join only the few pixels at intersecting detected edges, not missing borders.
  const closed = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (mask[y * width + x]) {
    for (let yy = Math.max(0, y - 1); yy <= Math.min(height - 1, y + 1); yy++)
      for (let xx = Math.max(0, x - 1); xx <= Math.min(width - 1, x + 1); xx++) closed[yy * width + xx] = 1;
  }
  const candidates = framedRegions((x, y) => !!closed[y * width + x], width, height, minimum, { minFill: 0 }) || [];
  // Edge masks can contain image details and the hollow center of a thick frame.
  // Require support along all four borders, then keep only innermost panels.
  const rectangular = candidates.filter(b => {
    const coverage = (length, index) => Array.from({length}, (_,i) => closed[index(i)] || 0).reduce((n,v)=>n+v,0) / length;
    return coverage(b.width,x=>(b.top-1)*width+b.left+x)>.94
      && coverage(b.width,x=>(b.top+b.height)*width+b.left+x)>.94
      && coverage(b.height,y=>(b.top+y)*width+b.left-1)>.94
      && coverage(b.height,y=>(b.top+y)*width+b.left+b.width)>.94;
  });
  const boxes = rectangular.filter(b => !rectangular.some(a => a!==b && a.left>=b.left && a.top>=b.top && a.left+a.width<=b.left+b.width && a.top+a.height<=b.top+b.height));
  if (!boxes?.length || boxes.length > 24 || boxes.reduce((n, b) => n + b.width * b.height, 0) < width * height * .60) return null;
  const original = await sharp(bytes).metadata(), sx = original.width / width, sy = original.height / height;
  return boxes.map(b => {
    const left = Math.ceil(b.left * sx), top = Math.ceil(b.top * sy);
    return { left, top, width: Math.floor((b.left + b.width) * sx) - left, height: Math.floor((b.top + b.height) * sy) - top };
  });
}
// A divider can reach almost to the canvas edge while the outside border is
// absent. Extend only the observed long lines' short end gaps, never an expected
// row/column grid. These are candidates for semantic confirmation, not crops.
function edgeSupportedRegions(isSeparator,width,height){
 const mask=new Uint8Array(width*height),columns=Array.from({length:width},()=>({count:0,first:height,last:-1})),rows=Array.from({length:height},()=>({count:0,first:width,last:-1}));
 for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(isSeparator(x,y)){
  mask[y*width+x]=1;const c=columns[x],r=rows[y];c.count++;c.first=Math.min(c.first,y);c.last=y;r.count++;r.first=Math.min(r.first,x);r.last=x;
 }
 const supported=(line,length)=>line.count/length>=.85&&line.first<=length*.05&&line.last>=length*.95;
 const vertical=columns.map((r,x)=>supported(r,height)?x:-1).filter(x=>x>=0),horizontal=rows.map((r,y)=>supported(r,width)?y:-1).filter(y=>y>=0);
 if(!vertical.length||!horizontal.length)return null;
 for(const x of vertical){const r=columns[x];for(let y=0;y<r.first;y++)mask[y*width+x]=1;for(let y=r.last+1;y<height;y++)mask[y*width+x]=1;}
 for(const y of horizontal){const r=rows[y];for(let x=0;x<r.first;x++)mask[y*width+x]=1;for(let x=r.last+1;x<width;x++)mask[y*width+x]=1;}
 const boxes=framedRegions((x,y)=>!x||!y||x===width-1||y===height-1||!!mask[y*width+x],width,height,Math.max(40,Math.ceil(Math.min(width,height)*.06)));
 if(!boxes?.length||boxes.length>24||boxes.reduce((n,b)=>n+b.width*b.height,0)<width*height*.75)return null;
 return boxes;
}
module.exports = { outlinedRegions, edgeSupportedRegions };
