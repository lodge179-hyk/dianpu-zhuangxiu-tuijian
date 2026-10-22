require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),sharp=require('sharp');
const {chromium}=require('playwright-core');
const {renderPage}=require('../a9-component-library/lib/index.cjs');
const {enhancePreview}=require('./preview.cjs');
test('preview shows pending shimmer, fills images in place, supports carousel and respects pause/reduced motion',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.clock.install();
  const ids=['one','two','three','scene'],plan={assets:ids.map(id=>({id}))};
  const html=renderPage({modules:[
   {id:'hero',type:'carousel.small',content:{images:ids.slice(0,3).map(id=>({src:`assets/${id}.png`}))},options:{}},
   {id:'scene',type:'poster.single',content:{images:[{src:'assets/scene.png'}]},options:{}},
  ]}).html;
  const state={id:'preview-test',plan,filledAssets:[],status:'generating'};
  const color=await sharp({create:{width:120,height:80,channels:3,background:'#e9c9a1'}}).png().toBuffer();
  await page.route('http://preview.test/**',route=>route.fulfill(route.request().resourceType()==='image'?{body:color,contentType:'image/png'}:{body:enhancePreview(html,state),contentType:'text/html'}));
  await page.goto('http://preview.test/');
  assert.equal(await page.locator('.preview-slot').count(),4);assert.equal(await page.locator('.preview-slot.loaded').count(),0);
  assert.equal(await page.locator('.preview-skeleton').first().evaluate(e=>getComputedStyle(e).animationName),'preview-shimmer');
  assert.equal(await page.locator('#hero').evaluate(e=>e.getBoundingClientRect().height),160.984375);
  assert.equal(await page.locator('.preview-carousel-controls,.slide-dot').count(),0);
  assert.equal(await page.locator('#hero .carousel-dot').count(),3);
  assert.equal(await page.locator('#hero .carousel-dot.is-active').getAttribute('data-carousel-dot'),'0');
  await page.evaluate(async()=>{
   window.originalHero=document.querySelector('#hero');
   await storefrontPreview.update({id:'preview-test',active:true,filledAssets:['one','two'],versions:{one:1,two:1}});
  });
  assert.equal(await page.locator('.preview-slot.loaded').count(),2);
  assert.equal(await page.evaluate(()=>window.originalHero===document.querySelector('#hero')),true);
  await page.locator('#hero').focus();await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('[data-asset-id=two]').isVisible(),true);
  assert.equal(await page.locator('#hero .carousel-dot.is-active').getAttribute('data-carousel-dot'),'1');
  assert.equal(await page.locator('#hero .carousel-pagination').getAttribute('aria-label'),'第2张，共3张');
  await page.locator('#hero').focus();await page.keyboard.press('ArrowLeft');
  assert.equal(await page.locator('[data-asset-id=one]').isVisible(),true);
  await page.evaluate(()=>storefrontPreview.update({id:'preview-test',active:false,failed:true,filledAssets:['one','two'],versions:{one:1,two:1}}));
  assert.equal(await page.locator('[data-asset-id=scene]').getAttribute('aria-busy'),'false');
  assert.equal(await page.locator('.preview-skeleton').last().evaluate(e=>getComputedStyle(e).animationName),'none');
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.evaluate(()=>storefrontPreview.update({id:'preview-test',active:true,filledAssets:['one','two'],versions:{one:1,two:1}}));
  assert.equal(await page.locator('.preview-skeleton').last().evaluate(e=>getComputedStyle(e).animationName),'none');
  await page.evaluate(()=>storefrontPreview.update({id:'preview-test',active:false,filledAssets:['one','two','three','scene'],versions:{one:2,two:1,three:1,scene:1}}));
  assert.equal(await page.locator('.preview-slot.loaded').count(),4);
  assert.match(await page.locator('[data-asset-id=one] img').getAttribute('src'),/\?v=2$/);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.evaluate(()=>document.activeElement.blur());await page.mouse.move(700,650);
  await page.clock.runFor(5000);
  assert.equal(await page.locator('[data-asset-id=two]').isVisible(),true);
  await page.locator('#hero').dispatchEvent('pointerdown',{clientX:400,clientY:80});
  await page.locator('#hero').dispatchEvent('pointerup',{clientX:200,clientY:83});
  assert.equal(await page.locator('[data-asset-id=three]').isVisible(),true);
  const offline=await browser.newPage();
  await offline.route('http://static.test/**',route=>route.fulfill(route.request().resourceType()==='image'?{body:color,contentType:'image/png'}:{body:enhancePreview(html,{...state,filledAssets:ids,status:'ready'}),contentType:'text/html'}));
  await offline.goto('http://static.test/?static');await offline.evaluate(()=>window.experimentReady);
  assert.equal(await offline.locator('.preview-carousel-controls').count(),0);
  assert.equal(await offline.locator('[data-asset-id=one]').isVisible(),true);
  assert.equal(await offline.locator('[data-asset-id=two]').isVisible(),false);
  await offline.route('http://plain.test/**',route=>route.fulfill(route.request().resourceType()==='image'?{body:color,contentType:'image/png'}:{body:html,contentType:'text/html'}));
  await offline.goto('http://plain.test/');await offline.evaluate(()=>window.experimentReady);
  assert.equal(await offline.locator('[data-carousel-slide="0"]').isVisible(),true);
  assert.equal(await offline.locator('[data-carousel-slide="1"]').isVisible(),false);
  assert.equal(await offline.locator('[data-carousel-slide="2"]').isVisible(),false);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});

test('independent preview resumes visible shimmer after a paused task and does not overlay autoplay controls',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage();await page.clock.install();let status='ready',reads=0;
  const plan={assets:[{id:'pending'}]},state={id:'resume-test',plan,status:'ready',filledAssets:[],batches:[]};
  const html=renderPage({modules:[{id:'poster',type:'poster.single',content:{images:[{src:'assets/pending.png'}]},options:{}}]}).html;
  await page.route('http://resume.test/**',route=>{
   if(route.request().url().includes('/api/')){reads++;return route.fulfill({json:{...state,status}});}
   if(route.request().resourceType()==='image')return route.fulfill({status:404});
   return route.fulfill({body:enhancePreview(html,state),contentType:'text/html',headers:{'Content-Security-Policy':"default-src 'none'; img-src 'self' data:; connect-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"}});
  });
  await page.goto('http://resume.test/');const skeleton=page.locator('.preview-skeleton');
  assert.equal(await skeleton.evaluate(e=>getComputedStyle(e).animationName),'none');
  status='generating';await page.clock.runFor(4100);await page.waitForFunction(()=>!document.documentElement.classList.contains('preview-paused'));
  const before=await skeleton.screenshot({animations:'allow'});await page.clock.runFor(650);const after=await skeleton.screenshot({animations:'allow'});
  assert.notDeepEqual(before,after,'shimmer pixels must visibly change, not just have an animation name');
  status='ready';await page.clock.runFor(4100);await page.waitForFunction(()=>document.documentElement.classList.contains('preview-paused'));assert.ok(reads>=2);
  assert.equal(await page.locator('.preview-carousel-controls').count(),0);
 }finally{await browser.close();}
});

test('downloaded file preview autoplays without floating controls or network access',async()=>{
 const fs=require('fs'),os=require('os'),path=require('path'),{pathToFileURL}=require('url');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'store-preview-offline-'));
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const ids=['one','two'],plan={assets:ids.map(id=>({id}))};fs.mkdirSync(path.join(dir,'assets'));
  for(const id of ids)await sharp({create:{width:120,height:40,channels:3,background:id==='one'?'#e9c9a1':'#536d68'}}).png().toFile(path.join(dir,'assets',id+'.png'));
  const html=renderPage({modules:[{id:'hero',type:'carousel.small',content:{images:ids.map(id=>({src:`assets/${id}.png`}))},options:{}}]}).html;
  fs.writeFileSync(path.join(dir,'index.html'),enhancePreview(html,{id:'offline',plan,filledAssets:ids,status:'ready'}));
  const page=await browser.newPage(),network=[];page.on('request',r=>{if(/^https?:/.test(r.url()))network.push(r.url());});await page.clock.install();
  await page.goto(pathToFileURL(path.join(dir,'index.html')).href);await page.evaluate(()=>window.experimentReady);
  assert.equal(await page.locator('.preview-carousel-controls,.slide-dot').count(),0);assert.equal(await page.locator('[data-asset-id=one]').isVisible(),true);
  await page.locator('#hero').hover();await page.locator('#hero').focus();await page.clock.runFor(5000);
  assert.equal(await page.locator('[data-asset-id=two]').isVisible(),true);assert.deepEqual(network,[]);
 }finally{await browser.close();if(!path.resolve(dir).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe cleanup');fs.rmSync(dir,{recursive:true,force:true});}
});

test('carousel moves two panels horizontally, wraps smoothly and settles rapid input without stale slides',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage(),ids=['one','two','three'];
  const html=renderPage({modules:[{id:'hero',type:'carousel.small',content:{images:ids.map(id=>({src:`assets/${id}.png`}))},options:{}}]}).html;
  const color=await sharp({create:{width:120,height:40,channels:3,background:'#98b4a7'}}).png().toBuffer();
  await page.route('http://slide.test/**',route=>route.fulfill(route.request().resourceType()==='image'?{body:color,contentType:'image/png'}:{body:enhancePreview(html,{id:'slide',plan:{assets:ids.map(id=>({id}))},filledAssets:ids,status:'ready'}),contentType:'text/html'}));
  await page.goto('http://slide.test/?offline');await page.evaluate(()=>window.experimentReady);
  await page.locator('#hero').focus();await page.keyboard.press('ArrowRight');
  const midway=await page.evaluate(()=>{
   const slides=[...document.querySelectorAll('.preview-slot')];
   for(const el of slides)for(const a of el.getAnimations()){a.pause();a.currentTime=280;}
   return slides.slice(0,2).map(el=>new DOMMatrix(getComputedStyle(el).transform).m41);
  });
  assert.ok(midway[0]<0&&midway[0]>-483);assert.ok(midway[1]>0&&midway[1]<483,'incoming panel must travel, not jump to final position');
  await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('[data-asset-id=one]').getAttribute('aria-hidden'),'false');
  await page.evaluate(()=>document.querySelectorAll('.preview-slot').forEach(el=>el.getAnimations().forEach(a=>a.finish())));
  await page.waitForFunction(()=>[...document.querySelectorAll('.preview-slot')].filter(el=>!el.hidden).length===1);
  assert.equal(await page.locator('[data-asset-id=one]').isVisible(),true);
  await page.keyboard.press('ArrowLeft');await page.emulateMedia({reducedMotion:'reduce'});
  await page.waitForFunction(()=>[...document.querySelectorAll('.preview-slot')].every(el=>el.getAnimations().length===0));
  assert.equal(await page.locator('[data-asset-id=three]').isVisible(),true);assert.equal(await page.locator('.preview-carousel-controls').count(),0);
 }finally{await browser.close();}
});
