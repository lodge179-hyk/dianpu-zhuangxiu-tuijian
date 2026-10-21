// Browser interaction tests use local UI and intercepted plan requests only.
// No planner/image provider is contacted and no generated shop is evaluated.
require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os');
const {spawn}=require('child_process'),{once}=require('events'),{chromium}=require('playwright-core');
test('desktop and mobile studio explain input, preserve selections, and replace uploads, restore saved images and submit each chosen contract once',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-ui-'));
 const child=spawn(process.execPath,['--require','./test-network-guard.cjs','server.cjs'],{cwd:__dirname,windowsHide:true,env:{...process.env,PLANNER_PORT:'0',PLANNER_OUTPUT_DIR:root,DASHSCOPE_API_KEY:'',ARK_API_KEY:''},stdio:['ignore','pipe','pipe']});
 let browser;
 try{
  const address=await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('UI server timeout')),10000);child.stdout.on('data',b=>{const m=b.toString().match(/http:\/\/127.0.0.1:\d+/);if(m){clearTimeout(timeout);resolve(m[0]);}});child.once('error',reject);});
  browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:1050},locale:'zh-CN'}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/config',async route=>{const response=await route.fetch();const config=await response.json();await route.fulfill({json:{...config,configured:true}});});
  let submitted=[];const id='11111111-1111-1111-1111-111111111111';
  await page.route('**/api/plan',async route=>{submitted.push(route.request().postDataJSON());await route.fulfill({status:202,json:{id,status:'needs-input',createdAt:new Date().toISOString(),workflow:{stage:'needs-input',label:'离线交互测试：请求已截获，未调用模型。'},filledAssets:[],batches:[]}});});
  await page.goto(address);await page.waitForFunction(()=>document.querySelectorAll('[name=module]').length===6);
  assert.equal(await page.locator('#cost-note,#budget-status').count(),0);assert.equal(await page.getByText('设计你的店铺',{exact:true}).count(),0);
  await page.locator('#category-trigger').click();assert.equal(await page.getByRole('option',{name:'香氛',exact:true}).count(),0);assert.equal(await page.locator('#category-options [role=option]').count(),10);await page.keyboard.press('Escape');
  assert.equal(await page.locator('[name=module]:checked').count(),2);assert.equal(await page.locator('[name=module][value=signboard]').isDisabled(),true);
  await page.locator('#plan').click();assert.match(await page.locator('#form-error').innerText(),/上传至少一张/);assert.equal(submitted.length,0);
  await page.locator('#category-trigger').click();await page.getByRole('option',{name:'珠宝饰品',exact:true}).click();assert.equal(await page.locator('[name=style]').count(),4);await page.locator('[name=style][value=soft-gold]').check();
  const photo=fs.readFileSync(path.join(__dirname,'visual-references','studio-bags-page.png'));
  const drop=await page.evaluateHandle(base64=>{const data=new DataTransfer();data.items.add(new File([Uint8Array.from(atob(base64),c=>c.charCodeAt(0))],'商品.png',{type:'image/png'}));return data;},photo.toString('base64'));
  await page.locator('#upload-surface').dispatchEvent('drop',{dataTransfer:drop});await page.waitForFunction(()=>document.querySelectorAll('.input-item').length===1);assert.match(await page.locator('#input-count').innerText(),/1 \/ 6 张/);
  await page.getByRole('button',{name:'查看 商品.png',exact:true}).click();assert.equal(await page.locator('#image-viewer').isVisible(),true);await page.keyboard.press('Escape');assert.equal(await page.locator('#image-viewer').isVisible(),false);assert.equal(await page.getByRole('button',{name:'查看 商品.png',exact:true}).evaluate(e=>e===document.activeElement),true);
  await page.locator('#module-settings > summary').click();await page.locator('[name=module][value=navigation]').check();await page.locator('[name=module][value=navigation]').uncheck();await page.locator('#preserve-products').check();await page.locator('#shop-name').fill('测试店铺');
  await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/plan')&&r.status()===202),page.locator('#plan').click()]);await page.waitForFunction(()=>document.querySelector('#result-badge').textContent==='需要补图'&&!document.querySelector('#plan').disabled);
  assert.equal(submitted.length,1);assert.equal(submitted[0].generationMode,'jewelry');assert.equal(submitted[0].options.styleId,'soft-gold');assert.equal(submitted[0].options.preserveProducts,true);assert.equal(submitted[0].options.modules.includes('navigation'),false);assert.equal(submitted[0].images.length,1);
  await page.locator('#clear-images').click();assert.equal(await page.locator('.input-item').count(),0);assert.equal(await page.locator('[name=style][value=soft-gold]').isChecked(),true);
  await page.locator('#screenshot').setInputFiles({name:'替换商品.png',mimeType:'image/png',buffer:photo});await page.waitForFunction(()=>document.querySelectorAll('.input-item').length===1);
  await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/plan')&&r.status()===202),page.locator('#plan').click()]);await page.waitForFunction(()=>document.querySelector('#result-badge').textContent==='需要补图'&&!document.querySelector('#plan').disabled);assert.equal(submitted.length,2);assert.equal(submitted[1].images[0].name,'替换商品.png');
  const savedProfile=require('./visual-profile.cjs').createVisualProfile('jewelry',{styleId:'soft-gold',preserveProducts:true});
  await page.route('**/api/runs/'+id,route=>route.fulfill({json:{id,status:'needs-input',generationMode:'jewelry',visualProfile:savedProfile,inputs:[{file:'input-1.jpg',name:'已保存商品.png',width:1550,height:1678,bytes:photo.length}],filledAssets:[],batches:[],workflow:{stage:'needs-input',label:'本地保存的测试任务'}}}));
  await page.route('**/runs/'+id+'/input-1.jpg',route=>route.fulfill({body:photo,contentType:'image/png'}));
  await page.reload();await page.waitForFunction(()=>document.querySelectorAll('.input-item').length===1&&document.querySelector('#result-badge').textContent==='需要补图');assert.doesNotMatch(await page.locator('#input-list').innerText(),/NaN|undefined/);
  await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/plan')&&r.status()===202),page.locator('#plan').click()]);await page.waitForFunction(()=>document.querySelector('#result-badge').textContent==='需要补图'&&!document.querySelector('#plan').disabled);assert.equal(submitted.length,3);assert.match(submitted[2].images[0].data,/^data:image\/png;base64,/);
  const modules=Array.from({length:20},(_,i)=>({id:'chapter-'+i,type:'poster.single',purpose:'本地滚动校准 '+i,narrative:{chapter:'章节 '+i}}));
  await page.route('**/api/runs/'+id,route=>route.fulfill({json:{id,status:'ready',generationMode:'jewelry',visualProfile:savedProfile,inputs:[],plan:{shop:{name:'长页交互测试'},modules,assets:[{id:'calibration'}]},filledAssets:['calibration'],batches:[],preview:'/offline-scroll.html',layout:{width:483,height:5200}}}));
  await page.route('**/offline-scroll.html*',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><style>body{margin:0}section{height:260px}</style>'+modules.map(m=>`<section id="${m.id}">${m.purpose}</section>`).join('')}));
  await page.reload();await page.frameLocator('#frame').locator('#chapter-19').waitFor();assert.match(await page.locator('#page-size').innerText(),/20 个模块 · 上下滚动浏览/);assert.equal(await page.locator('#download-actions').isVisible(),true);
  await page.locator('#page-outline button').nth(15).click();await page.waitForFunction(()=>document.querySelector('#preview-canvas').scrollTop>3000);assert.equal(await page.locator('#page-outline button').count(),20);
  let recovered=false,recoveryCalls=0,forbiddenGeneration=0;
  const stopped={id,status:'ready',generationMode:'jewelry',visualProfile:savedProfile,inputs:[],plan:{shop:{name:'恢复交互测试'},modules,assets:[{id:'calibration'}]},filledAssets:[],batches:[{id:'structure-1',rows:[['calibration']],panelCount:1}],preview:'/offline-scroll.html',layout:{width:483,height:5200},generationFailure:{batchId:'structure-1',kind:'crop'},generationError:'离线模拟：实际排布不同',workflow:{stage:'generation-failed'}};
  await page.route('**/api/runs/'+id,route=>route.fulfill({json:recovered?{...stopped,filledAssets:['calibration'],generationFailure:null,generationError:null,workflow:{stage:'complete'}}:stopped}));
  await page.route('**/api/runs/'+id+'/recover-images',route=>{recoveryCalls++;recovered=true;return route.fulfill({status:202,json:{...stopped,status:'generating',workflow:{stage:'cropping'}}});});
  await page.route('**/api/runs/'+id+'/generate',route=>{forbiddenGeneration++;return route.abort();});
  await page.reload();await page.getByRole('button',{name:'恢复已有图片',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#result-badge').textContent==='已完成');
  assert.equal(recoveryCalls,1);assert.equal(forbiddenGeneration,0,'Recovering saved pixels must never use the generation endpoint');
  await page.locator('#new-project').click();assert.equal(await page.locator('.input-item').count(),0);assert.equal(await page.locator('#preserve-products').isChecked(),false);assert.equal(await page.locator('[name=module]:checked').count(),2);
  await page.locator('#category-trigger').focus();await page.keyboard.press('ArrowDown');await page.keyboard.press('End');await page.keyboard.press('Enter');assert.equal(await page.locator('#generation-mode').inputValue(),'digital');assert.equal(await page.locator('[name=style][value=soft-gold]').count(),0);assert.equal(await page.locator('[name=style][value=auto]').isChecked(),true);
  const proof=path.join(__dirname,'output','studio-ui-proof');fs.mkdirSync(proof,{recursive:true});await page.screenshot({path:path.join(proof,'desktop.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);assert.equal(await page.locator('.create-bar').evaluate(e=>getComputedStyle(e).position),'static');await page.screenshot({path:path.join(proof,'mobile.png'),fullPage:true});
  await page.locator('#preserve-products').focus();await page.keyboard.press('Space');assert.equal(await page.locator('#preserve-products').isChecked(),true);assert.deepEqual(errors,[]);assert.equal(submitted.length,3);
  await page.locator('#screenshot').setInputFiles(Array.from({length:6},(_,i)=>({name:`商品${i}.png`,mimeType:'image/png',buffer:photo})));await page.waitForFunction(()=>document.querySelectorAll('.input-item').length===6);assert.equal(await page.locator('#drop-zone').isVisible(),false);
  await page.locator('.input-remove').first().click();assert.equal(await page.locator('.input-item').count(),5);assert.equal(await page.locator('#drop-zone').isVisible(),true);assert.match(await page.locator('#input-count').innerText(),/5 \/ 6 张/);
  await page.locator('#clear-images').click();assert.equal(await page.locator('.input-item').count(),0);
  for(const [name,count]of [['美妆个护',5],['腕表',3],['家居家纺',3]]){await page.locator('#category-trigger').click();await page.getByRole('option',{name,exact:true}).click();assert.equal(await page.locator('[name=style]').count(),count);assert.equal(await page.locator('[name=style][value=auto]').isChecked(),true);}
  await page.locator('#category-trigger').click();const menu=await page.locator('#category-options').boundingBox();assert.ok(menu.y>=0&&menu.y+menu.height<=844,'category menu must fit the viewport');await page.screenshot({path:path.join(proof,'mobile-categories.png'),fullPage:true});await page.keyboard.press('Escape');
  await page.setViewportSize({width:1440,height:1050});
  let progressState={...stopped,status:'planning',plan:undefined,preview:undefined,layout:undefined,generationError:null,generationFailure:null,recognition:{sufficient:true},workflow:{stage:'planning-content'}};
  await page.route('**/api/runs/'+id,route=>route.fulfill({json:progressState}));
  await page.goto(address+'/?run='+id);await page.waitForFunction(()=>document.querySelector('[data-stage="1"]').getAttribute('aria-current')==='step');
  assert.equal(await page.locator('[data-stage="0"]').getAttribute('class'),'done');assert.equal(await page.locator('[data-stage="1"] .step-state').innerText(),'进行中');
  progressState={...stopped,status:'generating',generationError:null,generationFailure:null,workflow:{stage:'generating'}};
  await page.reload();await page.waitForFunction(()=>document.querySelector('#progress').dataset.running==='true'&&document.querySelector('[data-stage="2"]').getAttribute('aria-current')==='step');
  const positions=await page.locator('#progress li').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().y));assert.ok(positions[0]<positions[1]&&positions[1]<positions[2]);
  const animation=()=>page.locator('[data-stage="2"] .step-marker').evaluate(n=>getComputedStyle(n).animationName);assert.notEqual(await animation(),'none');
  await page.screenshot({path:path.join(proof,'progress.png'),fullPage:true});await page.emulateMedia({reducedMotion:'reduce'});assert.equal(await animation(),'none');await page.emulateMedia({reducedMotion:'no-preference'});
  progressState={...stopped,workflow:{stage:'generation-failed'}};await page.reload();await page.waitForFunction(()=>document.querySelector('#progress').dataset.running==='false');assert.equal(await animation(),'none');assert.equal(await page.locator('[data-stage="2"] .step-state').innerText(),'已暂停');
  const legacy=require('./visual-profile.cjs').createVisualProfile('fragrance',{styleId:'botanical'});progressState={...stopped,visualProfile:legacy,generationMode:'fragrance',workflow:{stage:'planned'}};
  await page.reload();await page.waitForFunction(()=>document.querySelector('#generation-mode').value==='fragrance');assert.equal(await page.locator('[name=style][value=botanical]').isChecked(),true);await page.locator('#category-trigger').click();assert.equal(await page.getByRole('option',{name:'香氛',exact:true}).count(),1);await page.keyboard.press('Escape');
  await page.locator('#new-project').click();await page.locator('#category-trigger').click();assert.equal(await page.getByRole('option',{name:'香氛',exact:true}).count(),0);await page.keyboard.press('Escape');assert.deepEqual(errors,[]);
  const {renderPage}=require('../a9-component-library/lib/index.cjs');
  for(const type of ['signboard.minimal','signboard.default','signboard.fullscreen']){
   const content={shop:{name:'鞋守未来',avatar:'data:image/png;base64,'+photo.toString('base64'),vip:true,newCount:'—',totalCount:'—'}};if(type!=='signboard.minimal')content.background=content.shop.avatar;
   const result=renderPage({width:483,title:'店名宽度校验',modules:[{id:'name-test',type,label:'店名',content,options:{}}]});
   await page.setContent(result.html);const name=page.locator('[data-component="name-test.SignboardInfo_name.1"]');assert.equal(await name.innerText(),'鞋守未来');assert.equal(await name.evaluate(e=>e.scrollWidth<=e.clientWidth),true,`${type} must show all four characters`);
  }
 }finally{if(browser)await browser.close();if(child.exitCode===null){child.kill();await once(child,'exit');}if(!path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe test cleanup');fs.rmSync(root,{recursive:true,force:true});}
});
