require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os'),sharp=require('sharp'),{randomUUID}=require('crypto');
const edits=require('./local-edits.cjs'),{makeFixture}=require('./local-edit-fixture.cjs'),{readBudget}=require('./image-budget.cjs');
async function fixture(t){const folder=fs.mkdtempSync(path.join(os.tmpdir(),'local-edits-'));t.after(()=>{if(!path.resolve(folder).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe cleanup');fs.rmSync(folder,{recursive:true,force:true});});return makeFixture(folder);}
const start=(r,moduleId='hero',assetIds=['first'],instruction='背景调浅，保留商品')=>edits.startEdit(r,{requestId:randomUUID(),moduleId,assetIds,instruction},r.save).edit;
async function proposal(r,e,changes){await edits.planEdit(r,e,r.save,{ask:async()=>({value:changes})});assert.equal(e.status,'proposed');}
function provider(t){const key=process.env.ARK_API_KEY;process.env.ARK_API_KEY='offline-edit-test-key';t.after(()=>{if(key===undefined)delete process.env.ARK_API_KEY;else process.env.ARK_API_KEY=key;});}
test('single-image edit uses existing pixels, stays outside initial budget, updates export and restores exactly',async t=>{
 const r=await fixture(t);provider(t);const before=fs.readFileSync(path.join(r.folder,'assets/first.png')),untouched=fs.readFileSync(path.join(r.folder,'assets/second.png'));
 fs.writeFileSync(path.join(r.folder,'structure-1-attempt-1-call.json'),JSON.stringify({provider:'volcengine',reservedFen:500,status:'completed'}));
 const e=start(r);await proposal(r,e,{message:'只调浅第一张背景',images:[{assetId:'first',prompt:'调浅背景，保持商品与文字'}]});assert.equal(e.quoteFen,60);
 const pixels=await sharp({create:{width:600,height:200,channels:3,background:'#e5e8df'}}).png().toBuffer();let calls=0;
 const fetcher=async(url,opts)=>{calls++;const body=JSON.parse(opts.body);assert.match(body.image,/^data:image\/png;base64,/);assert.match(body.prompt,/单张完整画面/);assert.equal(body.watermark,false);return {ok:true,status:200,json:async()=>({data:[{b64_json:pixels.toString('base64')}]})};};
 await edits.applyEdit(r,e,r.save,{fetcher});assert.equal(e.status,'applied');assert.equal(calls,1);assert.equal(e.reservedFen,60);assert.equal(readBudget(r.folder).reservedFen,500);assert.deepEqual(fs.readFileSync(path.join(r.folder,'assets/second.png')),untouched);assert.notDeepEqual(fs.readFileSync(path.join(r.folder,'assets/first.png')),before);
 await edits.applyEdit(r,e,r.save,{fetcher});assert.equal(calls,1,'repeated apply must not charge again');
 const zip=await require('./download.cjs').materialsZip(r.folder,r.state,{includePreview:true});const files=require('fflate').unzipSync(zip);const exported=Object.keys(files).find(name=>/\/01-first\.png$/.test(name));assert.ok(exported);assert.deepEqual(Buffer.from(files[exported]),fs.readFileSync(path.join(r.folder,'assets/first.png')));
 edits.restoreEdit(r,e,r.save);assert.equal(e.status,'restored');assert.deepEqual(fs.readFileSync(path.join(r.folder,'assets/first.png')),before);assert.deepEqual(fs.readFileSync(path.join(r.folder,'assets/second.png')),untouched);assert.equal(readBudget(r.folder).reservedFen,500);
});
test('native text and shop identity edit without image calls; later edits in other modules survive restore',async t=>{
 const r=await fixture(t),e=start(r,'copy',[],'把文案改成春日新作');await proposal(r,e,{message:'改为春日新作',text:{text:'春日新作'}});
 await edits.applyEdit(r,e,r.save,{generate:()=>{throw Error('must not generate');}});assert.equal(e.status,'applied');assert.match(fs.readFileSync(path.join(r.folder,'shop.html'),'utf8'),/春日新作/);assert.equal(r.state.renderRevision,1);
 const identity=start(r,'identity',[],'店名改成四季');await proposal(r,identity,{message:'修改店名',text:{shopName:'四季'}});await edits.applyEdit(r,identity,r.save);assert.equal(r.state.plan.shop.name,'四季');
 edits.restoreEdit(r,e,r.save);assert.equal(r.state.plan.modules.find(m=>m.id==='copy').props.text,'原来的文字介绍');assert.equal(r.state.plan.shop.name,'四季');
});
test('selection boundaries, duplicate requests and stale proposals cannot overwrite another result',async t=>{
 const r=await fixture(t);assert.throws(()=>start(r,'hero',['third']),/不属于/);
 const request={requestId:randomUUID(),moduleId:'hero',assetIds:['first'],instruction:'调亮'};const {edit:e}=edits.startEdit(r,request,r.save);assert.equal(edits.startEdit(r,request,r.save).existing,true);
 await edits.planEdit(r,e,r.save,{ask:async()=>({value:{message:'错误范围',images:[{assetId:'third',prompt:'调亮'}]}})});assert.equal(e.status,'failed');assert.equal(e.changes,undefined);
 const a=start(r,'copy',[],'一'),b=start(r,'copy',[],'二');await proposal(r,a,{message:'改成一',text:{text:'一'}});await proposal(r,b,{message:'改成二',text:{text:'二'}});await edits.applyEdit(r,a,r.save);assert.throws(()=>edits.assertApplicable(r,b),/已发生变化/);
 const c=start(r,'copy',[],'三');await proposal(r,c,{message:'改成三',text:{text:'三'}});await edits.applyEdit(r,c,r.save);assert.throws(()=>edits.restoreEdit(r,a,r.save),/后续变化/);edits.restoreEdit(r,c,r.save);edits.restoreEdit(r,a,r.save);assert.equal(r.state.plan.modules.find(m=>m.id==='copy').props.text,'原来的文字介绍');
});
test('a multi-image failure leaves every original intact and never automatically retries an uncertain request',async t=>{
 const r=await fixture(t);provider(t);const before=r.state.plan.assets.map(a=>fs.readFileSync(path.join(r.folder,'assets',a.id+'.png'))),e=start(r,'hero',['first','second']);
 await proposal(r,e,{message:'修改两张背景',images:[{assetId:'first',prompt:'背景调浅'},{assetId:'second',prompt:'背景调浅'}]});let calls=0;
 const fetcher=async()=>{calls++;if(calls===2)throw Error('offline timeout');return {ok:true,status:200,json:async()=>({data:[{b64_json:before[2].toString('base64')}]})};};
 await edits.applyEdit(r,e,r.save,{fetcher});assert.equal(e.status,'failed');assert.equal(e.canContinue,false);assert.equal(calls,2);assert.equal(e.reservedFen,120);for(const [i,a]of r.state.plan.assets.entries())assert.deepEqual(fs.readFileSync(path.join(r.folder,'assets',a.id+'.png')),before[i]);assert.throws(()=>edits.assertApplicable(r,e),/不能应用/);
});
test('saved generated pixels are recoverable without another image request',async t=>{
 const r=await fixture(t);provider(t);const e=start(r);await proposal(r,e,{message:'调整背景',images:[{assetId:'first',prompt:'调整背景'}]});
 const folder=path.join(r.folder,'edits',e.id),bytes=fs.readFileSync(path.join(r.folder,'assets/third.png'));
 fs.writeFileSync(path.join(folder,'first-attempt-1-call.json'),JSON.stringify({provider:'volcengine',reservedFen:60,status:'completed'}));fs.writeFileSync(path.join(folder,'first-attempt-1-image.json'),JSON.stringify({provider:'volcengine',url:'data:image/png;base64,'+bytes.toString('base64')}));
 e.status='generating';fs.writeFileSync(path.join(folder,'edit.json'),JSON.stringify(e));edits.recoverInterrupted(r,r.save);const recovered=edits.loadEdit(r,e.id);assert.equal(recovered.canContinue,true);assert.equal(recovered.reservedFen,60);
 await edits.applyEdit(r,recovered,r.save,{fetcher:()=>{throw Error('network forbidden');}});assert.equal(recovered.status,'applied');assert.equal(recovered.reservedFen,60);
});
test('interrupted file commit rolls back partial pixels before reopening the work',async t=>{
 const r=await fixture(t),e=start(r),folder=path.join(r.folder,'edits',e.id),file='assets/first.png';const before=fs.readFileSync(path.join(r.folder,file));
 fs.mkdirSync(path.join(folder,'transaction/assets'),{recursive:true});fs.copyFileSync(path.join(r.folder,file),path.join(folder,'transaction',file));fs.copyFileSync(path.join(r.folder,'assets/third.png'),path.join(r.folder,file));
 e.status='committing';e.transaction={files:[file],status:'applied'};fs.writeFileSync(path.join(folder,'edit.json'),JSON.stringify(e));edits.recoverInterrupted(r,r.save);assert.deepEqual(fs.readFileSync(path.join(r.folder,file)),before);assert.equal(r.state.activeLocalEdit,null);
});
test('a failed state write rolls back files, and a failed restore remains retryable without model calls',async t=>{
 const r=await fixture(t),e=start(r,'copy',[],'改文字');await proposal(r,e,{message:'调整文字',text:{text:'新文字'}});const before=fs.readFileSync(path.join(r.folder,'shop.html'));let failOnce=true;
 const failing=(folder,state)=>{if(failOnce&&state.localEdits.at(-1).status==='applied'){failOnce=false;throw Error('mock disk failure');}r.save(folder,state);};
 await edits.applyEdit(r,e,failing);assert.equal(e.status,'failed');assert.deepEqual(fs.readFileSync(path.join(r.folder,'shop.html')),before);assert.equal(r.state.activeLocalEdit,null);
 await edits.applyEdit(r,e,r.save);assert.equal(e.status,'applied');let failRestore=true;const restoreSave=(folder,state)=>{if(failRestore&&state.localEdits.at(-1).status==='restored'){failRestore=false;throw Error('mock restore write');}r.save(folder,state);};
 assert.throws(()=>edits.restoreEdit(r,e,restoreSave),/mock restore/);assert.equal(e.status,'applied');assert.equal(r.state.activeLocalEdit,null);assert.equal(r.state.plan.modules.find(m=>m.id==='copy').props.text,'新文字');edits.restoreEdit(r,e,r.save);assert.equal(e.status,'restored');
});
test('completed interpretation survives restart between its record and public state writes',async t=>{
 const r=await fixture(t),e=start(r);const folder=path.join(r.folder,'edits',e.id);e.status='clarify';e.message='请补充要调整的颜色';fs.writeFileSync(path.join(folder,'edit.json'),JSON.stringify(e));assert.equal(r.state.activeLocalEdit,e.id);edits.recoverInterrupted(r,r.save);assert.equal(r.state.activeLocalEdit,null);assert.equal(r.state.localEdits[0].status,'clarify');
});
test('faithful image edit includes original product alongside the existing artwork',async t=>{
 const r=await fixture(t);provider(t);const asset=r.state.plan.assets[0];r.state.plan.studio={options:{preserveProducts:true}};asset.productReferences=[{evidenceId:'product-1',imageIndex:1,description:'真实商品结构'}];
 await sharp(path.join(r.folder,'assets/third.png')).jpeg().toFile(path.join(r.folder,'input-1.jpg'));const folder=path.join(r.folder,'edit-provider-test');fs.mkdirSync(folder);let inputs;
 await require('./local-edit-image.cjs').editImage(r,folder,{assetId:asset.id,prompt:'保留商品外观，只更换背景',copy:{heading:'春日新作',body:'新季配色'}},{fetcher:async(url,options)=>{const request=JSON.parse(options.body);inputs=request.image;assert.match(request.prompt,/原商品身份/);assert.match(request.prompt,/春日新作/);assert.match(request.prompt,/新季配色/);assert.equal(inputs.length,2);return {ok:true,status:200,json:async()=>({data:[{b64_json:fs.readFileSync(path.join(r.folder,'assets/first.png')).toString('base64')}]})};}});
 assert.match(inputs[0],/^data:image\/png/);assert.match(inputs[1],/^data:image\/jpeg/);assert.equal(require('./local-edit-image.cjs').quoteImage(r.state.plan,asset).reservedFen,62);
});
test('a conversational refinement supersedes only the pending proposal for the same selection',async t=>{
 const r=await fixture(t),first=start(r);await proposal(r,first,{message:'第一版调整建议',images:[{assetId:'first',prompt:'背景调浅'}]});
 const other=start(r,'hero',['second']);await proposal(r,other,{message:'另一张图的调整建议',images:[{assetId:'second',prompt:'背景调暖'}]});
 const next=start(r);assert.equal(edits.loadEdit(r,first.id).status,'superseded');assert.equal(edits.loadEdit(r,other.id).status,'proposed');assert.equal(next.status,'planning');
});
