const fs = require('fs');
const path = require('path');
// Public list price checked 2026-10-20, no free quota/discount assumed.
// https://docs.volcengine.com/docs/ark/model-pricing?lang=zh
const pricing = Object.freeze({
  version: 'seedream-5-pro-2026-10-20', limitFen: 500,
  lowOutputFen: 30, highOutputFen: 60, lowMaxPixels: 2610000,
  extraInputFen: 2, freeInputs: 1, maxInputs: 10,
});
function costFen(size, inputs) {
  const [width,height] = String(size).split(/[x*]/).map(Number);
  if (!width || !height || !Number.isInteger(inputs) || inputs < 0 || inputs > pricing.maxInputs) throw Error('图片费用参数无效，未发起生图。');
  return (width*height <= pricing.lowMaxPixels ? pricing.lowOutputFen : pricing.highOutputFen)
    + Math.max(0,inputs-pricing.freeInputs)*pricing.extraInputFen;
}
function readBudget(folder) {
  const calls = fs.readdirSync(folder).filter(f=>/^[a-z][a-z0-9_-]*-attempt-\d+-call\.json$/.test(f)).flatMap(file=>{
    const call=JSON.parse(fs.readFileSync(path.join(folder,file),'utf8'));
    if(call.provider!=='volcengine' && !call.pricingVersion && !/^structure-\d+-attempt-/.test(file))return [];
    let reservedFen=call.reservedFen;
    if (!Number.isInteger(reservedFen) || reservedFen < 0) {
      // Older calls also count. Unknown history uses the maximum possible price.
      try { const settings=JSON.parse(fs.readFileSync(path.join(folder,file.replace('-call.json','-settings.json')),'utf8'));
        reservedFen=costFen(settings.size,settings.inputImageCount ?? 10);
      } catch { reservedFen=78; }
    }
    return [{stage:file.replace('-call.json',''),reservedFen,status:call.status}];
  });
  const reservedFen=calls.reduce((n,c)=>n+c.reservedFen,0);
  return {pricingVersion:pricing.version,limitFen:pricing.limitFen,reservedFen,remainingFen:Math.max(0,pricing.limitFen-reservedFen),calls};
}
function sizeFor(plan,batch,pixels) {
  const {aspectRatios}=require('./plan.cjs');
  const ratio=batch.rows.reduce((n,row)=>n+1/(row.length*aspectRatios[plan.assets.find(a=>a.id===row[0]).aspect]),0);
  const width=Math.floor(Math.sqrt(pixels/ratio)/16)*16;
  return `${width}x${Math.floor(width*ratio/16)*16}`;
}
function allocateRequest(folder,plan,batch,inputs,remainingBatches=1) {
  if(!Number.isInteger(remainingBatches)||remainingBatches<1)throw Error('缺少剩余图片批次，未发起生图。');
  const budget=readBudget(folder);
  // Keep enough for every remaining sheet, even when it uses all 10 input images.
  const futureFen=(remainingBatches-1)*48;
  const sizes=[sizeFor(plan,batch,2048*2048),sizeFor(plan,batch,1536*1536)];
  const size=sizes.find(size=>costFen(size,inputs)+futureFen<=budget.remainingFen);
  if(!size){
    const error=Error(`本套图片预算上限 ¥5，已占用 ¥${(budget.reservedFen/100).toFixed(2)}（含计费未确认的请求）。剩余额度不足以完成剩余图片，未发起新生图；已完成素材可继续使用或导入。`);
    error.phase='budget';throw error;
  }
  return {size,reservedFen:costFen(size,inputs),pricingVersion:pricing.version,remainingBatches};
}
module.exports={pricing,costFen,readBudget,sizeFor,allocateRequest};
