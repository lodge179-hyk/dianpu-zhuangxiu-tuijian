require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os');
const {parseJson}=require('./qwen-provider.cjs');
const {allocateRequest,readBudget,costFen}=require('./image-budget.cjs');
const {createVisualProfile}=require('./visual-profile.cjs');
const {compileCreative}=require('./campaign-workflow.cjs');
const {buildBatches}=require('./plan.cjs');
function temporary(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-v3-'));
 t.after(()=>{if(!root.startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe cleanup');fs.rmSync(root,{recursive:true,force:true});});
 return root;
}
test('JSON recovers interior syntax without inventing data or completing truncated output',()=>{
 assert.deepEqual(parseJson('{"modules":[{"visuals":[{"picture":"原文","nested":{"x":1}}]}]}'),{modules:[{visuals:[{picture:'原文',nested:{x:1}}]}]});
 assert.deepEqual(parseJson('{"modules":[{"visuals":[{"picture":"原文","nested":{"x":1}]}],"ok":true}'),{modules:[{visuals:[{picture:'原文',nested:{x:1}}]}],ok:true});
 assert.deepEqual(parseJson('{"x":1, "y":["literal ] } , :","文字"],}'),{x:1,y:['literal ] } , :','文字']});
 for(const s of ['{"x":','{"x":1','{"x":{"y":1}','{"x":"未结束','{"x":undefined}','{"x":NaN}','{x:1}'])
   assert.throws(()=>parseJson(s),/JSON/);
});
test('store cost estimates include inputs and uncertain history without a five-yuan hard stop',t=>{
 const folder=temporary(t),plan={assets:[{id:'a',aspect:'4:3'}]},batch={id:'structure-1',rows:[['a']]};
 assert.equal(costFen('1536x1536',10),48);assert.equal(costFen('2048x2048',10),78);
 for(let i=1;i<=10;i++){
   const a=allocateRequest(folder,plan,batch,10,11-i);
   assert.equal(a.reservedFen,78);
   fs.writeFileSync(path.join(folder,`structure-${i}-attempt-1-call.json`),JSON.stringify({...a,status:i===2?'transport-unknown':'completed'}));
 }
 assert.equal(readBudget(folder).reservedFen,780);assert.equal(readBudget(folder).uncertainFen,78);assert.equal(readBudget(folder).limitFen,null);
 assert.equal(allocateRequest(folder,plan,batch,0,1).reservedFen,60);
 const old=temporary(t);
 fs.writeFileSync(path.join(old,'structure-1-attempt-1-call.json'),'{"status":"completed"}');
 fs.writeFileSync(path.join(old,'structure-1-attempt-1-settings.json'),'{"size":"2048x2048","inputImageCount":3}');
 assert.equal(readBudget(old).reservedFen,64);
 assert.equal(allocateRequest(old,plan,batch,0).reservedFen,60);
});
test('review rejections are excluded from cost estimates but interrupted calls stay uncertain',t=>{
 const folder=temporary(t),records=[
  {status:'failed',httpStatus:400,code:'OutputImageSensitiveContentDetected.PolicyViolation'},
  {status:'completed'},
  {status:'transport-unknown',httpStatus:400,code:'OutputImageSensitiveContentDetected.PolicyViolation'}
 ];
 records.forEach((r,i)=>fs.writeFileSync(path.join(folder,`structure-${i+1}-attempt-1-call.json`),JSON.stringify({provider:'volcengine',reservedFen:60,...r})));
 const budget=readBudget(folder);assert.equal(budget.reservedFen,120);assert.equal(budget.estimatedFen,60);assert.equal(budget.uncertainFen,60);assert.equal(budget.calls[0].billing,'review-rejected');assert.equal(budget.calls[0].requestEstimateFen,60);
});
const recognition={sufficient:true,categories:['手袋'],products:[{category:'手袋',description:'弧形手袋，短提手',imageIndex:1}],observations:[],uncertainties:[],missing:[]};
function page(types){
 let n=0,caption=0;
 const reference={id:'original',borrow:'依据本店商品原创构图',avoid:'不引入未知品牌和功能'};
 const visual=()=>({evidenceIds:['product-1'],subject:'弧形手袋的轮廓与配色',caption:'轮廓视角'+(++caption),imageForm:'双色版画与实物轮廓',copy:{heading:'',body:'',placement:'none'},
   visualPlan:{picture:'从低机位仰看完整弧形包身，浅色轮廓与深色点线形成主次。',designIds:['design-1'],camera:'low-angle',treatment:'graphic',visualReference:reference}});
 return {concept:'曲线之间',reason:'按造型关系探索商品',anchors:['弧线呼应'],style:{palette:['#F4F1E8','#303B35'],background:'随每张图的用途变化背景',lighting:'衬托真实轮廓',photography:'清晰的表面层次'},
 content:{narrative:'从造型关系深入轮廓、携带与细节',reason:'根据商品选择路径安排',reference,pageDesign:{version:1,background:'#F4F1E8',foreground:'#26352E',alternateBackground:'#293C30',alternateForeground:'#FFFFFF',accent:'#B39261',typography:'sans'},
 collection:[{id:'design-1',category:'手袋',appearance:'圆弧包体与短提手'}],
 modules:types.map(([type,count])=>({type,chapter:'内容'+(++n),message:'展示有区别的造型关系',visuals:Array.from({length:count},visual),...(type.startsWith('text.')?{text:'探索不同搭配'}:{})}))}};
}
test('empty module chapter labels use existing family names without changing creative content or weakening validation',t=>{
 const profile=createVisualProfile('bags',{modules:['signboard']}),value=page([['signboard.minimal',0],['text.single',0],['showcase.two',2],...Array(10).fill(['poster.single',1])]);
 value.content.modules[0].chapter='保留原来的名称';
 for(const [i,m]of value.content.modules.entries())if(i)m.chapter=[undefined,null,'',' \n\t '][i%4];
 const before=structuredClone(value),{normalizeStudioContent}=require('./storefront-contract.cjs');
 const normalized=normalizeStudioContent(value.content,profile),expected=structuredClone(value);
 for(const m of expected.content.modules)if(m.chapter==null||!m.chapter.trim())m.chapter=require('./studio-config.cjs').families.find(f=>f.id===m.type.split('.')[0]).name;
 assert.deepEqual(normalized,expected.content);assert.deepEqual(value,before,'normalization must not mutate the saved model response');
 assert.deepEqual(compileCreative(value,recognition,profile),compileCreative(expected,recognition,profile));
 assert.ok(compileCreative(value,recognition,profile,{draft:true}).skeleton,'usable draft must progress to normal review');
 const dir=temporary(t);fs.writeFileSync(path.join(dir,'content-call.json'),JSON.stringify({status:'completed',finishReason:'stop'}));fs.writeFileSync(path.join(dir,'content-response.txt'),JSON.stringify(value));
 assert.ok(require('./stage-cache.cjs').cachedStage(dir,'content',v=>compileCreative(v,recognition,profile,{draft:true})),'continuation must reuse the saved response without a replacement model call');
 for(const chapter of [7,{},'长'.repeat(41)]){const invalid=structuredClone(value);invalid.content.modules[1].chapter=chapter;assert.throws(()=>compileCreative(invalid,recognition,profile),/chapter/);}
 const missingCopy=structuredClone(value);delete missingCopy.content.modules[1].text;assert.throws(()=>compileCreative(missingCopy,recognition,profile),/text/);
});
test('all three non-fullscreen signboards preserve their choice, image geometry and renderable identity',()=>{
 const profile=createVisualProfile('bags',{modules:['signboard']});
 const {compose}=require('./compose.cjs'),fs=require('fs'),path=require('path'),os=require('os');
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'studio-signboards-'));
 try{
  for(const [type,count,aspect]of [['signboard.default',1,'483:258'],['signboard.classic',1,'483:224'],['signboard.minimal',0,null]]){
   const value=page([[type,count],...Array(12).fill(['poster.single',1])]);
   if(count){const v=value.content.modules[0].visuals[0];v.evidenceIds=[];v.visualPlan.designIds=[];v.visualPlan.treatment='texture';v.visualPlan.picture='上部形成弧线光影，下方保持安静，不绘制平台名称或控件。';}
   const {skeleton}=compileCreative(value,recognition,profile),plan={...skeleton.plan,campaign:{reference:value.content.reference,collection:value.content.collection}};
   plan.assets.forEach(a=>{const task=skeleton.tasks.find(t=>t.id===a.id);a.prompt=task.visualPlan.picture;a.designIds=task.visualPlan.designIds;});
   assert.equal(plan.modules[0].type,type);assert.equal(plan.modules[0].props.assetIds.length,count);
   const identity=plan.assets.find(a=>a.id==='identity-bg');if(count){assert.equal(identity.aspect,aspect);assert.equal(identity.direction.role,'atmosphere');}else assert.equal(identity,undefined);
   const batches=buildBatches(plan,[],profile);assert.equal(batches.flatMap(b=>b.rows.flat()).filter(id=>id==='identity-bg').length,count);
   const compiled=compose(folder,plan);assert.equal(compiled.plan.modules[0].type,type);
   assert.match(fs.readFileSync(path.join(folder,'shop.html'),'utf8'),new RegExp('data-kind="'+type+'"'));
  }
  const forbidden=page([['signboard.fullscreen',1],...Array(12).fill(['poster.single',1])]);assert.throws(()=>compileCreative(forbidden,recognition,profile));
 }finally{if(!path.resolve(folder).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe cleanup');fs.rmSync(folder,{recursive:true,force:true});}
});

test('v3 accepts distinct page rhythms, multi-frame carousel, original art and non-enumerated image forms',()=>{
 const profile=createVisualProfile('bags',{modules:['signboard','carousel']});
 assert.equal(profile.studio.version,3);assert.ok(profile.designResearch.methods.length>=3);
 const variants=[
  [['signboard.minimal',0],['navigation.four',4],['carousel.large',3],...Array(8).fill(['poster.single',1]),...Array(2).fill(['showcase.two',2])],
  [['signboard.minimal',0],...Array(4).fill(['showcase.two',2]),['poster.combo2',3],['carousel.small',2],...Array(7).fill(['poster.single',1]),['text.link',0]],
 ];
 const plans=variants.map(types=>{
  const value=page(types),{skeleton}=compileCreative(value,recognition,profile);
  assert.ok(require('./studio-layout.cjs').measureStudioModules(skeleton.plan.modules).height>=4800);
  const plan={...skeleton.plan,campaign:{reference:value.content.reference,collection:value.content.collection}};
  plan.assets.forEach(a=>{a.prompt='独立原创构图';a.designIds=['design-1'];});
  const batches=buildBatches(plan,[],profile);
  assert.ok(batches.every(b=>b.visualReferences.length===0&&b.referenceBatchId===null));
  assert.ok(batches.every(b=>b.prompt.includes('双色版画与实物轮廓')));
  assert.equal(skeleton.plan.assets[0].direction.camera,'low-angle');
  return skeleton.plan;
 });
 assert.notDeepEqual(plans[0].modules.map(m=>m.type),plans[1].modules.map(m=>m.type));
 assert.equal(plans[1].modules.find(m=>m.props.assetIds.includes('overview')).type,'showcase.two');
 const focused=page(variants[1]);focused.content.modules[7].emphasis='primary';
 const explicit=compileCreative(focused,recognition,profile).skeleton.plan;
 assert.ok(explicit.modules[7].props.assetIds.includes('overview'));
 const v=page(variants[0]),graphic=v.content.modules[3].visuals[0];
 graphic.evidenceIds=[];graphic.visualPlan.designIds=[];
 assert.doesNotThrow(()=>compileCreative(v,recognition,profile));
 graphic.evidenceIds=['product-999'];assert.throws(()=>compileCreative(v,recognition,profile),/未知经营资料/);
});
function finalStudioPlan(value,profile){
 const {skeleton,creative}=compileCreative(value,recognition,profile);
 const {applyDesign}=require('./model-contracts.cjs'),{validatePlan}=require('./plan.cjs');
 const plan=applyDesign(skeleton.plan,{artDirection:{concept:creative.concept,narrative:creative.content.narrative,anchors:creative.anchors},assets:skeleton.tasks.map(t=>({id:t.id,prompt:t.visualPlan.picture,camera:t.visualPlan.camera,treatment:t.visualPlan.treatment,visualReference:t.visualPlan.visualReference}))},{visualProfile:profile});
 return validatePlan({...plan,campaign:{reference:creative.content.reference,collection:creative.content.collection},assets:plan.assets.map(a=>({...a,designIds:skeleton.tasks.find(t=>t.id===a.id).visualPlan.designIds}))}).plan;
}
for(const preserve of [false,true])test(`product-free art survives final validation and generation preparation for every v3 poster/carousel (fidelity=${preserve})`,t=>{
 const {entries}=require('./catalog.cjs'),profile=createVisualProfile('bags',{modules:['signboard'],preserveProducts:preserve});
 const types=Object.keys(entries).filter(type=>/^(poster|carousel)\./.test(type));
 for(const type of types)for(const treatment of ['graphic','texture']){
  const value=page([['signboard.minimal',0],[type,entries[type].min],...Array(10).fill(['poster.single',1])]);
  if(preserve)value.content.collection[0].sourceEvidenceId='product-1';
  value.content.modules[1].visuals.forEach(v=>{v.evidenceIds=[];v.visualPlan.designIds=[];v.visualPlan.treatment=treatment;v.subject='抽象弧线与色彩构成';v.visualPlan.picture='只有抽象弧线与色彩层次，没有商品，也没有在售款式或功能暗示。';});
  const plan=finalStudioPlan(value,profile),artIds=plan.modules[1].props.assetIds;
  for(const id of artIds){const a=plan.assets.find(a=>a.id===id);assert.deepEqual(a.designIds,[]);assert.equal(a.direction.role,'atmosphere');assert.equal(a.productReferences?.length||0,0);}
  assert.ok(plan.assets.filter(a=>!artIds.includes(a.id)).every(a=>a.designIds.length===1&&(!preserve||a.productReferences.length===1)));
  const batches=buildBatches(plan,[],profile);assert.equal(batches.flatMap(b=>b.rows.flat()).length,plan.assets.length);assert.ok(batches.some(b=>b.prompt.includes('无商品的图形或招牌设计')));
  if(type==='carousel.medium'&&treatment==='graphic'){
   const folder=temporary(t),compiled=require('./compose.cjs').compose(folder,plan,{visualProfile:profile});
   assert.equal(compiled.plan.assets.length,plan.assets.length);assert.match(fs.readFileSync(path.join(folder,'shop.html'),'utf8'),/data-kind="carousel.medium"/);
  }
 }
});
test('product-free exceptions retain legacy scope and never excuse missing product/fidelity references',()=>{
 const {allowsGraphicOnly}=require('./studio-visual-rules.cjs'),{validatePlan}=require('./plan.cjs');
 for(const version of [undefined,1])for(const type of ['carousel.small','carousel.medium','poster.single'])assert.equal(allowsGraphicOnly(type,'graphic',version),false);
 assert.equal(allowsGraphicOnly('carousel.small','graphic',2),true);assert.equal(allowsGraphicOnly('carousel.medium','graphic',2),false);assert.equal(allowsGraphicOnly('poster.single','texture',2),false);
 const profile=createVisualProfile('bags',{modules:['signboard'],preserveProducts:true});
 const value=page([['signboard.default',1],['navigation.four',4],['showcase.two',2],...Array(10).fill(['poster.single',1])]);value.content.collection[0].sourceEvidenceId='product-1';
 const plan=finalStudioPlan(value,profile);
 for(const type of ['signboard.default','navigation.four','showcase.two','poster.single']){
  const copy=structuredClone(plan),asset=copy.assets.find(a=>a.id===copy.modules.find(m=>m.type===type).props.assetIds[0]);asset.productReferences=[];asset.direction.role='atmosphere';
  assert.throws(()=>validatePlan(copy),/保真方案缺少/,'an atmosphere label cannot remove a real product reference');
 }
 for(const type of ['navigation.four','showcase.two']){
  const bad=structuredClone(value),visual=bad.content.modules.find(m=>m.type===type).visuals[0];visual.evidenceIds=[];visual.visualPlan.designIds=[];
  assert.throws(()=>finalStudioPlan(bad,profile),/商品引用|实际出现|实际商品/);
 }
 const art=structuredClone(value),v=art.content.modules[3].visuals[0];v.evidenceIds=[];v.visualPlan.designIds=[];v.visualPlan.treatment='still-life';
 assert.throws(()=>finalStudioPlan(art,profile),/商品引用|实际出现|实际商品/);
 v.visualPlan.treatment='graphic';const good=finalStudioPlan(art,profile),id=good.modules[3].props.assetIds[0];
 const invalid=structuredClone(good);invalid.assets.find(a=>a.id===id).productReferences=[...plan.assets[0].productReferences];
 assert.throws(()=>validatePlan(invalid),/缺少款式引用/,'empty designs cannot coexist with product attachments');
 const legacy=structuredClone(good);legacy.studio.version=2;assert.throws(()=>validatePlan(legacy),/缺少款式引用|保真方案缺少/);
});
test('saved sibling reference remains the chosen reference instead of inheriting the page reference',()=>{
 const profile=createVisualProfile('bags',{modules:['signboard']});
 const value=page([['signboard.minimal',0],...Array(12).fill(['poster.single',1])]);
 const visual=value.content.modules[1].visuals[0];
 visual.visualReference={id:profile.visualSkill.referenceIds[0],borrow:'借构图',avoid:'不复制商品'};
 delete visual.visualPlan.visualReference;
 const {skeleton}=compileCreative(value,recognition,profile);
 assert.equal(skeleton.plan.assets[0].visualReference.id,visual.visualReference.id);
  value.content.collection[0].category='未经营的商品';
  const draft=compileCreative(value,recognition,profile,{draft:true});
  assert.equal(draft.skeleton,undefined);
  assert.equal(draft.reviewContext.requiredChanges.code,'STOREFRONT_SEMANTIC');
  assert.throws(()=>compileCreative(value,recognition,profile),/品类/);
});
function outlineFor(value){
 const outline=structuredClone(value);
 outline.content.collection=outline.content.collection.map(({id,category,appearance})=>({id,classic:category,description:appearance}));
 const modules=outline.content.modules.map(m=>({type:m.type,title:m.chapter,description:m.message,text:{},display:[]}));
 for(let i=modules.length-2;i>=1;i--)modules[i].display.push(modules[i+1]);
 // The reported response also contained a stray string in a nested container.
 modules[modules.length-2].display.push('revisionSummary**: ');
 outline.content.modules=modules.slice(0,2);
 return outline;
}
test('incomplete collection fields and nested outlines remain review-only data',()=>{
 const profile=createVisualProfile('bags',{modules:['signboard']});
 const complete=page([['signboard.minimal',0],...Array(12).fill(['poster.single',1])]);
 const missing=structuredClone(complete);
 delete missing.content.collection[0].category;delete missing.content.collection[0].appearance;
 const partial=compileCreative(missing,recognition,profile,{draft:true});
 assert.equal(partial.skeleton,undefined);
 assert.deepEqual(partial.reviewContext.requiredChanges.schemaIssues.map(i=>i.path),['content.collection.0.category','content.collection.0.appearance']);
 assert.throws(()=>compileCreative(missing,recognition,profile),/collection/);
 const outline=outlineFor(complete),before=structuredClone(outline);
 const draft=compileCreative(outline,recognition,profile,{draft:true});
 assert.equal(draft.skeleton,undefined);
 assert.deepEqual(draft.creative.content,outline.content);
 assert.deepEqual(outline,before);
 const changes=draft.reviewContext.requiredChanges;
 assert.ok(changes.structureIssues.some(i=>i.reason.includes('包含嵌套模块')));
 assert.ok(changes.structureIssues.some(i=>i.reason.includes('不是模块对象')));
 assert.ok(changes.structureIssues.filter(i=>i.path.endsWith('.visuals')).length>=13);
 assert.throws(()=>compileCreative(outline,recognition,profile),/模块层级和逐图设计/);
 // A useful outline is not a reason to accept an empty response or field schema.
 for(const change of [
   v=>v.content.modules=[],
   v=>v.content.collection=[],
   v=>v.content.modules=[{type:'poster.single'}],
   v=>v.content.modules=[{type:'poster.single',title:'',description:''}],
   v=>v.content.narrative='',
   v=>v.content={type:'object',properties:{}},
 ]){
   const invalid=structuredClone(outline);change(invalid);
   assert.throws(()=>compileCreative(invalid,recognition,profile,{draft:true}));
 }
 const legacy=structuredClone(profile);legacy.studio.version=1;
 assert.throws(()=>compileCreative(outline,recognition,legacy,{draft:true}));
});
test('continuation repairs the saved outline once, retains the latest revision and reuses the valid result',async t=>{
 const {planCampaign}=require('./campaign-workflow.cjs');
 const folder=temporary(t),profile=createVisualProfile('bags',{modules:['signboard']});
 const complete=page([['signboard.minimal',0],...Array(12).fill(['poster.single',1])]);
 const outline=outlineFor(complete),revision=structuredClone(outline);
 revision.concept='保留最新修订的曲线主题';
 const scope={summary:'手袋经营',categories:[{category:'手袋',traits:'弧形包体与短提手'}],freedom:'造型变化',avoid:'不改变品类'};
 const savedRecognition={...recognition,businessScope:scope};
 const run={folder,state:{inputs:[],recognition:savedRecognition,planningRequestAttempts:2,imageGenerationCallsByThisTool:0}};
 fs.writeFileSync(path.join(folder,'content-call.json'),JSON.stringify({status:'completed',finishReason:'stop'}));
 const raw=JSON.stringify(outline);fs.writeFileSync(path.join(folder,'content-response.txt'),raw);
 const previous=process.env.DASHSCOPE_API_KEY;process.env.DASHSCOPE_API_KEY='offline-placeholder';
 t.after(()=>{if(previous===undefined)delete process.env.DASHSCOPE_API_KEY;else process.env.DASHSCOPE_API_KEY=previous;});
 let calls=0;
 const execute=fetcher=>planCampaign(run,profile,()=>{},{reuse:true,setStage:()=>{},fetcher});
 const response=value=>new Response(JSON.stringify({output:{choices:[{message:{content:[{text:JSON.stringify(value)}]},finish_reason:'stop'}]}}),{status:200});
 await assert.rejects(execute(async(url,init)=>{
   calls++;const request=JSON.parse(init.body),input=JSON.parse(request.input.messages[1].content[0].text);
   assert.equal(input.draft,undefined);
   assert.equal(request.parameters.response_format,undefined);
   assert.equal(input.creativeContext.content.modules,undefined);
   assert.equal(input.chapterNotes.length,13);
   assert.deepEqual(input.creativeContext.content.collection,outline.content.collection);
   assert.ok(input.chapterNotes.every(n=>n.display===undefined&&n.visuals===undefined));
   assert.equal(JSON.stringify(input).includes('revisionSummary**'),false);
   assert.equal(input.evidence[0].category,'手袋');
   assert.match(request.input.messages[0].content[0].text,/平级数组/);
   return response(revision);
 }),/模块层级和逐图设计/);
 assert.equal(calls,1);assert.equal(run.state.plan,undefined);
 // A subsequent truncated reply must not hide the latest readable revision.
 fs.writeFileSync(path.join(folder,'design-attempt-2-call.json'),JSON.stringify({status:'completed',finishReason:'stop'}));
 fs.writeFileSync(path.join(folder,'design-attempt-2-input.json'),fs.readFileSync(path.join(folder,'design-input.json')));
 fs.writeFileSync(path.join(folder,'design-attempt-2-response.txt'),'{"content":{"modules":[');
 run.state.planningRequestAttempts++;
 await execute(async(url,init)=>{
   calls++;const input=JSON.parse(JSON.parse(init.body).input.messages[1].content[0].text);
   assert.equal(input.creativeContext.concept,revision.concept);
   assert.equal(input.reconstruction,'outline-notes-v1');
   assert.equal(input.validationFeedback,undefined);
   const final=structuredClone(complete);final.concept=revision.concept;
   return response(final);
 });
 assert.equal(calls,2);assert.ok(run.state.plan);
 assert.equal(run.state.plan.artDirection.concept,revision.concept);
 assert.equal(run.state.planningRequestAttempts,5);
 assert.equal(run.state.imageGenerationCallsByThisTool,0);
 assert.equal(fs.readFileSync(path.join(folder,'content-response.txt'),'utf8'),raw);
 assert.equal(fs.existsSync(path.join(folder,'content-attempt-2-call.json')),false);
 await execute(async()=>{throw Error('Saved valid revision must be reused');});
 assert.equal(run.state.planningRequestAttempts,5);
 assert.equal(run.state.imageGenerationCallsByThisTool,0);
});
test('outline reconstruction preserves useful image data without changing executable plans or repair paths',()=>{
 const {outlineRevisionInput}=require('./studio-outline-revision.cjs');
 const profile=createVisualProfile('bags',{modules:['signboard']});
 const complete=page([['signboard.minimal',0],...Array(12).fill(['poster.single',1])]);
 const outline=outlineFor(complete);
 outline.content.modules[1].visuals=structuredClone(complete.content.modules[1].visuals);
 const draft=compileCreative(outline,recognition,profile,{draft:true}),before=structuredClone(draft);
 const input=outlineRevisionInput(draft,profile);
 assert.deepEqual(input.chapterNotes[1].existingImages,outline.content.modules[1].visuals);
 assert.deepEqual(draft,before);
 assert.equal(outlineRevisionInput(compileCreative(complete,recognition,profile),profile),null);
 const semantic={creative:complete,reviewContext:{requiredChanges:{structureIssues:[{reason:'组件图数不合格'}]}}};
 assert.equal(outlineRevisionInput(semantic,profile),null);
});
test('misplaced visual-plan fields retain their values and resolve only unambiguous missing evidence',()=>{
 const {normalizeStudioContent}=require('./storefront-contract.cjs');
 const {normalizeLayoutResponse}=require('./studio-layout-repair.cjs');
 const profile=createVisualProfile('bags',{modules:['signboard']});
 const complete=page([['signboard.minimal',0],...Array(12).fill(['poster.single',1])]);
 const visual=complete.content.modules[1].visuals[0],plan=structuredClone(visual.visualPlan);
 Object.assign(visual,visual.visualPlan);delete visual.visualPlan;delete visual.evidenceIds;
 const before=structuredClone(complete);
 const compiled=compileCreative(complete,recognition,profile);
 const normalized=compiled.creative.content.modules[1].visuals[0];
 assert.equal(normalized.visualPlan.picture,plan.picture);assert.equal(normalized.visualPlan.camera,plan.camera);
 assert.deepEqual(normalized.visualPlan.designIds,plan.designIds);assert.deepEqual(normalized.evidenceIds,['product-1']);
 assert.deepEqual(complete,before);
 const ambiguous=normalizeStudioContent(complete.content,profile,[{id:'product-1',category:'手袋'},{id:'product-2',category:'手袋'}]);
 assert.equal(ambiguous.modules[1].visuals[0].evidenceIds,undefined);
 const patch={insertions:[{afterModuleIndex:1,modules:[structuredClone(complete.content.modules[1])]}]};
 const repaired=normalizeLayoutResponse(patch,{componentOptions:[]});
 assert.deepEqual(repaired.insertions[0].modules[0].visuals[0].visualPlan,plan);
 assert.equal(patch.insertions[0].modules[0].visuals[0].visualPlan,undefined);
 delete visual.camera;
 assert.throws(()=>compileCreative(complete,recognition,profile),/camera/);
 visual.visualPlan=plan;visual.picture='冲突的外层描述';
 assert.equal(normalizeStudioContent(complete.content,profile,[{id:'product-1',category:'手袋'}]).modules[1].visuals[0].visualPlan.picture,plan.picture);
});
test('duplicate additions report every location and offer deletion only when real height remains sufficient',()=>{
 const {applyLayoutRepair,reviseLayoutAdditions}=require('./studio-layout-repair.cjs');
 const {measureStudioModules}=require('./studio-layout.cjs');
 const creative=page([['signboard.minimal',0],...Array(12).fill(['poster.single',1])]);
 const baseHeight=measureStudioModules(creative.content.modules).height;
 const fresh=structuredClone(creative.content.modules[1]);
 fresh.visuals[0].subject='新的使用场景';fresh.visuals[0].visualPlan.picture='从肩背角度展示弧形包体与人的尺度关系。';
 const additions={insertions:[{afterModuleIndex:1,modules:[fresh,structuredClone(creative.content.modules[2]),structuredClone(fresh)]}]};
 const context={componentOptions:[{type:'poster.single'}],remainingModules:10,remainingImages:10,minimumFinalHeight:baseHeight+100};
 let problem;try{applyLayoutRepair(creative,context,additions);}catch(error){problem=error;}
 assert.equal(problem.repairFeedback.duplicateVisuals.length,2);
 assert.equal(problem.code,'STUDIO_LAYOUT_REPAIR');
 assert.equal(problem.repairCandidate.content.modules.length,creative.content.modules.length+3);
 assert.deepEqual(problem.repairFeedback.duplicateVisuals.map(i=>i.path),['insertions.0.modules.1.visuals.0','insertions.0.modules.2.visuals.0']);
 const option=problem.repairFeedback.duplicateRemovalOption;assert.ok(option);
 assert.equal(additions.insertions[0].modules.length,3);
 const chosen=reviseLayoutAdditions(additions.insertions,{edits:option.edits});
 const repaired=applyLayoutRepair(creative,context,chosen);
 assert.equal(repaired.content.modules.length,creative.content.modules.length+1);
 assert.equal(measureStudioModules(repaired.content.modules).height,option.finalHeight);
 assert.throws(()=>applyLayoutRepair(creative,{...context,minimumFinalHeight:100000},additions),error=>{
   assert.equal(error.repairFeedback.duplicateRemovalOption,undefined);return true;
 });
});

test('duplicate screening preserves distinct image forms, camera choices and treatments',()=>{
 const {applyLayoutRepair}=require('./studio-layout-repair.cjs');
 const creative=page([['signboard.minimal',0],...Array(12).fill(['poster.single',1])]);
 const context={componentOptions:[{type:'poster.single'}],remainingModules:10,remainingImages:10,minimumFinalHeight:4800};
 for(const change of [v=>v.imageForm='line-art',v=>v.visualPlan.camera='top-down',
   v=>v.visualPlan.treatment='human-use']){
  const added=structuredClone(creative.content.modules[1]);change(added.visuals[0]);
  assert.doesNotThrow(()=>applyLayoutRepair(creative,context,{insertions:[{afterModuleIndex:1,modules:[added]}]}));
 }
 const added=structuredClone(creative.content.modules[1]);added.visuals[0].caption='仅改名字';added.visuals[0].visualPlan.difference='仅改说明';
 added.visuals[0].visualPlan.visualReference={id:'studio-banner-editorial'};
 assert.throws(()=>applyLayoutRepair(creative,context,{insertions:[{afterModuleIndex:1,modules:[added]}]}),/重复/);
});

test('invalid native slot counts are reported with duplicates without a renderer crash',()=>{
 const {applyLayoutRepair}=require('./studio-layout-repair.cjs');
 const creative=page([['signboard.minimal',0],...Array(12).fill(['poster.single',1])]);
 const context={componentOptions:[{type:'poster.single'},{type:'showcase.three'}],remainingModules:10,remainingImages:10,minimumFinalHeight:4800};
 const added=structuredClone(creative.content.modules[1]);added.visuals=Array.from({length:3},()=>structuredClone(added.visuals[0]));
 assert.throws(()=>applyLayoutRepair(creative,context,{insertions:[{afterModuleIndex:1,modules:[added]}]}),error=>{
  assert.equal(error.code,'STUDIO_LAYOUT_REPAIR');assert.equal(error.repairFeedback.duplicateVisuals.length,3);
  assert.match(error.repairFeedback.issues[0].reason,/只允许1张.*当前3张/);
  assert.equal(error.repairFeedback.duplicateRemovalOption,undefined);return true;
 });
 added.type='showcase.three';added.visuals=Array.from({length:4},(_,i)=>({...structuredClone(added.visuals[0]),subject:'新画面'+i}));
 assert.throws(()=>applyLayoutRepair(creative,context,{insertions:[{afterModuleIndex:1,modules:[added]}]}),error=>{
  assert.equal(error.repairFeedback.duplicateVisuals.length,0);assert.match(error.message,/只允许3\/6\/9张.*当前4张/);return true;
 });
});

test('repair targets locate duplicate pictures and new text beside an existing text module',()=>{
 const {layoutRevisionTargets}=require('./studio-layout-repair.cjs');
 const context={existingModules:[{index:0,type:'poster.single'},{index:1,type:'text.multiline'}]};
 const additions=[{afterModuleIndex:0,modules:[{type:'poster.single'},{type:'text.link'}]}];
 const result=layoutRevisionTargets(context,additions,{duplicateVisuals:[{path:'insertions.0.modules.0.visuals.0',duplicates:'content.modules.0.visuals.0'}],
  issues:[{path:'insertions.0.modules.0.visuals',reason:'只允许1张'}],requiredChanges:{studioIssues:['不要连续添加原生文字模块凑长度。']}});
 assert.deepEqual(result.map(({insertionIndex,moduleIndex})=>[insertionIndex,moduleIndex]),[[0,0],[0,1]]);
 assert.equal(result[0].reasons.length,2);assert.match(result[1].reasons[0],/连续/);
 assert.deepEqual(layoutRevisionTargets(context,additions,{}),[]);
});

test('v3 allows consecutive substantive text and reports actual height as advice',()=>{
 const profile=createVisualProfile('bags',{modules:['signboard']});
 const value=page([['signboard.minimal',0],...Array(12).fill(['poster.single',1]),['text.multiline',0],['text.link',0]]);
 value.content.modules.at(-2).text='按使用场景选择合适的搭配。';value.content.modules.at(-1).text='继续了解店铺的其他系列。';
 const result=compileCreative(value,recognition,profile);
 assert.equal(result.skeleton.plan.modules.at(-2).props.text,value.content.modules.at(-2).text);
 assert.equal(result.skeleton.plan.modules.at(-1).props.text,value.content.modules.at(-1).text);
 const short=structuredClone(value);short.content.modules.filter(m=>m.type==='poster.single').forEach(m=>m.type='carousel.small');
 const shortResult=compileCreative(short,recognition,profile);
 assert.equal(shortResult.skeleton.layoutAssessment.status,'short');assert.equal(shortResult.skeleton.layoutAssessment.shouldEnrich,true);
 value.content.modules.at(-1).text='';assert.throws(()=>compileCreative(value,recognition,profile),/text/);
});

test('unknown module feedback names the real alternatives and keeps partial height explicit',()=>{
 const profile=createVisualProfile('bags',{modules:['signboard','navigation']});
 const value=page([['signboard.minimal',0],['navigation.three',3],['poster.hero',1],...Array(10).fill(['poster.single',1])]);
 value.content.modules[2].visuals[0].evidenceIds=['product-99'];
 const before=JSON.stringify(value),draft=compileCreative(value,recognition,profile,{draft:true});
 const feedback=draft.reviewContext.requiredChanges.componentFeedback;
 assert.equal(feedback.unknownModules.length,2);
 assert.equal(feedback.referenceIssues.length,1);assert.match(feedback.referenceIssues[0].reason,/product-99/);
 assert.ok(feedback.summary.some(s=>s.includes('product-99')));assert.deepEqual(feedback.availableEvidence.map(e=>e.id),['product-1']);
 assert.deepEqual(feedback.unknownModules[0].alternatives,[{type:'navigation.four',imageCounts:[4]},{type:'navigation.five',imageCounts:[5]}]);
 assert.match(draft.reviewContext.requiredChanges.schemaIssues[0].reason,/navigation\.three.*navigation\.four.*navigation\.five/);
 assert.equal(feedback.layoutReview.heightComplete,false);assert.deepEqual(feedback.layoutReview.unmeasuredModules,[1,2]);
 assert.equal(feedback.layoutReview.knownHeight,require('./studio-layout.cjs').measureStudioModules(value.content.modules.filter((m,i)=>![1,2].includes(i))).height);
 assert.equal(draft.skeleton,undefined);assert.equal(JSON.stringify(value),before);
 assert.throws(()=>compileCreative(value,recognition,profile),error=>{assert.doesNotMatch(error.message,/Invalid input/);return true;});
 for(const type of ['navigation.six','showcase.six','signboard.fullscreen',null,undefined]){
  const bad=structuredClone(value);bad.content.modules[1].type=type;
  assert.throws(()=>compileCreative(bad,recognition,profile),error=>{
   const issue=error.creativeDraft?.reviewContext.requiredChanges.componentFeedback?.unknownModules[0];
   if(type!==null&&type!==undefined)assert.ok(issue);
   assert.doesNotMatch(error.message,/Invalid input/);return true;
  });
 }
});

test('saved unknown navigation is redesigned once using explicit feedback then reuses the valid cache',async t=>{
 const {planCampaign}=require('./campaign-workflow.cjs'),{createHash}=require('crypto');
 const profile=createVisualProfile('bags',{modules:['signboard','navigation']});
 const broken=page([['signboard.minimal',0],['navigation.three',3],...Array(12).fill(['poster.single',1])]);
 const fixed=structuredClone(broken);fixed.content.modules[1].type='navigation.four';
 fixed.content.modules[1].visuals.push({...structuredClone(fixed.content.modules[1].visuals[0]),caption:'日常携带'});
 const rec={...recognition,businessScope:{summary:'手袋经营',categories:[{category:'手袋',traits:'弧形手袋轮廓'}],freedom:'背景构图',avoid:'不换经营方向'}};
 const draft=compileCreative(broken,recognition,profile,{draft:true}).creative;
 const signature=createHash('sha256').update(JSON.stringify({creative:draft,businessScope:rec.businessScope,profile})).digest('hex');
 const dir=temporary(t),previous=process.env.DASHSCOPE_API_KEY;process.env.DASHSCOPE_API_KEY='offline-placeholder';
 let calls=0;
 try{
  for(const stage of ['content','design']){
   fs.writeFileSync(path.join(dir,stage+'-call.json'),JSON.stringify({status:'completed',finishReason:'stop'}));
   fs.writeFileSync(path.join(dir,stage+'-response.txt'),JSON.stringify(broken));
  }
  fs.writeFileSync(path.join(dir,'design-input.json'),JSON.stringify({draft,draftSignature:signature}));
  const run={folder:dir,state:{inputs:[],recognition:rec,planningRequestAttempts:3,imageGenerationCallsByThisTool:0}};
  const options={reuse:true,setStage:()=>{},fetcher:async(url,init)=>{
   calls++;assert.equal(calls,1);
   const input=JSON.parse(JSON.parse(init.body).input.messages[1].content[0].text);
   assert.equal(input.draft.content.modules[1].type,'navigation.three');
   assert.equal(input.requiredChanges.componentFeedback.unknownModules[0].actual,'navigation.three');
   assert.ok(input.requiredChanges.componentFeedback.layoutReview.requiredFamilies.includes('navigation'));
   assert.ok(input.repairChecklist.some(s=>s.includes('navigation.three')));
   const sent=JSON.parse(init.body).input.messages[1].content;assert.ok(sent.every(part=>!part.image));
   return new Response(JSON.stringify({output:{choices:[{message:{content:[{text:JSON.stringify(fixed)}]},finish_reason:'stop'}]}}),{status:200});
  }};
  await planCampaign(run,profile,()=>{},options);
  assert.equal(run.state.plan.modules[1].type,'navigation.four');assert.equal(run.state.plan.modules[1].props.assetIds.length,4);
  assert.equal(run.state.imageGenerationCallsByThisTool,0);assert.equal(run.state.planningRequestAttempts,4);
  assert.equal(fs.readFileSync(path.join(dir,'design-response.txt'),'utf8'),JSON.stringify(broken));
  await planCampaign(run,profile,()=>{},options);assert.equal(calls,1);
 }finally{if(previous===undefined)delete process.env.DASHSCOPE_API_KEY;else process.env.DASHSCOPE_API_KEY=previous;}
});

test('short additions receive measured layout choices without extra images or automatic content changes',()=>{
 const {layoutTypeOptions}=require('./studio-layout-repair.cjs'),{measureStudioModules}=require('./studio-layout.cjs');
 const {entries}=require('./catalog.cjs');
 const additions=[{afterModuleIndex:1,modules:page([['poster.three',3],['poster.single',1]]).content.modules}];
 const before=JSON.stringify(additions),baseHeight=4000;
 const componentOptions=Object.values(entries).filter(e=>/^(poster|carousel|showcase)\./.test(e.type)).map(e=>({type:e.type,
  variants:Array.from({length:e.max-e.min+1},(_,i)=>e.min+i).filter(n=>e.type!=='showcase.three'||n%3===0)
   .map(n=>({images:n,height:measureStudioModules([{type:e.type,visuals:Array(n).fill({})}]).height,slots:e.slots.slice(0,n)}))}));
 const context={currentHeight:baseHeight,minimumFinalHeight:4800,remainingModules:2,remainingImages:4,componentOptions};
 const options=layoutTypeOptions(context,additions);assert.ok(options.length);
 for(const option of options){
  const candidate=structuredClone(additions);candidate[option.insertionIndex].modules[option.moduleIndex].type=option.suggestedType;
  const modules=candidate.flatMap(p=>p.modules);
  assert.equal(modules.reduce((n,m)=>n+m.visuals.length,0),4);
  assert.equal(option.finalHeight,baseHeight+measureStudioModules(modules).height);
  assert.ok(option.finalHeight>=4800);assert.equal(option.slots.length,option.images);
 }
 assert.equal(JSON.stringify(additions),before);
 assert.deepEqual(layoutTypeOptions({...context,remainingImages:3},additions),[]);
 assert.deepEqual(layoutTypeOptions({...context,remainingModules:1},additions),[]);
 assert.deepEqual(layoutTypeOptions({...context,minimumFinalHeight:4000},additions),[]);
 const bad=structuredClone(additions);bad[0].modules[0].visuals.pop();assert.deepEqual(layoutTypeOptions(context,bad),[]);
});

test('v3 length advice survives plan validation without weakening actual delivery constraints',()=>{
 const profile=createVisualProfile('bags',{modules:['signboard']});
 const near=page([['signboard.minimal',0],...Array(9).fill(['poster.single',1]),['carousel.small',1],['text.single',0]]);
 const result=compileCreative(near,recognition,profile);
 assert.equal(result.skeleton.layoutAssessment.status,'near-range');
 assert.ok(result.skeleton.layoutAssessment.currentHeight<4800);
 assert.equal(result.skeleton.layoutAssessment.shouldEnrich,false);
 assert.doesNotThrow(()=>require('./plan.cjs').validatePlan(result.skeleton.plan));
 const long=compileCreative(page([['signboard.minimal',0],...Array(20).fill(['poster.single',1])]),recognition,profile);
 assert.equal(long.skeleton.layoutAssessment.status,'above-range');assert.equal(long.skeleton.plan.modules.length,21);
 const required=structuredClone(profile);required.studio.options.modules.push('navigation');
 assert.throws(()=>compileCreative(near,recognition,required),/缺少用户/);
 const bad=structuredClone(near);bad.content.modules[1].type='poster.invented';assert.throws(()=>compileCreative(bad,recognition,profile),/不存在模块类型/);
 bad.content.modules[1].type='poster.single';bad.content.modules[1].visuals.push(structuredClone(bad.content.modules[1].visuals[0]));
 assert.throws(()=>compileCreative(bad,recognition,profile),/独立图片|poster.single requires/);
 const over=page([['signboard.minimal',0],...Array(12).fill(['carousel.medium',5])]);assert.throws(()=>compileCreative(over,recognition,profile),/60张/);
});

for(const outcome of ['near','complete','partial','duplicate','over-budget','bad-reference','transport','truncated','configuration'])
test(`v3 optional length enrichment preserves a usable plan and cannot loop on continuation (${outcome})`,async t=>{
 const {planCampaign}=require('./campaign-workflow.cjs');
 const profile=createVisualProfile('bags',{modules:['signboard']}),dir=temporary(t);
 const base=outcome==='near'
  ?page([['signboard.minimal',0],...Array(9).fill(['poster.single',1]),['carousel.small',1],['text.single',0]])
  :page([['signboard.minimal',0],...Array(11).fill(['carousel.small',1])]);
 const baseline=compileCreative(base,recognition,profile),previous=process.env.DASHSCOPE_API_KEY;
 process.env.DASHSCOPE_API_KEY='offline-placeholder';
 const run={folder:dir,state:{inputs:[],recognition:{...recognition,businessScope:{summary:'手袋经营',categories:[{category:'手袋',traits:'弧形手袋'}],freedom:'背景构图',avoid:'不换经营方向'}},planningRequestAttempts:1,imageGenerationCallsByThisTool:0}};
 let calls=0;
 try{
  const options={reuse:false,setStage:()=>{},fetcher:async(_url,init)=>{
   calls++;assert.ok(calls<=3,'length enrichment must not retry');
   const input=JSON.parse(JSON.parse(init.body).input.messages[1].content[0].text);
   let value=base;
   if(calls===2){assert.ok(input.layoutAdvice);assert.equal(input.layoutAdvice.shouldEnrich,outcome!=='near');if(outcome==='configuration')delete process.env.DASHSCOPE_API_KEY;}
   if(calls===3){
    assert.notEqual(outcome,'near');assert.equal(input.layout.lengthAdvice.advisory,true);
    if(outcome==='transport')throw Error('offline request interrupted');
    const n=outcome==='partial'?1:outcome==='over-budget'?8:5;
    const modules=Array.from({length:n},(_,i)=>{
     const m=structuredClone(base.content.modules[1]);m.type=outcome==='over-budget'?'carousel.medium':'carousel.large';m.chapter='新增使用关系'+i;
     m.visuals[0].subject='新增画面'+i;m.visuals[0].visualPlan.picture='有区别的使用场景'+i+'，展示手持时弧形包身与人的尺度关系。';
     if(outcome==='over-budget')m.visuals=Array.from({length:5},()=>structuredClone(m.visuals[0]));
     if(outcome==='bad-reference')m.visuals[0].visualPlan.designIds=['design-404'];
     return m;
    });
    if(outcome==='duplicate')modules[0].visuals=[structuredClone(base.content.modules[1].visuals[0])];
    value={insertions:[{afterModuleIndex:base.content.modules.length-1,modules}]};
   }
   return new Response(JSON.stringify({output:{choices:[{message:{content:[{text:JSON.stringify(value)}]},finish_reason:calls===3&&outcome==='truncated'?'length':'stop'}]}}),{status:200});
  }};
  await planCampaign(run,profile,()=>{},options);
  assert.equal(calls,['near','configuration'].includes(outcome)?2:3);assert.ok(run.state.plan);assert.equal(run.state.imageGenerationCallsByThisTool,0);
  const final=JSON.parse(fs.readFileSync(path.join(dir,'creative-final.json')));
  assert.deepEqual(final.content.modules.slice(0,base.content.modules.length),baseline.creative.content.modules);
  const grew=['complete','partial'].includes(outcome);
  assert.equal(final.content.modules.length>base.content.modules.length,grew);
  if(outcome==='complete')assert.ok(run.state.layoutAssessment.currentHeight>=4800);
  if(outcome==='partial')assert.equal(run.state.layoutAssessment.status,'short');
  const before=JSON.stringify(run.state.plan),count=calls,attempts=run.state.planningRequestAttempts;
  await planCampaign(run,profile,()=>{},{...options,reuse:true});
  assert.equal(calls,count);assert.equal(run.state.planningRequestAttempts,attempts);assert.equal(JSON.stringify(run.state.plan),before);
  assert.equal(fs.readFileSync(path.join(dir,'design-response.txt'),'utf8'),JSON.stringify(base));
 }finally{if(previous===undefined)delete process.env.DASHSCOPE_API_KEY;else process.env.DASHSCOPE_API_KEY=previous;}
});
