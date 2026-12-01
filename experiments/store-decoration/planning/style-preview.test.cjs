require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process'),{once}=require('node:events'),{chromium}=require('playwright-core');
const {makeFixture}=require('./local-edit-fixture.cjs'),{publicStudio}=require('./studio-config.cjs');

test('style illustrations follow selection on desktop and touch without modifying or generating artwork',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'style-preview-')),id='11111111-2222-4333-8444-555555555555',folder=path.join(root,id);
 const fixture=await makeFixture(folder,id),photos=['piaget-rose.jpg','jewelry-wearing.jpg','watches-collection.jpg'].map(name=>fs.readFileSync(path.join(__dirname,'visual-references',name)));
 fixture.state.inputs=[];for(const [i,photo]of photos.entries()){const file=`input-${i+1}.jpg`,meta=await require('sharp')(photo).metadata();fs.writeFileSync(path.join(folder,file),photo);fixture.state.inputs.push({file,name:'已有商品'+(i+1)+'.jpg',width:meta.width,height:meta.height,bytes:photo.length});}fixture.save(folder,fixture.state);
 const stateBefore=fs.readFileSync(path.join(folder,'state.json'),'utf8');
 const child=spawn(process.execPath,['--require','./test-network-guard.cjs','server.cjs'],{cwd:__dirname,windowsHide:true,env:{...process.env,PLANNER_PORT:'0',PLANNER_OUTPUT_DIR:root},stdio:['ignore','pipe','pipe']});let browser;
 try{
  const address=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Server timeout')),10000);child.stdout.on('data',b=>{const m=b.toString().match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0]);}});child.once('error',reject);});
  browser=await chromium.launch({channel:'chrome',headless:true});const errors=[];let writes=0;
  const proof=path.join(__dirname,'output/style-preview-proof');fs.mkdirSync(proof,{recursive:true});
  const settled=p=>p.waitForFunction(()=>!document.getAnimations().some(a=>a.effect?.getTiming().iterations!==Infinity));
  const photosReady=p=>p.waitForFunction(()=>document.querySelectorAll('.sample-photo-slot[data-image-state="loaded"]').length===7);
  const photoUrls=p=>p.locator('#style-preview-photos image').evaluateAll(ns=>ns.map(n=>n.getAttribute('href')));
  const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();page.setDefaultTimeout(10000);
  const guard=async p=>{p.on('pageerror',e=>errors.push(e.message));await p.route('**/*',r=>{if(r.request().method()!=='GET'){writes++;return r.abort();}return r.request().url().startsWith(address+'/')?r.continue():r.abort();});};
  await guard(page);await page.goto(address+'/?run='+id);await page.frameLocator('#frame').locator('#shop').waitFor();
  const artwork=await page.frameLocator('#frame').locator('#shop').innerHTML(),frame=await page.locator('#frame').getAttribute('src');
  await page.locator('[data-flow-target="2"]').click();assert(await page.locator('#style-preview-desktop #style-preview').isVisible());assert.equal(await page.locator('#preview-panel').isVisible(),false);
  await photosReady(page);const originalPhotos=await photoUrls(page);assert.equal(new Set(originalPhotos).size,3,'saved original images fill the preview');
  assert(await page.locator('#style-preview-photos image').evaluateAll(ns=>ns.every(n=>n.getAttribute('preserveAspectRatio')==='xMidYMid meet'&&getComputedStyle(n).filter==='none'&&getComputedStyle(n).opacity==='1')),'show complete unfiltered photos');
  const metrics=p=>p.locator('#style-preview').evaluate(n=>{
   const title=getComputedStyle(n.querySelector('.sample-title')),box=n=>{const r=n.getBBox();return {x:r.x,y:r.y,width:r.width,height:r.height};},photos=[...n.querySelectorAll('#style-preview-photos image')].map(box),text=[...n.querySelectorAll('.sample-hero-copy text,.sample-section-title')].filter(n=>n.textContent).map(box);
   const overlaps=(a,b)=>a.x<b.x+b.width&&a.x+a.width>b.x&&a.y<b.y+b.height&&a.y+a.height>b.y;
   return {layout:n.dataset.layout,base:getComputedStyle(n).getPropertyValue('--sample-base'),titleFont:title.fontFamily,titleWeight:title.fontWeight,titleSpacing:title.letterSpacing,photos,overlap:photos.some((r,i)=>photos.slice(i+1).some(p=>overlaps(r,p))||text.some(t=>overlaps(r,t))),overflow:[...photos,...text].some(r=>r.x<0||r.y<0||r.x+r.width>300||r.y+r.height>560)};
  });
  const looks=new Set(),fonts=new Set();
  for(const mode of require('./studio-copy.js').config({studio:publicStudio()}).studio.modes.filter(m=>!m.legacy)){
   await page.locator('#category-trigger').click();await page.getByRole('option',{name:mode.id==='general'?'通用设计':mode.name,exact:true}).click();
   const categoryLooks=new Set();
   for(const style of mode.styles){
    const before=await page.locator('.style-preview-phone').boundingBox();await page.getByRole('radio',{name:style.name,exact:true}).check();
    assert.equal(await page.locator('#style-preview-title').innerText(),style.name);assert.match(await page.locator('#style-preview-description').innerText(),/，/,'describe visible composition differences');
    const after=await page.locator('.style-preview-phone').boundingBox();assert(Math.abs(before.width-after.width)<1&&Math.abs(before.height-after.height)<1,'style changes keep handset size fixed');
    const data=await metrics(page);assert(data.base.trim().startsWith('#'));assert(!data.overlap,'text and original photos must not overlap: '+style.id);assert(!data.overflow,'composition stays inside handset: '+style.id);
    categoryLooks.add(JSON.stringify(data.photos));fonts.add([data.titleFont,data.titleWeight,data.titleSpacing].join('|'));
    if(!looks.has(data.layout)){await settled(page);await page.locator('#style-preview').screenshot({path:path.join(proof,'composition-'+data.layout+'.png')});}looks.add(data.layout);
   }
   assert.equal(categoryLooks.size,mode.styles.length,'each style in '+mode.id+' has a distinct photo composition');
  }
  assert(looks.size>=6,'selection changes actual photo composition, not only hidden placeholder shapes');
  assert(fonts.size>=4,'font family, weight and tracking visibly distinguish the compositions');
  assert.deepEqual(await photoUrls(page),originalPhotos,'style changes keep the same original photos');
  await page.locator('#category-trigger').click();await page.getByRole('option',{name:'珠宝饰品',exact:true}).click();await page.getByRole('radio',{name:'华丽光影',exact:true}).check();
  await page.locator('#shop-name').fill('风格预览店');assert.equal(await page.locator('#style-preview-shop').textContent(),'风格预览店');
  await page.locator('#style-options').scrollIntoViewIfNeeded();await settled(page);await page.screenshot({path:path.join(proof,'desktop-luxury.png')});
  await page.getByRole('radio',{name:'艺术陈列',exact:true}).check();await settled(page);await page.screenshot({path:path.join(proof,'desktop-gallery.png')});
  await page.getByRole('radio',{name:'自动搭配',exact:true}).check();assert.equal(await page.locator('#style-preview').getAttribute('data-style'),'auto');assert.match(await page.locator('#style-preview-description').innerText(),/根据商品/);
  await page.locator('[data-flow-target="3"]').click();assert.equal(await page.locator('#style-preview').isVisible(),false);assert(await page.locator('#preview-panel').isVisible());assert.equal(await page.locator('#frame').getAttribute('src'),frame);assert.equal(await page.frameLocator('#frame').locator('#shop').innerHTML(),artwork,'saved artwork is unchanged by theme exploration');

  const mobile=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true}),phone=await mobile.newPage();phone.setDefaultTimeout(10000);await guard(phone);await phone.goto(address+'/?run='+id);await phone.frameLocator('#frame').locator('#shop').waitFor();await phone.locator('[data-flow-target="2"]').tap();
  await photosReady(phone);
  const mobileLooks=new Set();
  for(const [category,names]of [['通用设计',['清爽简约','杂志风格','明亮活泼']],['珠宝饰品',['华丽光影','艺术陈列']],['箱包',['都市通勤']]]){
   await phone.locator('#category-trigger').tap();await phone.getByRole('option',{name:category,exact:true}).tap();
   for(const name of names){
    const card=phone.locator('.style-option').filter({has:phone.getByRole('radio',{name,exact:true})});await card.tap();
    const data=await metrics(phone);assert(!data.overlap&&!data.overflow,'mobile composition fits: '+name);mobileLooks.add(JSON.stringify(data.photos));
    assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    const handset=await phone.locator('.style-preview-phone').boundingBox(),choice=await card.boundingBox(),illustration=await phone.locator('#style-preview').boundingBox();
    assert(handset.y>=0&&handset.y+handset.height<=844&&choice.y>=illustration.y+illustration.height&&choice.y+choice.height<=844,'mobile comparison retains handset and selected card: '+name);
    await settled(phone);await phone.screenshot({path:path.join(proof,'mobile-'+data.layout+'.png')});
   }
  }
  assert.equal(mobileLooks.size,6);assert.deepEqual(await photoUrls(phone),originalPhotos,'touch theme changes retain the same original images');
  await phone.locator('#category-trigger').tap();await phone.getByRole('option',{name:'美妆洗护',exact:true}).tap();
  for(const [width,height] of [[320,640],[390,844],[768,600],[800,1024],[801,700],[1024,768],[844,390],[568,320]]){
   await phone.setViewportSize({width,height});await phone.locator('.style-option').last().scrollIntoViewIfNeeded();await phone.locator('.style-option').last().tap();
   assert.equal(await phone.locator('#style-preview').count(),1);
   assert.equal(await phone.locator('#style-preview').evaluate(n=>n.parentElement.id),width<=800?'style-preview-inline':'style-preview-desktop');
   assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   const view=await phone.locator('#style-preview').boundingBox(),nav=await phone.locator('.flow-nav').boundingBox();assert(view.y>=0&&view.y+view.height<=height,`selected style and preview are visible together at ${width} x ${height}`);
   if(height<500)await phone.screenshot({path:path.join(proof,`compact-${width}.png`)});
   if(width<=800)assert(view.y>=nav.y+nav.height-1,'sticky preview clears the step navigation: '+JSON.stringify({width,height,view,nav}));
  }
  await phone.setViewportSize({width:390,height:844});
  for(const [name,file]of [['色彩拼搭','mobile-pigment.png'],['清透日常','mobile-fresh.png']]){
   const card=phone.locator('.style-option').filter({has:phone.getByRole('radio',{name,exact:true})});await card.tap();await settled(phone);
   const choice=await card.boundingBox(),illustration=await phone.locator('#style-preview').boundingBox();assert(choice.y>=illustration.y+illustration.height&&choice.y+choice.height<=844,'touch selection keeps the chosen card and photos visible');
   const data=await metrics(phone);assert(!data.overlap&&!data.overflow,'mobile composition fits without overlap');
   await phone.screenshot({path:path.join(proof,file)});
  }
  await phone.emulateMedia({reducedMotion:'reduce'});await phone.getByRole('radio',{name:'自动搭配',exact:true}).check();assert.equal(await phone.locator('#style-preview').evaluate(n=>n.getAnimations({subtree:true}).length),0);
  await phone.locator('#direction-back').tap();await phone.locator('#images-next').tap();assert.equal(await phone.locator('#style-preview').getAttribute('data-style'),'auto');
  // Newly selected local files stay on the device; six, one and zero uploads
  // must all replace the previous work without leaving stale image URLs.
  await phone.locator('#new-project').tap();assert.equal(await phone.locator('#style-preview-photos image').count(),0);
  const uploads=Array.from({length:6},(_,i)=>({name:`上传${i+1}.jpg`,mimeType:'image/jpeg',buffer:photos[i%photos.length]}));
  await phone.locator('#screenshot').setInputFiles(uploads);await phone.waitForFunction(()=>document.querySelectorAll('.input-item').length===6);await phone.locator('#images-next').tap();await photosReady(phone);
  const localPhotos=await photoUrls(phone);assert.equal(new Set(localPhotos).size,6);assert(localPhotos.every(url=>url.startsWith('blob:')));
  await phone.getByRole('radio',{name:'清爽简约',exact:true}).check();assert.deepEqual(await photoUrls(phone),localPhotos);
  await phone.locator('#direction-back').tap();await phone.getByRole('button',{name:'移除 上传1.jpg',exact:true}).tap();await phone.locator('#images-next').tap();await photosReady(phone);assert(!(await photoUrls(phone)).includes(localPhotos[0]),'removed photo is not retained by the illustrative preview');
  await phone.locator('#direction-back').tap();await phone.locator('#clear-images').tap();assert.equal(await phone.locator('#style-preview-photos image').count(),0);assert.equal(await phone.locator('#style-preview').getAttribute('data-has-images'),'false');
  await phone.locator('#screenshot').setInputFiles(uploads[0]);await phone.waitForFunction(()=>document.querySelectorAll('.input-item').length===1);await phone.locator('#images-next').tap();await photosReady(phone);assert.equal(new Set(await photoUrls(phone)).size,1);
  // A missing saved source gets a readable fallback and can be replaced.
  await phone.route('**/input-1.jpg',r=>r.fulfill({status:404,body:'missing fixture'}));await phone.goto(address+'/?run='+id);await phone.frameLocator('#frame').locator('#shop').waitFor();await phone.locator('[data-flow-target="2"]').tap();await phone.waitForFunction(()=>document.querySelector('.sample-photo-slot[data-image-state="error"]'));
  assert.match(await phone.locator('#style-preview-image-note').textContent(),/部分图片打不开/);assert(await phone.locator('.sample-photo-slot[data-image-state="error"] image').evaluateAll(ns=>ns.every(n=>getComputedStyle(n).opacity==='0')));
  await phone.locator('#direction-back').tap();await phone.getByRole('button',{name:'移除 已有商品1.jpg',exact:true}).tap();await phone.locator('#images-next').tap();await photosReady(phone);assert.doesNotMatch(await phone.locator('#style-preview-image-note').textContent(),/打不开/);
  assert.deepEqual(errors,[]);assert.equal(writes,0);assert.equal(fs.readFileSync(path.join(folder,'state.json'),'utf8'),stateBefore);
 }finally{if(browser)await browser.close();if(child.exitCode===null){child.kill();await once(child,'exit');}if(!path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe cleanup');fs.rmSync(root,{recursive:true,force:true});}
});
