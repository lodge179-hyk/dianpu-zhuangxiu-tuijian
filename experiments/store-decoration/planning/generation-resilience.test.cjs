require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {makeFixture}=require('./local-edit-fixture.cjs'),{withCredentials}=require('./credential-context.cjs'),workflow=require('./product-workflow.cjs'),crop=require('./sheet-recovery.cjs');
async function fixture(t,{policy=false,busy=false,invalid=false,cropFailures=0,reserve=0}={}){
 const base=path.resolve(__dirname,'output'),folder=fs.mkdtempSync(path.join(base,'resilience-'));t.after(()=>{assert(folder.startsWith(base+path.sep));fs.rmSync(folder,{recursive:true,force:true});});
 const r=await makeFixture(folder),plan=r.state.plan;
 plan.studio=require('./studio-config.cjs').createStudio('bags',{modules:['signboard']});plan.delivery='platform-slots-v1';
 plan.pageDesign={version:1,background:'#F4F1E8',foreground:'#26352E',alternateBackground:'#293C30',alternateForeground:'#FFFFFF',accent:'#B39261',typography:'sans'};
 plan.artDirection={concept:'测试',narrative:'离线验证',anchors:['统一视觉'],focalAssetId:'first'};
 while(plan.modules.length<12)plan.modules.push({...structuredClone(plan.modules[3]),id:'copy-'+plan.modules.length});
 for(const m of plan.modules)m.narrative={chapter:m.purpose,message:m.purpose,transition:''};
 for(const a of plan.assets)Object.assign(a,{aspect:'1:1',imageForm:'product-photo',prompt:'仅供离线测试的图片说明',direction:{role:'product',camera:'eye-level',background:'浅色',accents:'绿色',treatment:'still-life'}});
 plan.batches=plan.assets.map((a,i)=>({id:'part-'+(i+1),rows:[[a.id]]}));Object.assign(r.state,require('./compose.cjs').compose(folder,plan));r.state.filledAssets=[];
 if(reserve)fs.writeFileSync(path.join(folder,'past-attempt-1-call.json'),JSON.stringify({provider:'volcengine',reservedFen:reserve,status:'completed'}));
 const before=fs.readFileSync(path.join(folder,'assets/first.png')),calls=[],cropCalls={};let cropRemaining=cropFailures;
 const original=crop.cropWithRecovery;t.after(()=>{crop.cropWithRecovery=original;});
 crop.cropWithRecovery=async(_bytes,_plan,batch)=>{cropCalls[batch.id]=(cropCalls[batch.id]||0)+1;if(batch.id==='part-2'&&cropRemaining-->0)throw Error('画面比例与模块不符，无法可靠裁剪。');return {crops:batch.rows.flat().map(assetId=>({assetId}))};};
 const fetcher=async()=>{const id=r.state.generationActiveBatchId;calls.push(id);if(policy&&id==='part-2')return new Response(JSON.stringify({error:{code:'OutputImageSensitiveContentDetected.PolicyViolation'}}),{status:400});if(invalid)return new Response(JSON.stringify({error:{code:'InvalidParameter'}}),{status:400});if(busy)return new Response(JSON.stringify({error:{code:'ServiceUnavailable'}}),{status:503});return new Response(JSON.stringify({data:[{b64_json:before.toString('base64')}]}));};
 const run=options=>withCredentials({ARK_API_KEY:'offline-resilience-key'},()=>workflow.generateRemaining(r,r.save,{fetcher,retryDelayMs:0,...options}));
 return {r,calls,cropCalls,before,run,allowCrop:()=>{cropRemaining=0;}};
}
test('one rejected independent batch does not block later images and is never silently regenerated',async t=>{
 const f=await fixture(t,{policy:true});await f.run();assert.deepEqual(f.calls,['part-1','part-2','part-3']);assert.deepEqual(f.r.state.filledAssets,['first','third']);assert.equal(f.r.state.generationIssues.length,1);assert.equal(f.r.state.generationIssues[0].batchId,'part-2');assert.equal(f.r.state.workflow.stage,'generation-failed');assert.deepEqual(fs.readFileSync(path.join(f.r.folder,'assets/first.png')),f.before);
 await assert.rejects(f.run(),/版权限制/);assert.equal(f.calls.length,3);
});
test('a recoverable layout failure regenerates only that batch once and completes without a final error',async t=>{
 const f=await fixture(t,{cropFailures:1});await f.run();assert.deepEqual(f.calls,['part-1','part-2','part-2','part-3']);assert.equal(f.r.state.automaticImageRetries['part-2'],1);assert.equal(f.r.state.workflow.stage,'complete');assert.equal(f.r.state.generationError,undefined);assert.equal(f.r.state.filledAssets.length,3);assert(fs.existsSync(path.join(f.r.folder,'part-2-attempt-1-source.png')));
});
test('exhausted layout repair remains recoverable while unrelated batches finish',async t=>{
 const f=await fixture(t,{cropFailures:3});await f.run();assert.deepEqual(f.calls,['part-1','part-2','part-2','part-3']);assert.deepEqual(f.r.state.filledAssets,['first','third']);assert.equal(f.r.state.generationFailure.kind,'crop');f.allowCrop();await workflow.recoverSavedBatch(f.r,f.r.save,{fetcher:()=>{throw Error('no generation during saved recovery');}});assert.equal(f.r.state.filledAssets.length,3);assert.equal(f.r.state.generationError,undefined);assert.equal(f.calls.length,4);
});
test('layout recovery can exceed the old cap but remains bounded to one automatic regeneration',async t=>{
 const f=await fixture(t,{cropFailures:3,reserve:490});await f.run();assert.deepEqual(f.calls,['part-1','part-2','part-2','part-3']);assert.deepEqual(f.r.state.filledAssets,['first','third']);assert.equal(f.r.state.generationFailure.kind,'crop');assert(f.r.state.imageBudget.reservedFen>500);assert.equal(f.r.state.automaticImageRetries['part-2'],1);
});
test('a saved layout failure can be regenerated independently beside a blocked copyright batch',async t=>{
 const f=await fixture(t,{policy:true}),failures=require('./image-failure.cjs');f.r.state.filledAssets=['first'];f.r.state.generationAttempts={'part-2':1,'part-3':1};
 f.r.state.generationIssues=[{batchId:'part-2',kind:'generation',message:'old error'},{batchId:'part-3',kind:'crop',message:'比例不合适'}];f.r.state.generationFailure={batchId:'part-2',kind:'generation'};f.r.state.generationError='old error';
 fs.writeFileSync(path.join(f.r.folder,'part-2-attempt-1-call.json'),JSON.stringify({provider:'volcengine',status:'failed',httpStatus:400,code:'OutputImageSensitiveContentDetected.PolicyViolation',message:'The output may be related to copyright restrictions. Request id: test-request-2',reservedFen:60}));
 fs.writeFileSync(path.join(f.r.folder,'part-3-attempt-1-source.png'),f.before);
 assert.doesNotThrow(()=>failures.assertContinuation(f.r.folder,f.r.state));await assert.rejects(f.run({batchId:'part-2',regenerate:true}),/版权限制/);await assert.rejects(f.run({batchId:'missing'}),/不存在/);
 assert.equal(failures.issueDetails(f.r.folder,f.r.state)[0].requestId,'test-request-2');assert.deepEqual(failures.recoverableBatches(f.r.folder,f.r.state),[{batchId:'part-3',kind:'crop',imageCount:1}]);
 await f.run({batchId:'part-3',regenerate:true});assert.deepEqual(f.calls,['part-3']);assert.equal(f.r.state.generationAttempts['part-2'],1);assert.equal(f.r.state.generationAttempts['part-3'],2);assert.deepEqual(f.r.state.filledAssets,['first','third']);assert.equal(f.r.state.generationIssues.length,1);assert.equal(f.r.state.generationFailure.batchId,'part-2');assert.deepEqual(fs.readFileSync(path.join(f.r.folder,'assets/first.png')),f.before);
});
test('a global provider outage retries once then pauses instead of burning all remaining requests',async t=>{
 const f=await fixture(t,{busy:true});await f.run();assert.deepEqual(f.calls,['part-1','part-1']);assert.equal(f.r.state.generationFailure.batchId,'part-1');assert.equal(f.r.state.filledAssets.length,0);assert.equal(f.r.state.automaticImageRetries['part-1'],1);assert.equal(require('./image-failure.cjs').remainingIndependent(f.r.folder,f.r.state).length,0);assert.match(f.r.state.generationError,/已自动重试一次/);
});
test('a rejected request configuration is not repeated across independent batches',async t=>{
 const f=await fixture(t,{invalid:true});await f.run();assert.deepEqual(f.calls,['part-1']);assert.equal(require('./image-failure.cjs').remainingIndependent(f.r.folder,f.r.state).length,0);await assert.rejects(f.run(),/未接受/);assert.deepEqual(f.calls,['part-1']);
});
test('an old interrupted run can continue independent work without resending the rejected batch',async t=>{
 const f=await fixture(t,{policy:true});f.r.state.filledAssets=['first'];f.r.state.generationAttempts={'part-2':1};f.r.state.generationFailure={batchId:'part-2',kind:'generation'};f.r.state.generationError='old rejection';fs.writeFileSync(path.join(f.r.folder,'part-2-attempt-1-call.json'),JSON.stringify({provider:'volcengine',status:'failed',httpStatus:400,code:'OutputImageSensitiveContentDetected.PolicyViolation',reservedFen:60}));
 await f.run({continueOthers:true});assert.deepEqual(f.calls,['part-3']);assert.deepEqual(f.r.state.filledAssets,['first','third']);assert.equal(f.r.state.generationAttempts['part-2'],1);
});
test('saved images never conceal an assembly failure; assembly can resume without any new image request',async t=>{
 const f=await fixture(t),original=crop.cropWithRecovery;let inject=true;
 crop.cropWithRecovery=async(...args)=>{const report=await original(...args);if(inject){inject=false;f.r.state.plan.shop.name='';}return report;};
 await f.run();assert.deepEqual(f.calls,['part-1']);assert.deepEqual(f.r.state.filledAssets,['first']);assert.equal(f.r.state.generationFailure.kind,'assembly');assert.equal(f.r.state.workflow.stage,'generation-failed');assert.match(f.r.state.generationError,/方案格式/);
 f.r.state.plan.shop.name='测试店铺';await f.run();assert.deepEqual(f.calls,['part-1','part-2','part-3']);assert.equal(f.r.state.workflow.stage,'complete');assert.equal(f.r.state.generationError,undefined);
});
