require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),sharp=require('sharp');
const {chromium}=require('playwright-core'),{renderPage}=require('../a9-component-library/lib/index.cjs'),{enhancePreview}=require('./preview.cjs');
async function fixture(page,{embedded=false}={}){
 const ids=['one','two','three','four','five'],images=ids.map(id=>({src:`assets/${id}.png`}));
 const modules=[...['small','medium','large'].map(size=>({id:size,type:'carousel.'+size,content:{images:images.slice(0,3)},options:{}})),
  {id:'posters',type:'poster.sliding',content:{images:images.slice(0,4)},options:{}},
  {id:'products',type:'showcase.sliding',content:{items:images.map((image,i)=>({image:image.src,title:'商品 '+i,price:'99'}))},options:{}},
  {id:'single',type:'poster.sliding',content:{images:images.slice(0,1)},options:{}}];
 const rendered=renderPage({modules});
 const html=enhancePreview(rendered.html,{id:'drag-test',plan:{assets:ids.map(id=>({id}))},filledAssets:ids,status:'ready'});
 const color=await sharp({create:{width:300,height:200,channels:3,background:'#d9e7df'}}).png().toBuffer();
 await page.route('http://drag.test/**',route=>{
  if(route.request().resourceType()==='image')return route.fulfill({body:color,contentType:'image/png'});
  if(route.request().url().endsWith('/host'))return route.fulfill({contentType:'text/html',body:`<!doctype html><style>body{margin:0}.phone{width:346px;height:620px;overflow:auto}iframe{width:483px;height:${rendered.height}px;border:0;transform:scale(.71636);transform-origin:0 0}</style><div class="phone"><iframe src="/shop"></iframe></div><script>window.selections=[];addEventListener('message',e=>{if(e.data.type==='storefront-select')selections.push(e.data);});</script>`});
  return route.fulfill({body:html,contentType:'text/html'});
 });
 await page.goto('http://drag.test/'+(embedded?'host':'shop'));
 const frame=embedded?page.frames().find(f=>f.url().endsWith('/shop')):page;
 await frame.evaluate(()=>window.experimentReady);return frame;
}
async function drag(page,element,delta){
 await element.scrollIntoViewIfNeeded();const box=await element.boundingBox(),x=box.x+box.width*.75,y=box.y+Math.min(65,box.height/2);
 await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+delta,y+2,{steps:8});return {x,y};
}
test('all carousel sizes follow the mouse, cancel safely, loop and keep autoplay paused during a hold',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:700,height:800}});await page.emulateMedia({reducedMotion:'reduce'});await fixture(page);
  for(const size of ['small','medium','large']){
   const section=page.locator('#'+size);await drag(page,section,-140);
   const offset=await section.locator('.preview-slot').first().evaluate(n=>new DOMMatrix(getComputedStyle(n).transform).m41);assert(Math.abs(offset+140)<2,'image must follow before releasing the pointer');
   await page.mouse.up();assert.equal(await section.locator('.carousel-dot.is-active').getAttribute('data-carousel-dot'),'1');
   await section.focus();await page.keyboard.press('ArrowLeft');await page.keyboard.press('ArrowLeft');assert.equal(await section.locator('.carousel-dot.is-active').getAttribute('data-carousel-dot'),'2');
   await drag(page,section,-140);await page.mouse.up();assert.equal(await section.locator('.carousel-dot.is-active').getAttribute('data-carousel-dot'),'0');
   await drag(page,section,-90);await section.dispatchEvent('pointercancel',{pointerId:1});await page.mouse.up();assert.equal(await section.locator('.carousel-dot.is-active').getAttribute('data-carousel-dot'),'0');
   assert.equal(await section.locator('.preview-slot:not([hidden])').count(),1);
  }
  const hero=page.locator('#small');await hero.scrollIntoViewIfNeeded();await page.emulateMedia({reducedMotion:'no-preference'});await page.clock.install();
  await drag(page,hero,-140);await page.clock.runFor(11000);assert.equal(await hero.locator('.carousel-dot.is-active').getAttribute('data-carousel-dot'),'0');
  await page.mouse.up();await page.clock.runFor(600);await page.waitForFunction(()=>document.querySelectorAll('#small .preview-slot:not([hidden])').length===1);
 }finally{await browser.close();}
});
test('sliding posters and products drag without scrollbars; scaled iframe drag never selects a module, but a tap does',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:800,height:850}});await page.emulateMedia({reducedMotion:'reduce'});const frame=await fixture(page,{embedded:true});
  await frame.evaluate(()=>storefrontPreview.setEditing({enabled:true,moduleId:null,assetId:null}));
  const hero=frame.locator('#small');const original=await hero.locator('.preview-slot').first().boundingBox();await drag(page,hero,-110);
  const shifted=await hero.locator('.preview-slot').first().boundingBox();assert(Math.abs(shifted.x-original.x+110)<3,'scaled preview must follow the actual pointer distance');await page.mouse.up();assert.equal(await page.evaluate(()=>selections.length),0);
  await hero.locator('.preview-slot:not([hidden])').click();await page.waitForFunction(()=>selections.length===1);
  for(const id of ['posters','products']){
   const section=frame.locator('#'+id);await drag(page,section,-130);assert(await section.evaluate(n=>n.scrollLeft)>50);await page.mouse.up();assert(await section.evaluate(n=>n.scrollLeft)>50);
   assert.equal(await section.evaluate(n=>getComputedStyle(n).scrollbarWidth),'none');assert.equal(await page.evaluate(()=>selections.length),1,'dragging must not select even in edit mode');
   const target=section.locator('.preview-slot').filter({visible:true}).first();await target.click();await page.waitForFunction(()=>selections.length===2);await page.evaluate(()=>selections.pop());
  }
  assert.equal(await frame.locator('#single').evaluate(n=>n.classList.contains('can-drag')),false);
  // Returning from local editing must reveal the exact slide / offscreen card.
  for(const id of ['posters','products']){
   const assetId=id==='posters'?'four':'five';
   await frame.evaluate(({id,assetId})=>storefrontPreview.reveal({moduleId:id,assetId}),{id,assetId});
   assert(await frame.locator('#'+id).evaluate((section,assetId)=>{const image=section.querySelector(`[data-asset-id="${assetId}"]`).getBoundingClientRect(),view=section.getBoundingClientRect();return image.left>=view.left-1&&image.right<=view.right+1;},assetId),'the selected last item is horizontally visible');
  }
  await frame.evaluate(()=>{storefrontPreview.setEditing({enabled:false});storefrontPreview.reveal({moduleId:'small',assetId:'three'});});
  assert.equal(await hero.locator('.carousel-dot.is-active').getAttribute('data-carousel-dot'),'2');
  await frame.evaluate(()=>storefrontPreview.setEditing({enabled:true,moduleId:'small',assetId:'one',reveal:false}));
  assert.equal(await hero.locator('.carousel-dot.is-active').getAttribute('data-carousel-dot'),'2','remembered selection must not change the currently visible slide');
  await frame.evaluate(()=>storefrontPreview.setEditing({enabled:true,moduleId:'small',assetId:'one',reveal:true}));
  assert.equal(await hero.locator('.carousel-dot.is-active').getAttribute('data-carousel-dot'),'0','an explicit new selection still reveals its image');
  assert.equal(await frame.evaluate(()=>scrollY),0,'revealing never scrolls the iframe document');
  const fs=require('node:fs'),path=require('node:path'),proof=path.join(__dirname,'output/drag-ui-proof');fs.mkdirSync(proof,{recursive:true});await page.screenshot({path:path.join(proof,'scaled-drag.png')});
 }finally{await browser.close();}
});
test('real touch input swipes carousel and product strip while vertical gestures continue page browsing',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:483,height:750},hasTouch:true});await page.emulateMedia({reducedMotion:'reduce'});await fixture(page);
  const cdp=await page.context().newCDPSession(page);
  async function touch(x,y,dx,dy){
   await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
   for(let i=1;i<=8;i++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+dx*i/8,y:y+dy*i/8}]});
   await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  }
  await touch(360,80,-180,0);assert.equal(await page.locator('#small .carousel-dot.is-active').getAttribute('data-carousel-dot'),'1');
  await touch(220,130,0,-100);await page.waitForFunction(()=>scrollY>20);assert.equal(await page.locator('#small .carousel-dot.is-active').getAttribute('data-carousel-dot'),'1');
  const products=page.locator('#products');await products.scrollIntoViewIfNeeded();const box=await products.boundingBox();await touch(360,box.y+50,-180,0);assert(await products.evaluate(n=>n.scrollLeft)>80);
 }finally{await browser.close();}
});
