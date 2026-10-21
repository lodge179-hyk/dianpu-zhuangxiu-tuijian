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
module.exports = { outlinedRegions };
