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
  assert.equal(await page.locator('.slide-dot').count(),3);
  await page.evaluate(async()=>{
   window.originalHero=document.querySelector('#hero');
   await storefrontPreview.update({id:'preview-test',active:true,filledAssets:['one','two'],versions:{one:1,two:1}});
  });
  assert.equal(await page.locator('.preview-slot.loaded').count(),2);
  assert.equal(await page.evaluate(()=>window.originalHero===document.querySelector('#hero')),true);
  await page.getByRole('button',{name:'下一张',exact:true}).click();
  assert.equal(await page.locator('[data-asset-id=two]').isVisible(),true);
  await page.locator('#hero').focus();await page.keyboard.press('ArrowLeft');
  assert.equal(await page.locator('[data-asset-id=one]').isVisible(),true);
  await page.getByRole('button',{name:'暂停轮播',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'播放轮播',exact:true}).count(),1);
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
  await page.getByRole('button',{name:'播放轮播',exact:true}).click();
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
