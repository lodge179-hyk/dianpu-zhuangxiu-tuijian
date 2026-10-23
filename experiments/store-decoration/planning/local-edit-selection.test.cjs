require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process'),{once}=require('node:events'),{chromium}=require('playwright-core');
const {makeFixture}=require('./local-edit-fixture.cjs');

test('local selection keeps object, scope, drafts and return position coherent on desktop and mobile without model calls',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'edit-selection-')),id='11111111-2222-4333-8444-555555555555';
 const fixture=await makeFixture(path.join(root,id),id);
 const child=spawn(process.execPath,['--require','./test-network-guard.cjs','server.cjs'],{cwd:__dirname,windowsHide:true,env:{...process.env,PLANNER_PORT:'0',PLANNER_OUTPUT_DIR:root},stdio:['ignore','pipe','pipe']});let browser;
 try{
  const address=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Server timeout')),10000);child.stdout.on('data',b=>{const m=b.toString().match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0]);}});child.once('error',reject);});
  browser=await chromium.launch({channel:'chrome',headless:true});let writes=0;const errors=[];
  const proof=path.join(__dirname,'output/edit-selection-proof');fs.mkdirSync(proof,{recursive:true});
  for(const width of [1280,390,320]){
   const context=await browser.newContext({viewport:{width,height:844},isMobile:width<800,hasTouch:width<800,reducedMotion:'reduce'}),page=await context.newPage();page.setDefaultTimeout(10000);
   page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',r=>{if(r.request().method()!=='GET'){writes++;return r.abort();}return r.request().url().startsWith(address+'/')?r.continue():r.abort();});
   await page.goto(address+'/?run='+id);await page.locator('#edit-toggle').click();
   assert.equal(await page.locator('#edit-form').isVisible(),false);
   assert.equal(await page.locator('#edit-module-picker').getAttribute('data-expanded'),'true');
   if(width<800)assert.doesNotMatch(await page.locator('#edit-context').innerText(),/点击.*预览/);
   assert.equal(await page.locator('#edit-module-options img').count(),2,'image modules have recognizable thumbnails');
   await page.getByRole('button',{name:'02 主题轮播',exact:true}).click();
   assert.match(await page.locator('#edit-scope-description').innerText(),/整个模块.*2 张/);
   assert.equal(await page.locator('#edit-selection-preview img').count(),2);
   await page.locator('#edit-instruction').fill('整个模块的草稿');
   await page.getByRole('button',{name:'只调整第 2 张',exact:true}).click();
   assert.equal(await page.locator('#edit-instruction').inputValue(),'','a broader draft must not silently follow a narrower scope');
   assert.match(await page.locator('#edit-selection-title').innerText(),/主题轮播 · 第 2 张/);
   assert.equal(await page.locator('#edit-selection-preview img').count(),1);
   assert.match(await page.locator('#edit-selection-preview img').getAttribute('src'),/second\.png/);
   await page.locator('#edit-instruction').fill('只改第二张的草稿');
   await page.getByRole('button',{name:'整个模块',exact:true}).click();assert.equal(await page.locator('#edit-instruction').inputValue(),'整个模块的草稿');
   await page.getByRole('button',{name:'只调整第 2 张',exact:true}).click();assert.equal(await page.locator('#edit-instruction').inputValue(),'只改第二张的草稿');
   if(width>800){
    assert.equal(await page.frameLocator('#frame').locator('.preview-asset-selected').getAttribute('data-asset-id'),'second');
    assert.equal(await page.frameLocator('#frame').locator('.preview-edit-selected').count(),0,'single image scope must not look like whole-module scope');
   }
   await page.screenshot({path:path.join(proof,`selection-${width}.png`),fullPage:true});
   await page.locator('#edit-close').click();await page.waitForFunction(()=>!document.body.classList.contains('is-editing'));
   await page.waitForFunction(()=>document.querySelector('#frame').contentDocument.querySelector('#hero .carousel-dot.is-active').dataset.carouselDot==='1');
   const visible=await page.frameLocator('#frame').locator('[data-asset-id="second"]').boundingBox();
   assert(visible.y<844-80&&visible.y+visible.height>0,'the selected slide is visible when returning');
   assert.equal(await page.frameLocator('#frame').locator('html').evaluate(n=>n.classList.contains('preview-editing')),false);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   await page.locator('#edit-toggle').click();assert.equal(await page.locator('#edit-instruction').inputValue(),'只改第二张的草稿');
   // Resize while editing without losing scope or applying mobile-only instructions on desktop.
   await page.setViewportSize({width:width>800?390:1024,height:844});
   assert.match(await page.locator('#edit-selection-title').innerText(),/第 2 张/);assert.equal(await page.locator('#edit-instruction').inputValue(),'只改第二张的草稿');
   await page.setViewportSize({width,height:844});
   await page.locator('#edit-module-picker > summary').click();await page.getByRole('button',{name:'04 文字介绍',exact:true}).click();
   assert.equal(await page.locator('#edit-selection-preview').innerText(),'原来的文字介绍');
   assert.match(await page.locator('#edit-scope-description').innerText(),/文字，不生成图片/);
   assert.equal(await page.locator('#edit-targets button').count(),0);
   await page.locator('#edit-close').click();const textBox=await page.frameLocator('#frame').locator('#copy').boundingBox();assert(textBox.y<844-80&&textBox.y+textBox.height>0);
   // A partial module cannot imply that an unavailable image is ready to edit.
   await page.route('**/api/runs/'+id,r=>r.fulfill({json:{...fixture.state,filledAssets:['first','third']}}));
   await page.reload();await page.locator('#edit-toggle').click();await page.getByRole('button',{name:'02 主题轮播',exact:true}).click();
   assert(await page.locator('#edit-instruction').isDisabled());assert.match(await page.locator('#edit-context').innerText(),/未完成/);
   await page.getByRole('button',{name:'只调整第 1 张',exact:true}).click();assert(await page.locator('#edit-instruction').isEnabled());
   await context.close();
  }
  assert.equal(writes,0);assert.deepEqual(errors,[]);
 }finally{if(browser)await browser.close();if(child.exitCode===null){child.kill();await once(child,'exit');}if(!path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe cleanup');fs.rmSync(root,{recursive:true,force:true});}
});
