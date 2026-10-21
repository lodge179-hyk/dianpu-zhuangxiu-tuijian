require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os'),sharp=require('sharp');
const {createVisualProfile,visualProfileFor}=require('./visual-profile.cjs');
const {publicStudio,createStudio}=require('./studio-config.cjs');
const {referenceMetadata,prepareGenerationReferences}=require('./visual-skill.cjs');
const {productWorkflow}=require('./product-workflow.cjs');
const {studioEditorialPrompt}=require('./studio-contract-v2.cjs');
const cases=[['watches','腕表','银色圆盘，深色表带','表带'],['beauty','面霜','圆形乳白色罐体，绿色盖子','容器'],['food','茶叶','方形浅绿色封闭包装，标签无文字','配料'],['home','毯子','灰色条纹织物，边缘有流苏','织物']];
function creative(profile,category,appearance,preserve){
 const reference={id:profile.visualSkill.referenceIds[0],borrow:'借主次尺度与光影关系',avoid:'不复制商品或品牌'};let i=0;
 const visual=()=>({evidenceIds:['product-1'],subject:appearance,caption:'观察'+(++i),imageForm:'editorial',copy:{heading:'',body:'',placement:'none'},visualPlan:{picture:appearance+'，完整轮廓与背景有清楚明暗对比，自然侧光。',designIds:['design-1'],camera:'eye-level',treatment:'still-life',visualReference:reference}});
 return {concept:'日常之间',reason:'围绕实际商品选择用途与构图',anchors:['光色呼应'],style:{palette:['#F1EEE6','#35473E'],background:'浅暖色连续背景',lighting:'自然侧光',photography:'清楚可见的结构'},content:{narrative:'整体、浏览和细节关系随内容展开',reason:'每段有不同观察目的',reference,pageDesign:{version:1,background:'#F1EEE6',foreground:'#35473E',alternateBackground:'#35473E',alternateForeground:'#FFFFFF',accent:'#A8804E',typography:'sans'},collection:[{id:'design-1',category,appearance,...(preserve?{sourceEvidenceId:'product-1'}:{})}],modules:[['signboard.minimal',0],['navigation.four',4],['carousel.small',2],...Array(11).fill(['poster.single',1])].map(([type,count],n)=>({type,chapter:'观察方向'+n,message:'展示实际商品的不同观察关系',visuals:Array.from({length:count},visual)}))}};
}
test('current category choices are product groups with varied styles, while fragrance snapshots stay valid',()=>{
 const config=publicStudio(),visible=config.modes.filter(m=>!m.legacy);
 assert.deepEqual(visible.map(m=>m.id),['general','jewelry','apparel','footwear','bags','watches','beauty','food','home','digital']);
 assert.equal(new Set(visible.map(m=>m.styles.length)).size>1,true);
 for(const mode of visible){assert.ok(mode.scope);for(const style of mode.styles)assert.equal(createStudio(mode.id,{styleId:style.id}).style.id,style.id);}
 assert.throws(()=>createStudio('watches',{styleId:'fresh'}),/不属于/);
 const saved=createVisualProfile('fragrance',{styleId:'botanical'});saved.studio=createStudio('fragrance',{styleId:'botanical'},{version:2});
 const before=JSON.stringify(saved);assert.equal(visualProfileFor({generationMode:'fragrance',visualProfile:saved}),saved);assert.equal(JSON.stringify(saved),before);assert.equal(saved.studio.pageLength,undefined);
 assert.equal(config.modes.find(m=>m.id==='fragrance').legacy,true);
});
test('all selected references resolve locally; usage notes keep detail references separate from page direction',()=>{
 for(const mode of publicStudio().modes){const p=createVisualProfile(mode.id,{});for(const ref of referenceMetadata(p,{includePage:true}))if(ref.id!=='original')assert.ok(fs.existsSync(path.join(__dirname,'visual-references',ref.file)),ref.id);}
 const home=createVisualProfile('home',{});assert.deepEqual(home.visualSkill.pageReferenceIds,[]);
 assert.match(referenceMetadata(home).find(r=>r.id==='home-textile-v1').purpose,/不作为整店/);
 const prompt=studioEditorialPrompt(home);assert.match(prompt,/4800至7200px/);assert.match(prompt,/超出建议区间不自动截断/);assert.match(prompt,/不适合时选original/);
});
for(const [mode,category,appearance,physicalWord]of cases)for(const preserve of [false,true])test(`${mode}: narrow product scope, selected style and fidelity reach complete offline planning and image batches (${preserve?'original':'creative'})`,async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'category-coverage-')),oldKey=process.env.DASHSCOPE_API_KEY;process.env.DASHSCOPE_API_KEY='offline-placeholder';
 try{
  const selected=publicStudio().modes.find(m=>m.id===mode).styles[0].id,profile=createVisualProfile(mode,{styleId:selected,preserveProducts:preserve,modules:['signboard'],shopName:'四字店名'}),value=creative(profile,category,appearance,preserve);
  assert.match(studioEditorialPrompt(profile),new RegExp(physicalWord));assert.match(profile.stages.recognition,/入口不是经营清单/);
  const data='data:image/jpeg;base64,'+(await sharp({create:{width:120,height:120,channels:3,background:'#E6E9E1'}}).jpeg().toBuffer()).toString('base64');let calls=0;
  const run={id:'11111111-1111-1111-1111-111111111111',folder:dir,state:{status:'planning',generationMode:mode,visualProfile:profile,filledAssets:[],importedBatches:[],planningRequestAttempts:0,imageGenerationCallsByThisTool:0}};
  await productWorkflow(run,[{name:'测试商品.jpg',data}],(folder,state)=>fs.writeFileSync(path.join(folder,'state.json'),JSON.stringify(state)),{generate:false,fetcher:async(url,init)=>{
   calls++;const body=JSON.parse(init.body),input=JSON.parse(body.input.messages[1].content[0].text);
   if(calls>1){assert.equal(input.userRequirements.mode,mode);assert.equal(input.userRequirements.options.styleId,selected);assert.equal(input.productAttachments.length,preserve?1:0);assert.ok(input.designResearch.methods.length>=3);assert.ok(input.visualReferences.some(r=>r.id===value.content.reference.id));assert.match(JSON.stringify(body.input.messages[0].content),new RegExp(physicalWord));}
   const result=calls===1?{sufficient:true,groups:[{name:category,businessTraits:appearance,products:[{description:appearance,imageIndex:1}]}],businessScope:{summary:category+'经营',freedom:'实际经营形态内变化构图',avoid:'不引入其他子类'},observations:[],uncertainties:[],missing:[]}:value;
   return new Response(JSON.stringify({output:{choices:[{message:{content:[{text:JSON.stringify(result)}]},finish_reason:'stop'}]}}),{status:200});
  }});
  assert.equal(calls,3);assert.equal(run.state.status,'ready');assert.equal(run.state.imageGenerationCallsByThisTool,0);assert.equal(run.state.plan.shop.name,'四字店名');
  assert.ok(run.state.plan.modules.some(m=>m.type==='navigation.four'),'unchecked navigation remains available');assert.ok(run.state.layout.height>=4800&&run.state.layout.height<=7200);
  const batches=run.state.batches;assert.ok(batches.length<=10);assert.ok(batches.every(b=>b.campaignDomain===mode&&b.prompt.includes(physicalWord)));
  assert.ok(batches.every(b=>b.studio.options.preserveProducts===preserve));if(preserve)assert.ok(batches.every(b=>b.productReferences.every(r=>r.imageIndex===1)));
  const selectedRefs=batches.flatMap(b=>b.visualReferences),refs=[...new Map(selectedRefs.map(r=>[r.id,r])).values()];assert.ok(refs.some(r=>r.id===value.content.reference.id));
  const attached=await prepareGenerationReferences(dir,refs);assert.equal(attached.images.length,refs.length);assert.ok(attached.images.every(s=>s.startsWith('data:image/jpeg;base64,')));
 }finally{if(oldKey===undefined)delete process.env.DASHSCOPE_API_KEY;else process.env.DASHSCOPE_API_KEY=oldKey;if(!path.resolve(dir).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe cleanup');fs.rmSync(dir,{recursive:true,force:true});}
});
