require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process'),{once}=require('node:events'),{chromium}=require('playwright-core');
const {makeFixture}=require('./local-edit-fixture.cjs'),{publicStudio}=require('./studio-config.cjs');

test('style illustrations follow selection on desktop and touch without modifying or generating artwork',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'style-preview-')),id='11111111-2222-4333-8444-555555555555',folder=path.join(root,id);
 const fixture=await makeFixture(folder,id);fixture.state.inputs=[{file:'assets/first.png',name:'已有商品.png',width:600,height:200}];fixture.save(folder,fixture.state);
 const stateBefore=fs.readFileSync(path.join(folder,'state.json'),'utf8');
 const child=spawn(process.execPath,['--require','./test-network-guard.cjs','server.cjs'],{cwd:__dirname,windowsHide:true,env:{...process.env,PLANNER_PORT:'0',PLANNER_OUTPUT_DIR:root},stdio:['ignore','pipe','pipe']});let browser;
 try{
  const address=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Server timeout')),10000);child.stdout.on('data',b=>{const m=b.toString().match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0]);}});child.once('error',reject);});
  browser=await chromium.launch({channel:'chrome',headless:true});const errors=[];let writes=0;
  const proof=path.join(__dirname,'output/style-preview-proof');fs.mkdirSync(proof,{recursive:true});
  const settled=p=>p.waitForFunction(()=>!document.getAnimations().some(a=>a.effect?.getTiming().iterations!==Infinity));
  const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();page.setDefaultTimeout(10000);
  const guard=async p=>{p.on('pageerror',e=>errors.push(e.message));await p.route('**/*',r=>{if(r.request().method()!=='GET'){writes++;return r.abort();}return r.request().url().startsWith(address+'/')?r.continue():r.abort();});};
  await guard(page);await page.goto(address+'/?run='+id);await page.frameLocator('#frame').locator('#shop').waitFor();
  const artwork=await page.frameLocator('#frame').locator('#shop').innerHTML(),frame=await page.locator('#frame').getAttribute('src');
  await page.locator('[data-flow-target="2"]').click();assert(await page.locator('#style-preview-desktop #style-preview').isVisible());assert.equal(await page.locator('#preview-panel').isVisible(),false);
  const metrics=()=>page.locator('#style-preview').evaluate(n=>{const r=n.getBoundingClientRect();return {top:r.top,width:r.width,height:r.height,layout:n.dataset.layout,base:getComputedStyle(n).getPropertyValue('--sample-base'),titleFont:getComputedStyle(n.querySelector('.sample-title')).fontFamily,art:getComputedStyle(n.querySelector('.sample-art')).transform};});
  const looks=new Set();
  for(const mode of publicStudio().modes.filter(m=>!m.legacy)){
   await page.locator('#category-trigger').click();await page.getByRole('option',{name:mode.id==='general'?'通用设计':mode.name,exact:true}).click();
   for(const style of mode.styles){
    const before=await page.locator('.style-preview-phone').boundingBox();await page.getByRole('radio',{name:style.name,exact:true}).check();
    assert.equal(await page.locator('#style-preview-title').innerText(),style.name);assert.equal(await page.locator('#style-preview-description').innerText(),style.description);
    const after=await page.locator('.style-preview-phone').boundingBox();assert(Math.abs(before.width-after.width)<1&&Math.abs(before.height-after.height)<1,'style changes keep handset size fixed');
    const data=await metrics();assert(data.base.trim().startsWith('#'));looks.add(data.layout+'|'+data.titleFont+'|'+data.art);
   }
  }
  assert(looks.size>=5,'selection changes typography and composition, not only swatches');
  await page.locator('#category-trigger').click();await page.getByRole('option',{name:'珠宝饰品',exact:true}).click();await page.getByRole('radio',{name:'高端奢华',exact:true}).check();
  await page.locator('#shop-name').fill('风格示意店');assert.equal(await page.locator('#style-preview-shop').textContent(),'风格示意店');
  await page.locator('#style-options').scrollIntoViewIfNeeded();await settled(page);await page.screenshot({path:path.join(proof,'desktop-luxury.png')});
  await page.getByRole('radio',{name:'现代艺廊',exact:true}).check();await settled(page);await page.screenshot({path:path.join(proof,'desktop-gallery.png')});
  await page.getByRole('radio',{name:'AI 推荐',exact:true}).check();assert.equal(await page.locator('#style-preview').getAttribute('data-style'),'auto');assert.match(await page.locator('#style-preview-description').innerText(),/将根据/);
  await page.locator('[data-flow-target="3"]').click();assert.equal(await page.locator('#style-preview').isVisible(),false);assert(await page.locator('#preview-panel').isVisible());assert.equal(await page.locator('#frame').getAttribute('src'),frame);assert.equal(await page.frameLocator('#frame').locator('#shop').innerHTML(),artwork,'saved artwork is unchanged by theme exploration');

  const mobile=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true}),phone=await mobile.newPage();phone.setDefaultTimeout(10000);await guard(phone);await phone.goto(address+'/?run='+id);await phone.frameLocator('#frame').locator('#shop').waitFor();await phone.locator('[data-flow-target="2"]').tap();
  await phone.locator('#category-trigger').tap();await phone.getByRole('option',{name:'美妆个护',exact:true}).tap();
  for(const [width,height] of [[320,640],[390,844],[768,600],[800,1024],[801,700],[1024,768],[844,390],[568,320]]){
   await phone.setViewportSize({width,height});await phone.locator('.style-option').last().scrollIntoViewIfNeeded();await phone.locator('.style-option').last().tap();
   assert.equal(await phone.locator('#style-preview').count(),1);
   assert.equal(await phone.locator('#style-preview').evaluate(n=>n.parentElement.id),width<=800?'style-preview-inline':'style-preview-desktop');
   assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   const view=await phone.locator('#style-preview').boundingBox(),nav=await phone.locator('.flow-nav').boundingBox();assert(view.y>=0&&view.y+view.height<=height,`selected style and preview are visible together at ${width} x ${height}`);
   if(height<500)await phone.screenshot({path:path.join(proof,`compact-${width}.png`)});
   if(width<=800)assert(view.y>=nav.y+nav.height-1,'sticky preview clears the step navigation: '+JSON.stringify({width,height,view,nav}));
  }
  await phone.setViewportSize({width:390,height:844});await phone.getByRole('radio',{name:'色彩实验室',exact:true}).check();await settled(phone);await phone.screenshot({path:path.join(proof,'mobile-pigment.png')});
  await phone.getByRole('radio',{name:'清透日常',exact:true}).check();await settled(phone);await phone.screenshot({path:path.join(proof,'mobile-fresh.png')});
  await phone.emulateMedia({reducedMotion:'reduce'});await phone.getByRole('radio',{name:'AI 推荐',exact:true}).check();assert.equal(await phone.locator('#style-preview').evaluate(n=>n.getAnimations({subtree:true}).length),0);
  await phone.locator('#direction-back').tap();await phone.locator('#images-next').tap();assert.equal(await phone.locator('#style-preview').getAttribute('data-style'),'auto');
  assert.deepEqual(errors,[]);assert.equal(writes,0);assert.equal(fs.readFileSync(path.join(folder,'state.json'),'utf8'),stateBefore);
 }finally{if(browser)await browser.close();if(child.exitCode===null){child.kill();await once(child,'exit');}if(!path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe cleanup');fs.rmSync(root,{recursive:true,force:true});}
});
