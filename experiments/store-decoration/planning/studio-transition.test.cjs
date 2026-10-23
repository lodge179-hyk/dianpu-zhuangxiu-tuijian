require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process'),{once}=require('node:events'),{chromium}=require('playwright-core');
const {makeFixture}=require('./local-edit-fixture.cjs');

test('generation and selection transitions keep the handset and destination stable without model calls',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-transition-')),id='11111111-2222-4333-8444-555555555555',folder=path.join(root,id),fixture=await makeFixture(folder,id);
 fixture.state.inputs=[{file:'assets/first.png',name:'已有商品.png',width:600,height:200}];
 fixture.state.plan.modules.forEach((m,i)=>{m.narrative={chapter:'现代简约引导 '+i};m.purpose='设计意图 '+i;});fixture.save(folder,fixture.state);
 const child=spawn(process.execPath,['--require','./test-network-guard.cjs','server.cjs'],{cwd:__dirname,windowsHide:true,env:{...process.env,PLANNER_PORT:'0',PLANNER_OUTPUT_DIR:root},stdio:['ignore','pipe','pipe']});let browser;
 try{
  const address=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Server timeout')),10000);child.stdout.on('data',b=>{const m=b.toString().match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0]);}});child.once('error',reject);});
  browser=await chromium.launch({channel:'chrome',headless:true});const findings=[],errors=[];let writes=0;
  const proof=path.join(__dirname,'output/transition-proof');fs.mkdirSync(proof,{recursive:true});
  const transition=(page,button,selector)=>page.evaluate(({button,selector})=>new Promise(resolve=>{
   document.querySelector(button).click();const frames=[];function tick(){const r=document.querySelector(selector).getBoundingClientRect();frames.push({y:r.y,x:r.x,width:r.width,height:r.height,pageY:scrollY});if(frames.length===24)resolve(frames);else requestAnimationFrame(tick);}requestAnimationFrame(tick);
  }),{button,selector});
  const spread=(frames,key)=>Math.max(...frames.map(f=>f[key]))-Math.min(...frames.map(f=>f[key]));
  for(const [width,height]of [[1440,1000],[390,844],[568,320]]){
   const context=await browser.newContext({viewport:{width,height},isMobile:width<=800,hasTouch:width<=800}),page=await context.newPage();page.setDefaultTimeout(10000);
   let state={...fixture.state};page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>{if(r.request().method()!=='GET'){writes++;return r.abort();}return r.request().url().startsWith(address+'/')?r.continue():r.abort();});await page.route('**/api/runs/'+id,r=>r.fulfill({json:state}));
   await page.goto(address+'/?run='+id);await page.frameLocator('#frame').locator('#shop').waitFor();
   state={...fixture.state,status:'planning',workflow:{stage:'recognizing'},plan:null,layout:null,preview:null};await page.evaluate(id=>refresh(id),id);
   const skeleton=await page.locator('.phone-placeholder').boundingBox();
   state={...fixture.state,renderRevision:1,status:'generating',workflow:{stage:'generating'},filledAssets:[]};await page.evaluate(id=>refresh(id),id);await page.waitForFunction(()=>document.querySelector('#frame').contentDocument.querySelector('.preview-slot[aria-busy="true"]'));
   const generating=await page.locator('.phone').boundingBox(),framed=await page.locator('.phone').evaluate(n=>parseFloat(getComputedStyle(n).borderTopWidth)>0&&getComputedStyle(n.querySelector('.device-top')).display!=='none');
   await page.screenshot({path:path.join(proof,'generating-'+width+'.png'),fullPage:true});
   state={...fixture.state,renderRevision:1};await page.evaluate(id=>refresh(id),id);const ready=await page.locator('.phone').boundingBox();
   await page.locator('#edit-toggle').click();const names=await page.locator('.edit-module-option').allTextContents();
   const selected=await transition(page,'.edit-module-option:nth-child(2)','#edit-selection');
   await page.locator('#edit-instruction').fill('保留我的草稿');await page.locator('#edit-close').click();
   const direction=await transition(page,'[data-flow-target="2"]','#direction-heading');
   await page.locator('#category-trigger').click();await page.waitForFunction(()=>!document.querySelector('#category-options').getAnimations().length);
   const category=await transition(page,'#category-home','#design-preferences');
   // Read farther down the direction page, leave and return via the step bar.
   await page.locator('#module-settings').scrollIntoViewIfNeeded();const directionY=await page.evaluate(()=>scrollY);
   await transition(page,'[data-flow-target="3"]','#preview-heading');const returned=await transition(page,'[data-flow-target="2"]','#direction-heading');
   await page.locator('[data-flow-target="3"]').click();await page.locator('#edit-toggle').click();assert.equal(await page.locator('#edit-instruction').inputValue(),'保留我的草稿');
   await page.locator('#edit-module-picker > summary').click();await page.waitForFunction(()=>!document.querySelector('#edit-module-picker .disclosure-content').getAnimations().length);await page.screenshot({path:path.join(proof,'module-names-'+width+'.png')});
   findings.push({width,framed,skeleton,generating,ready,names,selectionDrift:spread(selected,'y'),directionDrift:spread(direction,'pageY'),categoryDrift:spread(category,'y'),returnDrift:spread(returned,'pageY'),directionY,restoredY:returned.at(-1).pageY});await context.close();
  }
  fs.writeFileSync(path.join(proof,'measurements.json'),JSON.stringify(findings,null,2));console.log(JSON.stringify(findings.map(({width,framed,selectionDrift,directionDrift,returnDrift,directionY,restoredY})=>({width,framed,selectionDrift,directionDrift,returnDrift,directionY,restoredY}))));
  for(const f of findings){assert(f.framed,'phone frame remains visible while generating: '+f.width);for(const key of ['x','y','width','height']){assert(Math.abs(f.skeleton[key]-f.generating[key])<1.1,'planning -> generation: '+f.width+' '+key);assert(Math.abs(f.generating[key]-f.ready[key])<1.1,'generation -> ready: '+f.width+' '+key);}assert(f.selectionDrift<1.1,'selecting a module does not move the new form: '+f.width);assert(f.categoryDrift<1.1,'category selection settles without competing disclosure animations: '+f.width);assert(f.directionDrift<1.1&&f.returnDrift<1.1,'step changes settle before painting: '+f.width);assert(Math.abs(f.directionY-f.restoredY)<1.1,'return to the direction reading position');assert.match(f.names[1],/小图轮播/);assert(f.names.every(n=>!n.includes('现代简约')&&!n.includes('设计意图')));}
  assert.deepEqual(errors,[]);assert.equal(writes,0);
 }finally{if(browser)await browser.close();if(child.exitCode===null){child.kill();await once(child,'exit');}if(!path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe cleanup');fs.rmSync(root,{recursive:true,force:true});}
});
