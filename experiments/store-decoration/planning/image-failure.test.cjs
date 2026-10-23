require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {classify,recoveryInfo,assertContinuation}=require('./image-failure.cjs'),{makeFixture}=require('./local-edit-fixture.cjs'),{withCredentials}=require('./credential-context.cjs');
function folder(t){const root=path.resolve(__dirname,'output'),dir=fs.mkdtempSync(path.join(root,'failure-check-'));t.after(()=>{assert(dir.startsWith(root+path.sep));fs.rmSync(dir,{recursive:true,force:true});});return dir;}
const credentials={ARK_API_KEY:'offline-failure-test-key',DASHSCOPE_API_KEY:'offline-failure-test-key'};
async function failed(t,record){
 const r=await makeFixture(folder(t));r.state.plan.imageMode='category-inspired';r.state.filledAssets=['first','second'];
 r.state.batches=[{id:'keep',rows:[['first'],['second']],prompt:'local fixture'},{id:'retry',rows:[['third']],prompt:'local fixture'}];
 r.state.generationAttempts={keep:1,retry:1};r.state.generationError='saved failure';r.state.generationFailure={kind:'generation',batchId:'retry'};
 fs.writeFileSync(path.join(r.folder,'retry-attempt-1-call.json'),JSON.stringify({provider:'volcengine',reservedFen:60,...record}));r.save(r.folder,r.state);return r;
}
test('provider failures choose appropriate recovery without guessing the rejected content',()=>{
 for(const [record,category,retry]of [
  [{httpStatus:400,code:'OutputImageSensitiveContentDetected.PolicyViolation'},'policy','blocked'],
  [{httpStatus:200,code:'InputImageSensitiveContentDetected'},'policy','blocked'],
  [{httpStatus:403,code:'AccountOverdueError'},'balance','after-fix'],
  [{httpStatus:401},'credentials','after-fix'],[{httpStatus:429},'rate-limit','later'],[{httpStatus:503},'unavailable','later'],
  [{httpStatus:400,code:'InvalidParameter'},'invalid-request','blocked'],[{status:'transport-unknown'},'uncertain','confirm'],[{status:'transport-unknown',httpStatus:503},'uncertain','confirm'],[{status:'started'},'uncertain','confirm'],[{status:'invalid-response',httpStatus:200},'uncertain','confirm']
 ])assert.deepEqual([classify(record).category,classify(record).retry],[category,retry]);
});
test('persisted content rejection blocks repeat and regenerate; completed images and attempts remain intact',async t=>{
 const r=await failed(t,{status:'failed',httpStatus:400,code:'OutputImageSensitiveContentDetected.PolicyViolation'}),before=fs.readFileSync(path.join(r.folder,'assets/first.png'));let calls=0;
 assert.equal(recoveryInfo(r.folder,r.state).category,'policy');
 for(const regenerate of [false,true])await assert.rejects(require('./product-workflow.cjs').generateRemaining(r,r.save,{regenerate,acknowledgeUncertain:true,fetcher:()=>{calls++;throw Error('must not call');}}),/版权限制/);
 assert.equal(calls,0);assert.equal(r.state.generationAttempts.retry,1);assert.deepEqual(fs.readFileSync(path.join(r.folder,'assets/first.png')),before);
});
test('uncertain requests need explicit acknowledgement; saved results take priority and require no new image request',async t=>{
 const r=await failed(t,{status:'transport-unknown'});
 assert.throws(()=>assertContinuation(r.folder,r.state),/明确确认可能再次计费/);
 assert.doesNotThrow(()=>assertContinuation(r.folder,r.state,{acknowledgeUncertain:true}));
 fs.writeFileSync(path.join(r.folder,'retry-attempt-1-image.json'),JSON.stringify({url:'https://saved.byteimg.com/image.png',provider:'volcengine'}));
 assert.equal(recoveryInfo(r.folder,r.state),null);assert.doesNotThrow(()=>assertContinuation(r.folder,r.state));
});
test('one acknowledged request does not retry a rejected response and preserves prior images',async t=>{
 const r=await failed(t,{status:'transport-unknown'}),before=fs.readFileSync(path.join(r.folder,'assets/first.png'));let calls=0;
 await withCredentials(credentials,()=>require('./product-workflow.cjs').generateRemaining(r,r.save,{acknowledgeUncertain:true,fetcher:async()=>{calls++;return new Response(JSON.stringify({data:[{error:{code:'OutputImageSensitiveContentDetected.PolicyViolation'}}]}));}}));
 assert.equal(calls,1);assert.equal(r.state.generationAttempts.retry,2);assert.equal(recoveryInfo(r.folder,r.state).category,'policy');assert.deepEqual(fs.readFileSync(path.join(r.folder,'assets/first.png')),before);
});
test('local content rejection keeps the original pixels and does not offer blind continuation',async t=>{
 const r=await makeFixture(folder(t)),edits=require('./local-edits.cjs'),before=fs.readFileSync(path.join(r.folder,'assets/first.png'));
 const e=edits.startEdit(r,{requestId:randomUUID(),moduleId:'hero',assetIds:['first'],instruction:'更换背景'},r.save).edit;
 await edits.planEdit(r,e,r.save,{ask:async()=>({value:{message:'只修改背景',images:[{assetId:'first',prompt:'修改背景'}]}})});let calls=0;
 await withCredentials(credentials,()=>edits.applyEdit(r,e,r.save,{fetcher:async()=>{calls++;return new Response(JSON.stringify({error:{code:'OutputImageSensitiveContentDetected.PolicyViolation'}}),{status:400});}}));
 assert.equal(calls,1);assert.equal(e.status,'failed');assert.equal(e.canContinue,false);assert.match(e.error,/内容审核.*原图保持不变/);assert.deepEqual(fs.readFileSync(path.join(r.folder,'assets/first.png')),before);
});
