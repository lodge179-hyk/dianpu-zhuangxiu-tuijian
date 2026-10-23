const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {timingProfile,defaults}=require('./generation-timing.cjs'),timing=require('./studio-timing.js');
test('timing learns only bounded successful audits and falls back for insufficient history',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'timing-audits-'));
 try{
  assert.deepEqual(timingProfile(root,1).batch,defaults.batch);
  const folder=path.join(root,'11111111-2222-4333-8444-555555555555');fs.mkdirSync(folder);
  for(let i=0;i<4;i++)fs.writeFileSync(path.join(folder,'batch-'+i+'-attempt-1-call.json'),JSON.stringify({status:i===3?'failed':'completed',provider:'volcengine',durationMs:i===3?900000:90000,secret:'must not leave audit'}));
  fs.writeFileSync(path.join(folder,'broken-call.json'),'{');const profile=timingProfile(root,61002);
  assert.equal(profile.samples.batch,3);assert.deepEqual(profile.batch,[87,141]);assert.deepEqual(profile.localImage,defaults.localImage);assert.equal(profile.typicalBatches,3);assert(!JSON.stringify(profile).includes('secret'));
 }finally{assert(path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep));fs.rmSync(root,{recursive:true,force:true});}
});
test('whole and local estimates count remaining work, survive reload, and never promise zero while pending',()=>{
 const now=Date.parse('2026-10-23T12:00:00Z'),ago=seconds=>new Date(now-seconds*1000).toISOString(),p={batch:[60,120],localImage:[60,120],preparation:[120,240],typicalBatches:7};
 const state={status:'generating',batches:[{id:'a',rows:[['one','two']]},{id:'b',rows:[['three']]}],filledAssets:[],generationActiveBatchId:'a',generationBatchStartedAt:ago(30)};
 assert.equal(timing.whole(state,p,now),'预计还需 1–4 分钟');
 assert.equal(timing.whole({...state,filledAssets:['one','two'],generationActiveBatchId:'b',generationBatchStartedAt:ago(0)},p,now),'预计还需 1–2 分钟');
 assert.equal(timing.whole({...state,status:'ready'},p,now),'');
 assert.equal(timing.whole({...state,generationDeferredBatches:['a','b']},p,now),'正在保存已完成的图片');
 assert.match(timing.whole({...state,generationBatchStartedAt:ago(600)},p,now),/处理较慢.*10 分钟/);
 assert.equal(timing.whole({status:'planning',createdAt:ago(0)},p,now),'预计还需 9–18 分钟');
 assert.match(timing.whole({status:'planning',createdAt:ago(900)},p,now),/预估更久/);
 assert.match(timing.whole({status:'planning',createdAt:ago(900),preparationStartedAt:ago(0)},p,now),/9–18/,'resume has a new clock');
 const e={status:'proposed',imageCount:3,createdAt:ago(86400)};
 assert.equal(timing.local(e,p,now),'预计生图 3–6 分钟','waiting for approval is not generation time');
 assert.equal(timing.local({...e,status:'generating',generatedImageCount:2,activeImageStartedAt:ago(30)},p,now),'预计还需 1–2 分钟');
 assert.match(timing.local({...e,status:'generating',activeImageStartedAt:ago(600)},p,now),/预估更久/);
 for(const status of ['applied','failed','clarify','planning','restored'])assert.equal(timing.local({...e,status},p,now),'');
 assert.equal(timing.local({...e,imageCount:0},p,now),'');assert.equal(timing.local({...e,status:'failed',canContinue:true,generatedImageCount:2},p,now),'预计生图 1–2 分钟');
 assert(!timing.whole({...state,generationBatchStartedAt:'bad'},p,now).includes('NaN'));
});
