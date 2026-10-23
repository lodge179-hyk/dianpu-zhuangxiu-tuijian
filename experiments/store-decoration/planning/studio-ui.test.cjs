require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os');
const {spawn}=require('child_process'),{once}=require('events'),{chromium}=require('playwright-core');
const {makeFixture}=require('./local-edit-fixture.cjs');

test('guided creation, saved works and mobile layouts retain inputs and never generate in UI verification',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-flow-')),id='11111111-2222-4333-8444-555555555555';
 const fixture=await makeFixture(path.join(root,id),id),photo=fs.readFileSync(path.join(__dirname,'visual-references','studio-bags-page.png'));
 const savedProfile=require('./visual-profile.cjs').createVisualProfile('jewelry',{styleId:'soft-gold',preserveProducts:true});
 const ready={...fixture.state,inputs:[{file:'input-1.png',name:'已保存商品.png',width:1550,height:1678,bytes:photo.length}],generationMode:'jewelry',visualProfile:savedProfile};
 fs.writeFileSync(path.join(root,id,'input-1.png'),photo);fixture.save(path.join(root,id),ready);
 const child=spawn(process.execPath,['--require','./test-network-guard.cjs','server.cjs'],{cwd:__dirname,windowsHide:true,env:{...process.env,PLANNER_PORT:'0',PLANNER_OUTPUT_DIR:root,DASHSCOPE_API_KEY:'',ARK_API_KEY:''},stdio:['ignore','pipe','pipe']});let browser;
 try{
  const address=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('UI server timeout')),10000);child.stdout.on('data',b=>{const m=b.toString().match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0]);}});child.once('error',reject);});
  browser=await chromium.launch({channel:'chrome',headless:true});
  const context=await browser.newContext({viewport:{width:1440,height:1000},locale:'zh-CN'}),page=await context.newPage(),errors=[],requests=[];
  page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>r.request().url().startsWith(address+'/')&&r.request().method()==='GET'?r.continue():r.abort());
  await page.route('**/api/config',async r=>{const response=await r.fetch();await r.fulfill({json:{...await response.json(),configured:true}});});
  const proof=path.join(__dirname,'output','flow-proof');fs.mkdirSync(proof,{recursive:true});
  const settled=()=>page.waitForFunction(()=>!document.getAnimations().some(a=>a.effect?.getTiming().iterations!==Infinity));
  const step=async n=>assert.equal(await page.locator('body').getAttribute('data-flow-step'),String(n));
  const overflow=async p=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no horizontal page overflow');
  await page.goto(address);await page.waitForFunction(()=>document.querySelectorAll('[name=module]').length===6);
  await step(1);assert.equal(await page.locator('#flow-direction').isVisible(),false);assert.equal(await page.locator('.brand-caption,#page-outline').count(),0);
  assert.equal(await page.locator('#recent-runs .disclosure-chevron').count(),0);assert(await page.locator('.header-actions #recent-runs').isVisible());
  await page.locator('#images-next').click();assert.match(await page.locator('#upload-errors').innerText(),/上传至少一张/);await step(1);
  await page.locator('#screenshot').setInputFiles({name:'商品.png',mimeType:'image/png',buffer:photo});await page.waitForFunction(()=>document.querySelectorAll('.input-item').length===1);
  assert.equal(await page.locator('#upload-errors').isVisible(),false);await page.screenshot({path:path.join(proof,'desktop-images.png'),fullPage:true});
  await page.locator('#images-next').click();await step(2);assert.equal(await page.locator('#category-value').innerText(),'通用设计');assert.match(await page.locator('#category-hint').innerText(),/可直接使用/);
  assert.equal(await page.locator('#shop-name').isVisible(),true,'key preferences are visible even when the default category is kept');
  assert(await page.locator('#creation-summary').isVisible());assert.match(await page.locator('#product-presentation-hint').innerText(),/创意示意/);
  assert.equal(await page.locator('.style-palette').count(),4);assert.equal(await page.locator('.style-palette i').count(),9);
  await page.getByRole('radio',{name:'AI 推荐',exact:true}).focus();await page.keyboard.press('ArrowRight');
  assert(await page.locator('[name=style][value=clean]').isChecked());assert.match(await page.locator('#creation-summary').innerText(),/清爽品牌/);
  await page.locator('#category-trigger').click();await page.getByRole('option',{name:'珠宝饰品',exact:true}).click();
  await page.locator('#shop-name').waitFor({state:'visible'});assert.equal(await page.locator('#design-preferences').getAttribute('data-expanded'),'true','choosing a category reveals preferences');await page.locator('[name=style][value=soft-gold]').check();await page.locator('#shop-name').fill('测试店铺');await page.locator('#preserve-products').check();
  assert.match(await page.locator('#product-presentation-hint').innerText(),/保留外观/);assert.match(await page.locator('#creation-summary').innerText(),/珠宝饰品 · 淡雅黑金 · 保留原商品/);
  await page.locator('#design-preferences > summary').click();await page.locator('#shop-name').waitFor({state:'hidden'});
  await page.locator('#category-trigger').focus();await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');await page.locator('#shop-name').waitFor({state:'visible'});assert.equal(await page.locator('#shop-name').inputValue(),'测试店铺');assert(await page.locator('[name=style][value=soft-gold]').isChecked(),'reselecting the category retains the chosen style');assert(await page.locator('#preserve-products').isChecked());
  await page.locator('#module-settings > summary').click();await page.locator('[name=module][value=navigation]').check();
  await page.locator('#direction-back').click();await step(1);assert.equal(await page.locator('.input-item').count(),1);
  await page.locator('#images-next').click();await step(2);assert.equal(await page.locator('#shop-name').inputValue(),'测试店铺');assert(await page.locator('[name=style][value=soft-gold]').isChecked());assert(await page.locator('[name=module][value=navigation]').isChecked());
  await settled();await page.screenshot({path:path.join(proof,'desktop-direction.png'),fullPage:true});
  let response={id,status:'needs-input',workflow:{stage:'needs-input',label:'请补充清晰图片'},inputs:[],filledAssets:[],batches:[]};
  await page.route('**/api/plan',r=>{requests.push(r.request().postDataJSON());return r.fulfill({status:202,json:response});});
  await page.locator('#plan').click();await page.waitForFunction(()=>document.querySelector('body').dataset.flowStep==='1'&&!document.querySelector('#images-next').disabled);
  assert.equal(requests.length,1);assert.equal(requests[0].generationMode,'jewelry');assert.equal(requests[0].options.shopName,'测试店铺');assert.equal(requests[0].options.preserveProducts,true);assert.equal(requests[0].options.styleId,'soft-gold');assert.equal(requests[0].images.length,1);assert.match(await page.locator('#upload-errors').innerText(),/补充/);
  await page.locator('#clear-images').click();assert.equal(await page.locator('.input-item').count(),0);assert(await page.locator('[data-flow-target="2"]').isDisabled());
  await page.locator('#screenshot').setInputFiles({name:'替换.png',mimeType:'image/png',buffer:photo});await page.waitForFunction(()=>document.querySelectorAll('.input-item').length===1);
  await page.locator('#recent-runs').click();await page.locator('#recent-options [role=option]').first().click();await page.waitForFunction(()=>document.querySelector('#result-badge').textContent==='已完成');await step(3);
  assert.equal(await page.locator('#progress').isVisible(),false);assert.equal(await page.locator('#studio-form').isVisible(),false);
  await page.frameLocator('#frame').locator('#shop').waitFor();await page.waitForFunction(()=>document.querySelector('#preview-stage').offsetHeight>100);
  const canvas=await page.locator('#preview-canvas').evaluate(n=>({width:n.clientWidth,scrollWidth:n.scrollWidth,overflow:getComputedStyle(n).overscrollBehaviorY}));assert.equal(canvas.width,canvas.scrollWidth);assert.equal(canvas.overflow,'auto');
  assert(await page.frameLocator('#frame').locator('html').evaluate(n=>n.scrollHeight<=n.clientHeight),'iframe does not introduce another vertical scroll range');
  const actions=await page.locator('#download-actions>button').evaluateAll(ns=>ns.map(n=>({width:n.getBoundingClientRect().width,top:n.getBoundingClientRect().top})));assert(Math.abs(actions[0].width-actions[1].width)<1,'equal action widths allow subpixel grid rounding');assert.equal(actions[0].top,actions[1].top);
  await page.screenshot({path:path.join(proof,'desktop-preview.png'),fullPage:true});
  await page.locator('[data-flow-target="2"]').click();await step(2);assert.equal(await page.locator('.input-item').count(),1);assert(await page.locator('[name=style][value=soft-gold]').isChecked());assert(await page.locator('#shop-name').isVisible(),'returning from a saved work also exposes the current direction');
  await page.locator('[data-flow-target="3"]').click();await step(3);assert.equal(requests.length,1,'step navigation never submits');
  const downloaded=[];await page.route('**/api/runs/'+id+'/download/*',r=>{const kind=r.request().url().split('/').at(-1);downloaded.push(kind);return r.fulfill({json:{url:'/offline-download/'+kind}});});
  await page.route('**/offline-download/*',r=>r.fulfill({body:'offline fixture',headers:{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="fixture"'}}));
  for(const button of ['download','download-png']){await page.locator('#download-resources').click();await Promise.all([page.waitForEvent('download'),page.locator('#'+button).click()]);await page.waitForFunction(()=>!document.querySelector('#download-resources').disabled);}
  assert.deepEqual(downloaded,['materials.zip','shop.png']);
  // Existing saved image recovery remains available; no real generation endpoint is allowed.
  const stopped={...ready,filledAssets:[],generationFailure:{batchId:'batch-a',kind:'crop'},generationError:'离线裁剪中断',workflow:{stage:'generation-failed'}};let recovered=false;
  await page.route('**/api/runs/'+id,r=>r.fulfill({json:recovered?ready:stopped}));
  await page.route('**/api/runs/'+id+'/recover-images',r=>{recovered=true;return r.fulfill({status:202,json:{...stopped,status:'generating',workflow:{stage:'cropping'}}});});
  await page.reload();await page.getByRole('button',{name:'恢复已有图片',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#progress').dataset.running==='true');assert(await page.locator('#progress').isVisible());await page.waitForFunction(()=>document.querySelector('#result-badge').textContent==='已完成');assert.equal(await page.locator('#progress').isVisible(),false);
  // Real mobile viewport + touch input, not only a narrow desktop window.
  const mobile=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1}),phone=await mobile.newPage();phone.setDefaultTimeout(10000);phone.on('pageerror',e=>errors.push(e.message));
  let mobileWrites=0;await phone.route('**/*',r=>{if(r.request().method()!=='GET'){mobileWrites++;return r.abort();}return r.request().url().startsWith(address+'/')?r.continue():r.abort();});
  await phone.goto(address+'/?run='+id);await phone.waitForFunction(()=>document.querySelector('#result-badge').textContent==='已完成');await phone.frameLocator('#frame').locator('#shop').waitFor();
  for(const width of [320,390,768,1024]){await phone.setViewportSize({width,height:844});await overflow(phone);assert.equal(await phone.locator('#preview-canvas').evaluate(n=>n.scrollWidth<=n.clientWidth),true);}
  await phone.setViewportSize({width:390,height:844});assert.equal(await phone.locator('#preview-canvas').evaluate(n=>getComputedStyle(n).overflowY),'auto');
  await phone.screenshot({path:path.join(proof,'mobile-preview.png'),fullPage:true});
  const cdp=await mobile.newCDPSession(phone);
  async function touch(x,y,dx,dy){await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});for(let i=1;i<=8;i++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+dx*i/8,y:y+dy*i/8}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});}
  await phone.emulateMedia({reducedMotion:'reduce'});
  const hero=phone.frameLocator('#frame').locator('#hero');await hero.scrollIntoViewIfNeeded();const box=await hero.boundingBox();
  const before=await hero.locator('.carousel-dot.is-active').getAttribute('data-carousel-dot');await touch(box.x+box.width*.8,box.y+box.height/2,-140,0);
  assert.notEqual(await hero.locator('.carousel-dot.is-active').getAttribute('data-carousel-dot'),before,'touch horizontal swipe crosses the scaled iframe');
  await phone.evaluate(()=>window.scrollTo(0,0));await phone.waitForFunction(()=>scrollY===0);const verticalBox=await hero.boundingBox();
  await touch(verticalBox.x+verticalBox.width/2,verticalBox.y+verticalBox.height/2,0,-100);await phone.waitForFunction(()=>scrollY>15||document.querySelector('#preview-canvas').scrollTop>15);
  // Reaching the framed preview's edge must hand scrolling back to the page.
  await phone.locator('#preview-canvas').evaluate(n=>n.scrollTop=n.scrollHeight);await phone.evaluate(()=>window.scrollTo(0,0));
  const canvasBox=await phone.locator('#preview-canvas').boundingBox();await touch(canvasBox.x+canvasBox.width/2,canvasBox.y+Math.min(150,canvasBox.height/2),0,-100);await phone.waitForFunction(()=>scrollY>15);
  await phone.evaluate(()=>new Promise(resolve=>{let previous=scrollY,stable=0;function tick(){stable=scrollY===previous?stable+1:0;previous=scrollY;if(stable>=10)resolve();else requestAnimationFrame(tick);}tick();}));
  await phone.locator('#edit-toggle').tap();await phone.locator('#edit-panel').waitFor({state:'visible'});assert(await phone.locator('#edit-panel').isVisible());assert.equal(await phone.locator('.result-panel').isVisible(),false);
  assert.equal(await phone.locator('#edit-module-picker').getAttribute('data-expanded'),'true');await phone.locator('#edit-module-options button').nth(1).tap();await phone.locator('#edit-instruction').fill('手机上的调整草稿');await phone.waitForFunction(()=>!document.querySelector('#edit-module-picker').open);await phone.screenshot({path:path.join(proof,'mobile-edit.png'),fullPage:true});
  await phone.locator('#edit-close').tap();assert(await phone.locator('.result-panel').isVisible());await phone.locator('#edit-toggle').tap();assert.equal(await phone.locator('#edit-instruction').inputValue(),'手机上的调整草稿');await phone.locator('#edit-close').tap();
  await phone.locator('#download-resources').tap();await overflow(phone);assert(await phone.locator('#download-png').isVisible());await phone.locator('#resources-close').tap();
  await phone.locator('#credentials-open').tap();await phone.locator('#key-bailian').waitFor();await overflow(phone);assert(await phone.locator('#key-check-ark').isVisible());await phone.screenshot({path:path.join(proof,'mobile-keys.png'),fullPage:true});await phone.locator('#credentials-close').tap();
  await phone.locator('#recent-runs').tap();await phone.locator('#recent-options').waitFor({state:'visible'});await overflow(phone);await phone.locator('#recent-runs').tap();
  await phone.locator('#new-project').tap();await phone.waitForFunction(()=>document.querySelector('body').dataset.flowStep==='1');assert.equal(await phone.evaluate(()=>scrollY),0,'new work starts at the top rather than an old reading position');assert.equal(await phone.locator('.result-panel').isVisible(),false);await overflow(phone);await phone.screenshot({path:path.join(proof,'mobile-images.png'),fullPage:true});
  await phone.locator('#screenshot').setInputFiles({name:'手机商品.png',mimeType:'image/png',buffer:photo});await phone.waitForFunction(()=>document.querySelectorAll('.input-item').length===1);await phone.locator('#images-next').tap();assert(await phone.locator('#shop-name').isVisible());await phone.locator('#category-trigger').tap();await phone.getByRole('option',{name:'珠宝饰品',exact:true}).tap();await phone.locator('#shop-name').waitFor({state:'visible'});assert.equal(await phone.locator('#design-preferences').getAttribute('data-expanded'),'true','touch category selection reveals preferences');await phone.locator('#shop-name').fill('手机店铺');await phone.waitForFunction(()=>document.querySelector('#design-preferences > .disclosure-content').getAnimations().length===0);
  await phone.locator('.style-option').filter({has:phone.locator('[value=soft-gold]')}).tap();assert(await phone.locator('[name=style][value=soft-gold]').isChecked());await phone.locator('#preserve-products').check();assert.match(await phone.locator('#creation-summary').innerText(),/淡雅黑金 · 保留原商品/);
  for(const width of [320,390,768,1024]){await phone.setViewportSize({width,height:844});await overflow(phone);const cards=await phone.locator('.style-option').evaluateAll(ns=>ns.map(n=>({width:n.clientWidth,scroll:n.scrollWidth})));assert(cards.every(n=>n.scroll<=n.width),'style card text stays within each card');}
  await phone.setViewportSize({width:390,height:844});await phone.screenshot({path:path.join(proof,'mobile-direction.png'),fullPage:true});
  assert.equal(mobileWrites,0);assert.deepEqual(errors,[]);
 }finally{if(browser)await browser.close();if(child.exitCode===null){child.kill();await once(child,'exit');}if(!path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe cleanup');fs.rmSync(root,{recursive:true,force:true});}
});
