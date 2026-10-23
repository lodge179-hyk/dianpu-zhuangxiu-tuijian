require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process'),{once}=require('node:events'),{chromium}=require('playwright-core');
const {makeFixture}=require('./local-edit-fixture.cjs'),{compose}=require('./compose.cjs');

test('editing leaves desktop phone geometry fixed and restores mobile reading position without intermediate scrolling',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'preview-stability-')),id='11111111-2222-4333-8444-555555555555',folder=path.join(root,id);
 const fixture=await makeFixture(folder,id),plan=structuredClone(fixture.state.plan),image=fs.readFileSync(path.join(folder,'assets/third.png'));
 plan.batches.push({id:'batch-b',rows:[['extra-0','extra-1'],['extra-2','extra-3']]});
 for(let i=0;i<4;i++){
  const asset='extra-'+i;plan.assets.push({...plan.assets[2],id:asset});
  plan.modules.splice(plan.modules.length-1,0,{...plan.modules[2],id:'poster-'+i,props:{...plan.modules[2].props,assetIds:[asset]}});
 }
 const compiled=compose(folder,plan);for(let i=0;i<4;i++)fs.writeFileSync(path.join(folder,'assets/extra-'+i+'.png'),image);
 fs.writeFileSync(path.join(folder,'plan.json'),JSON.stringify(plan));fixture.save(folder,{...fixture.state,...compiled,filledAssets:plan.assets.map(a=>a.id)});
 const child=spawn(process.execPath,['--require','./test-network-guard.cjs','server.cjs'],{cwd:__dirname,windowsHide:true,env:{...process.env,PLANNER_PORT:'0',PLANNER_OUTPUT_DIR:root},stdio:['ignore','pipe','pipe']});let browser;
 try{
  const address=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Server timeout')),10000);child.stdout.on('data',b=>{const m=b.toString().match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0]);}});child.once('error',reject);});
  browser=await chromium.launch({channel:'chrome',headless:true});const errors=[];let writes=0;
  const proof=path.join(__dirname,'output/preview-stability-proof');fs.mkdirSync(proof,{recursive:true});
  const sample=page=>page.evaluate(()=>new Promise(resolve=>{
   const result=[];function tick(){const r=document.querySelector('.phone').getBoundingClientRect(),canvas=document.querySelector('#preview-canvas');result.push({x:r.x,y:r.y,width:r.width,height:r.height,scroll:canvas.scrollTop,pageY:scrollY});if(result.length===12)resolve(result);else requestAnimationFrame(tick);}requestAnimationFrame(tick);
  }));
  const same=(before,frames,keys,label)=>{for(const frame of frames)for(const key of keys)assert(Math.abs(before[key]-frame[key])<1.1,`${label}: ${key} ${before[key]} -> ${frame[key]}`);};
  const measures=[];
  for(const [width,height]of [[1440,1000],[1280,860],[1024,768],[801,700],[390,844],[320,640],[800,1024]]){
   const mobile=width<=800,context=await browser.newContext({viewport:{width,height},isMobile:mobile,hasTouch:mobile}),page=await context.newPage();page.setDefaultTimeout(10000);
   page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>{if(r.request().method()!=='GET'){writes++;return r.abort();}return r.request().url().startsWith(address+'/')?r.continue():r.abort();});
   await page.goto(address+'/?run='+id);await page.waitForFunction(()=>document.querySelector('#preview-stage').offsetHeight>document.querySelector('#preview-canvas').clientHeight+100);
   // Keep a previous selection, then browse elsewhere. Reopening the editor
   // must not mistake the remembered object for a new navigation request.
   await page.locator('#edit-toggle').click();await page.getByRole('button',{name:'02 小图轮播',exact:true}).click();await page.getByRole('button',{name:'只调整第 2 张',exact:true}).click();await page.locator('#edit-close').click();
   await page.locator('#preview-canvas').evaluate(n=>n.scrollTo({top:310,behavior:'instant'}));
   await page.locator('#edit-toggle').scrollIntoViewIfNeeded();const before=(await sample(page)).at(-1);
   for(let pass=0;pass<2;pass++){
    await page.locator('#edit-toggle').click();const entered=await sample(page);
    if(!mobile){
     same(before,entered,['x','y','width','height','scroll'],`desktop ${width} enter`);
     assert(await page.evaluate(()=>document.querySelector('.editor').getBoundingClientRect().right<document.querySelector('.phone').getBoundingClientRect().left-10),'editor never overlaps the preview');
    }else assert.equal(entered.at(-1).pageY,0,'mobile opens its adjustment page directly');
    await page.locator('#edit-instruction').fill('保留当前浏览位置的草稿');
    await page.locator('#edit-close').click();const returned=await sample(page);
    same(before,returned,mobile?['width','height','scroll','pageY']:['x','y','width','height','scroll'],`${width} return`);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   }
   measures.push({width,height,before,after:(await sample(page)).at(-1)});
   // A different selected object returns directly to that object, not through
   // an animated trip from the top or the former browsing position.
   await page.locator('#edit-toggle').click();await page.locator('#edit-module-picker > summary').click();await page.getByRole('button',{name:'08 多行公告',exact:true}).click();
   await page.locator('#edit-close').click();const targetFrames=await sample(page);
   same(targetFrames[0],targetFrames,mobile?['pageY']:['x','y','width','height','scroll'],'new target settles before painting');
   const box=await page.frameLocator('#frame').locator('#copy').boundingBox();assert(box.y<height-65&&box.y+box.height>0,'newly selected text is visible: '+JSON.stringify({width,height,box}));
   if(width===1280||width===390){await page.locator('#edit-toggle').click();await page.screenshot({path:path.join(proof,`editing-${width}.png`),fullPage:true});await page.locator('#edit-close').click();}
   if(mobile&&width===390){
    await page.locator('#preview-canvas').evaluate(n=>n.scrollTo({top:1100,behavior:'instant'}));
    const readingPoint=()=>page.evaluate(()=>{const stage=document.querySelector('#preview-stage'),scale=stage.clientWidth/483;return document.querySelector('#preview-canvas').scrollTop/scale;});
    const nativeBefore=await readingPoint();await page.locator('#edit-toggle').click();await page.setViewportSize({width:768,height:600});await page.locator('#edit-close').click();await sample(page);
    assert(Math.abs(await readingPoint()-nativeBefore)<2,'orientation change restores the same content coordinate at the new scale');
   }
   await context.close();
  }
  fs.writeFileSync(path.join(proof,'measurements.json'),JSON.stringify(measures,null,2));assert.equal(writes,0);assert.deepEqual(errors,[]);
 }finally{if(browser)await browser.close();if(child.exitCode===null){child.kill();await once(child,'exit');}if(!path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe cleanup');fs.rmSync(root,{recursive:true,force:true});}
});
