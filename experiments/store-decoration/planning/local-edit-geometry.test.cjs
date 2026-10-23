require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process'),{once}=require('node:events'),{chromium}=require('playwright-core');
const {makeFixture}=require('./local-edit-fixture.cjs'),{compose}=require('./compose.cjs');

test('scope changes keep editor geometry and selection keeps the module browser open without model calls',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'edit-geometry-')),id='11111111-2222-4333-8444-555555555555',folder=path.join(root,id);
 const fixture=await makeFixture(folder,id),plan=fixture.state.plan,ids=Array.from({length:5},(_,i)=>'nav-'+i);
 plan.modules.push({id:'nav',type:'navigation.five',purpose:'分类',props:{assetIds:ids,text:'',labels:['一','二','三','四','五'],titles:[]}});
 for(const id of ids){plan.assets.push({...plan.assets[0],id,aspect:'1:1'});fs.copyFileSync(path.join(folder,'assets/first.png'),path.join(folder,'assets',id+'.png'));}
 plan.batches.push({id:'batch-nav',rows:[ids.slice(0,3),ids.slice(3)]});
 Object.assign(fixture.state,compose(folder,plan),{filledAssets:plan.assets.map(a=>a.id),localEdits:[{id:'history',moduleId:'copy',assetIds:[],instruction:'此前的修改要求',message:'这是一条较长的已有记录。'.repeat(30),status:'clarify'}]});
 fs.writeFileSync(path.join(folder,'plan.json'),JSON.stringify(plan));fixture.save(folder,fixture.state);
 const child=spawn(process.execPath,['--require','./test-network-guard.cjs','server.cjs'],{cwd:__dirname,windowsHide:true,env:{...process.env,PLANNER_PORT:'0',PLANNER_OUTPUT_DIR:root},stdio:['ignore','pipe','pipe']});let browser;
 try{
  const address=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Server timeout')),10000);child.stdout.on('data',b=>{const m=b.toString().match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0]);}});child.once('error',reject);});
  browser=await chromium.launch({channel:'chrome',headless:true});const errors=[],findings=[];let writes=0;
  const proof=path.join(__dirname,'output/edit-geometry-proof');fs.mkdirSync(proof,{recursive:true});
  for(const [width,height]of [[1440,1000],[1024,768],[801,700],[390,844],[320,640],[568,320]]){
   const context=await browser.newContext({viewport:{width,height},isMobile:width<=800,hasTouch:width<=800}),page=await context.newPage();page.setDefaultTimeout(10000);
   page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>{if(r.request().method()!=='GET'){writes++;return r.abort();}return r.request().url().startsWith(address+'/')?r.continue():r.abort();});
   await page.goto(address+'/?run='+id);await page.locator('#edit-toggle').click();
   // The latest history may select a module on entry. Opening is the user's choice.
   if(await page.locator('#edit-module-picker').getAttribute('data-expanded')!=='true')await page.locator('#edit-module-picker > summary').click();
   await page.waitForFunction(()=>!document.querySelector('#edit-module-picker .disclosure-content').getAnimations().length);
   await page.getByRole('button',{name:'05 五列分类导航',exact:true}).click();
   const snapshot=()=>page.evaluate(()=>{
    const rect=s=>{const r=document.querySelector(s).getBoundingClientRect();return {x:r.x,y:r.y+scrollY,width:r.width,height:r.height};};
    return {selection:rect('#edit-selection'),preview:rect('#edit-selection-preview'),targets:rect('#edit-targets'),input:rect('#edit-instruction'),list:rect('#edit-module-options'),pageY:scrollY,listScroll:document.querySelector('#edit-module-options').scrollTop};
   });
   const stable=(before,after,label)=>{for(const selector of ['selection','preview','targets','input','list'])for(const key of ['x','y','width','height'])assert(Math.abs(before[selector][key]-after[selector][key])<1.1,`${width} ${label}: ${selector}.${key} ${before[selector][key]} -> ${after[selector][key]}`);};
   const baseline=await snapshot();assert.equal(await page.locator('#edit-module-picker').getAttribute('data-expanded'),'true');
   assert.equal(await page.locator('#edit-module-options button:focus').getAttribute('data-module-id'),'nav','selection retains focus in the list');
   // A real pointer/touch click, then capture all frames of successive scope changes.
   await page.getByRole('button',{name:'只调整第 1 张',exact:true}).click();stable(baseline,await snapshot(),'whole -> first');
   await page.locator('#edit-instruction').fill('第一张的草稿');
   const drift=await page.evaluate(()=>new Promise(resolve=>{
    const targets=document.querySelector('#edit-targets'),buttons=[...targets.children],samples=[];let frame=0;
    buttons[0].focus({preventScroll:true});const y=scrollY,top=document.querySelector('#edit-selection').getBoundingClientRect().top;
    function tick(){if(frame%6===0)buttons[[0,5,1,0][frame/6]].click();samples.push({y:scrollY,top:document.querySelector('#edit-selection').getBoundingClientRect().top});if(++frame<24)requestAnimationFrame(tick);else resolve(Math.max(...samples.map(s=>Math.max(Math.abs(s.y-y),Math.abs(s.top-top)))));}
    requestAnimationFrame(tick);
   }));assert(drift<1.1,'scope change must not scroll or move the container: '+width);stable(baseline,await snapshot(),'repeated scopes');
   await page.screenshot({path:path.join(proof,'whole-'+width+'.png'),fullPage:true});
   await page.getByRole('button',{name:'只调整第 1 张',exact:true}).click();assert.equal(await page.locator('#edit-instruction').inputValue(),'第一张的草稿');
   assert.equal(await page.locator('#edit-targets button:focus').getAttribute('aria-pressed'),'true');
   await page.screenshot({path:path.join(proof,'single-'+width+'.png'),fullPage:true});
   for(const name of ['03 单图海报','04 多行公告','02 小图轮播','05 五列分类导航']){
    await page.getByRole('button',{name,exact:true}).click();stable(baseline,await snapshot(),name);
    assert.equal(await page.locator('#edit-module-picker').getAttribute('data-expanded'),'true');
   }
   const listBefore=await snapshot();await page.getByRole('button',{name:'05 五列分类导航',exact:true}).click();const listAfter=await snapshot();assert.equal(listAfter.listScroll,listBefore.listScroll);
   // Collapsing is still available and reversible, only by explicit request.
   await page.locator('#edit-module-picker > summary').click();await page.waitForFunction(()=>!document.querySelector('#edit-module-picker').open);
   await page.getByRole('button',{name:'只调整第 1 张',exact:true}).click();assert.equal(await page.locator('#edit-module-picker').getAttribute('data-expanded'),'false');
   await page.locator('#edit-module-picker > summary').click();await page.waitForFunction(()=>!document.querySelector('#edit-module-picker .disclosure-content').getAnimations().length);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   findings.push({width,height,scopeDrift:drift,selectionHeight:baseline.selection.height,previewHeight:baseline.preview.height});await context.close();
  }
  fs.writeFileSync(path.join(proof,'measurements.json'),JSON.stringify(findings,null,2));console.log(JSON.stringify(findings));assert.deepEqual(errors,[]);assert.equal(writes,0);
 }finally{if(browser)await browser.close();if(child.exitCode===null){child.kill();await once(child,'exit');}if(!path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe cleanup');fs.rmSync(root,{recursive:true,force:true});}
});
