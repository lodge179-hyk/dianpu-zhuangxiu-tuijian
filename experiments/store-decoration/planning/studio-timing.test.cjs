require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process'),{once}=require('node:events'),{chromium}=require('playwright-core'),{makeFixture}=require('./local-edit-fixture.cjs');
test('short actions, connected steps and whole/local image timing work on desktop and mobile without model calls',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-timing-')),id='11111111-2222-4333-8444-555555555555',folder=path.join(root,id),fixture=await makeFixture(folder,id);
 fixture.state.inputs=[{file:'assets/first.png',name:'已有商品.png',width:600,height:200}];fixture.save(folder,fixture.state);
 const child=spawn(process.execPath,['--require','./test-network-guard.cjs','server.cjs'],{cwd:__dirname,windowsHide:true,env:{...process.env,PLANNER_PORT:'0',PLANNER_OUTPUT_DIR:root},stdio:['ignore','pipe','pipe']});let browser;
 try{
  const address=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Server timeout')),10000);child.stdout.on('data',b=>{const m=b.toString().match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0]);}});child.once('error',reject);});
  browser=await chromium.launch({channel:'chrome',headless:true});let writes=0;const errors=[],proof=path.join(__dirname,'output/timing-proof');fs.mkdirSync(proof,{recursive:true});
  for(const width of [1440,801,390,320]){
   const context=await browser.newContext({viewport:{width,height:844},isMobile:width<=800,hasTouch:width<=800}),page=await context.newPage();page.setDefaultTimeout(10000);
   const fresh=()=>new Date().toISOString();let state={...fixture.state};page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',r=>{if(r.request().method()!=='GET'){writes++;return r.abort();}return r.request().url().startsWith(address+'/')?r.continue():r.abort();});
   await page.route('**/api/config',async r=>{const response=await r.fetch(),config=await response.json();assert(config.timing,'backend publishes timing statistics');return r.fulfill({json:{...config,timing:{batch:[60,120],localImage:[60,120],preparation:[120,240],typicalBatches:7}}});});
   await page.route('**/api/runs/'+id,r=>r.fulfill({json:state}));
   const publish=async next=>{state=next;await page.evaluate(id=>refresh(id),id);};
   await page.goto(address+'/?run='+id);await page.locator('[data-flow-target="1"]').click();assert.equal(await page.locator('#images-next').innerText(),'下一步');
   await page.locator('#images-next').click();assert.equal(await page.locator('#plan').innerText(),'生成新设计');
   const lines=await page.locator('.flow-nav li').evaluateAll(nodes=>nodes.map(n=>({content:getComputedStyle(n,'::after').content,height:getComputedStyle(n,'::after').height,overflow:n.querySelector('button').scrollWidth>n.querySelector('button').clientWidth})));
   assert(lines.slice(0,2).every(n=>n.content==='""'&&n.height==='1px'));assert(lines.every(n=>!n.overflow),'step labels fit their buttons');
   await page.screenshot({path:path.join(proof,'steps-'+width+'.png')});
   await page.locator('[data-flow-target="3"]').click();await publish({...fixture.state,status:'planning',createdAt:fresh(),preparationStartedAt:fresh(),plan:null,layout:null,preview:null,workflow:{stage:'recognizing'}});
   assert.match(await page.locator('#preview-guidance').innerText(),/预计还需.*分钟/);
   const planning=await page.locator('.phone-placeholder').boundingBox();
   await publish({...fixture.state,status:'generating',filledAssets:[],generationActiveBatchId:fixture.state.batches[0].id,generationBatchStartedAt:fresh(),workflow:{stage:'generating'}});
   const generating=await page.locator('.phone').boundingBox();assert.match(await page.locator('#preview-guidance').innerText(),/预计还需.*分钟/);for(const key of ['x','y','width','height'])assert(Math.abs(planning[key]-generating[key])<1.1,'timing does not move the handset '+width+' '+key);
   await page.screenshot({path:path.join(proof,'generating-'+width+'.png')});
   await publish({...state,generationBatchStartedAt:new Date(Date.now()-600000).toISOString()});assert.match(await page.locator('#preview-guidance').innerText(),/较慢/);
   const edit={id:'sample-edit',moduleId:'hero',assetIds:['first','second'],instruction:'把背景调整为米白色',message:'将保留商品，只调整背景。',status:'proposed',imageCount:2,quoteFen:120,reservedFen:0};
   await publish({...fixture.state,localEdits:[edit]});await page.locator('#edit-toggle').click();assert.match(await page.locator('.edit-estimate').innerText(),/预计生图 2–4 分钟/);
   await publish({...fixture.state,activeLocalEdit:edit.id,localEdits:[{...edit,status:'generating',generatedImageCount:1,activeImageStartedAt:fresh()}]});
   assert.match(await page.locator('.edit-estimate').innerText(),/预计还需 1–2 分钟/);await page.locator('.edit-estimate').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(proof,'local-'+width+'.png')});
   await publish({...fixture.state,activeLocalEdit:edit.id,localEdits:[{...edit,status:'generating',activeImageStartedAt:new Date(Date.now()-600000).toISOString()}]});assert.match(await page.locator('.edit-estimate').innerText(),/预估更久/);
   await publish({...fixture.state,localEdits:[{...edit,status:'applied'}]});assert.equal(await page.locator('.edit-estimate').count(),0);assert.doesNotMatch(await page.locator('#preview-guidance').innerText(),/预计/);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await context.close();
  }
  assert.equal(writes,0);assert.deepEqual(errors,[]);
 }finally{if(browser)await browser.close();if(child.exitCode===null){child.kill();await once(child,'exit');}assert(path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep));fs.rmSync(root,{recursive:true,force:true});}
});
