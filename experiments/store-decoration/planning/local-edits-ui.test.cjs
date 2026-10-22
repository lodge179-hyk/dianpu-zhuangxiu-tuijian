require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os'),{spawn}=require('child_process'),{once}=require('events'),{chromium}=require('playwright-core');
const {makeFixture}=require('./local-edit-fixture.cjs');
test('local edits connect real UI and routes: select, discuss, quote, apply, recover, restore and reopen',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'local-edits-ui-')),id='11111111-2222-4333-8444-555555555555',folder=path.join(root,id);fs.mkdirSync(folder);
 const run=await makeFixture(folder,id),original=fs.readFileSync(path.join(folder,'assets/first.png'));
 const preload=path.join(root,'fake-providers.cjs'),events=path.join(root,'events.jsonl');
 // Stub only provider transport in this isolated child. Production server routes and edit persistence are real.
 fs.writeFileSync(preload,`const fs=require('fs');const originalFetch=global.fetch;global.fetch=async(url,options)=>{
 const value=String(url);if(value.startsWith('http://127.0.0.1:'))return originalFetch(url,options);
 if(options.headers.Authorization!=='Bearer offline-browser-credential')throw Error('Wrong credentials');
 const body=JSON.parse(options.body);const record=x=>fs.appendFileSync(${JSON.stringify(events)},JSON.stringify(x)+'\\n');
 if(value.includes('/multimodal-generation/')){const input=JSON.parse(body.input.messages[1].content[0].text);record({kind:'planner',module:input.module.id,conversation:input.conversation.length,assets:input.selected.assetIds});
 const change=input.request.includes('澄清')?{message:'你想调整背景的明暗还是颜色？'}:input.module.id==='copy'?{message:'将这段文字改为春日新作。',text:{text:'春日新作'}}:{message:'只调整选中的背景，保留商品与其他部分。',images:input.selected.assetIds.map(assetId=>({assetId,prompt:input.request}))};
 return new Response(JSON.stringify({output:{choices:[{message:{content:[{text:JSON.stringify(change)}]}}]}}),{status:200,headers:{'Content-Type':'application/json'}});}
 if(value.includes('/images/generations')){record({kind:'image'});if(body.prompt.includes('失败测试'))return new Response(JSON.stringify({error:{code:'MockFailure'}}),{status:503});return new Response(JSON.stringify({data:[{b64_json:fs.readFileSync(${JSON.stringify(path.join(folder,'assets/third.png'))}).toString('base64')}]}),{status:200});}
 throw Error('Unexpected external request blocked: '+value);};`);
 const token='d'.repeat(64),vault=require('./credentials.cjs').createVault(path.join(root,'.credentials'));
 for(const provider of ['bailian','ark'])await vault.checkAndSave(token,provider,'offline-browser-credential',{fetcher:async()=>new Response(JSON.stringify({data:[]}))});
 const child=spawn(process.execPath,['--require','./test-network-guard.cjs','--require',preload,'server.cjs'],{cwd:__dirname,windowsHide:true,env:{...process.env,PLANNER_PORT:'0',PLANNER_OUTPUT_DIR:root,DASHSCOPE_API_KEY:'offline-ui-key',ARK_API_KEY:'offline-ui-key'},stdio:['ignore','pipe','pipe']});let browser,activePage;let serverErrors='';child.stderr.on('data',b=>serverErrors+=b.toString());
 try{
  const address=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('server timeout')),10000);child.stdout.on('data',b=>{const match=b.toString().match(/http:\/\/127.0.0.1:\d+/);if(match){clearTimeout(timer);resolve(match[0]);}});child.once('error',reject);});
  browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1440,height:1050},locale:'zh-CN'}),errors=[];activePage=page;page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>r.request().url().startsWith(address+'/')?r.continue():r.abort());
  const calls=()=>fs.existsSync(events)?fs.readFileSync(events,'utf8').trim().split('\n').map(x=>JSON.parse(x)):[];
  const state=()=>JSON.parse(fs.readFileSync(path.join(folder,'state.json'),'utf8'));
  const proof=path.join(__dirname,'output','local-edits-proof');fs.mkdirSync(proof,{recursive:true});
  await page.context().addCookies([{name:'chengjing_credentials',value:token,url:address,httpOnly:true,sameSite:'Strict'}]);
  await page.goto(address+'/?run='+id);await page.waitForFunction(()=>document.querySelector('#result-badge').textContent==='已完成');
  await page.locator('#edit-toggle').click();assert.equal(await page.locator('#studio-form').isVisible(),false);assert.equal(await page.locator('#edit-send').isDisabled(),true);
  await page.frameLocator('#frame').locator('#hero [data-asset-id="first"]').click();await page.waitForFunction(()=>document.querySelector('#edit-context').textContent.includes('第 1 张'));assert.match(await page.locator('#edit-context').innerText(),/第 1 张/);assert.equal(await page.locator('[aria-label="只调整第 1 张"]').getAttribute('aria-pressed'),'true');
  const input=page.locator('#edit-instruction');
  await input.press('Enter');assert.equal(calls().length,0,'empty Enter must not send');
  await input.fill('背景调浅一点');await input.press('Shift+Enter');
  assert.equal(await input.inputValue(),'背景调浅一点\n');assert.equal(calls().length,0,'Shift+Enter only inserts a newline');
  await input.fill('背景调浅一点，保留商品和文字');
  await input.dispatchEvent('compositionstart');await input.dispatchEvent('keydown',{key:'Enter',code:'Enter',isComposing:true});await input.dispatchEvent('compositionend');
  await input.dispatchEvent('keydown',{key:'Enter',code:'Enter',keyCode:229});
  await input.dispatchEvent('keydown',{key:'Enter',code:'Enter',repeat:true});assert.equal(calls().length,0,'IME confirmation and held Enter must not send');
  await input.press('Enter');await page.getByRole('button',{name:'应用修改 · 图片约 ¥0.60',exact:true}).waitFor();
  assert.equal(calls().filter(x=>x.kind==='planner').length,1);assert.equal(calls().filter(x=>x.kind==='image').length,0);
  await page.screenshot({path:path.join(proof,'desktop-proposal.png'),animations:'disabled'});
  await page.getByRole('button',{name:'应用修改 · 图片约 ¥0.60',exact:true}).evaluate(b=>{b.click();b.click();});await page.getByRole('button',{name:'恢复修改前',exact:true}).waitFor();assert.equal(calls().filter(x=>x.kind==='image').length,1);
  await page.waitForFunction(()=>document.querySelector('#frame').contentDocument.querySelector('[data-asset-id="first"] img').src.includes('?v=')&&document.querySelector('#result-badge').textContent==='已完成');
  assert.notDeepEqual(fs.readFileSync(path.join(folder,'assets/first.png')),original);
  const e=state().localEdits[0];const repeated=await page.request.post(address+`/api/runs/${id}/edits`,{data:{requestId:e.id,moduleId:e.moduleId,assetIds:e.assetIds,instruction:e.instruction}});assert.equal(repeated.status(),200);assert.equal(calls().filter(x=>x.kind==='planner').length,1);
  await page.getByRole('button',{name:'恢复修改前',exact:true}).click();await page.getByText('已恢复修改前的版本',{exact:true}).waitFor();assert.deepEqual(fs.readFileSync(path.join(folder,'assets/first.png')),original);
  // Drafts are scoped to selection; selecting a different module never silently retargets a draft.
  await page.locator('#edit-instruction').fill('还没发送的要求');await page.locator('#edit-module-picker > summary').click();await page.locator('#edit-module-options').getByRole('button',{name:'04  文字介绍',exact:true}).click();assert.equal(await page.locator('#edit-instruction').inputValue(),'');
  await page.locator('#edit-instruction').fill('文案改为春日新作');await page.locator('#edit-send').click();await page.getByRole('button',{name:'应用修改',exact:true}).waitFor();await page.getByRole('button',{name:'应用修改',exact:true}).click();await page.frameLocator('#frame').getByText('春日新作',{exact:true}).waitFor();assert.equal(calls().filter(x=>x.kind==='image').length,1);
  await page.locator('#edit-module-picker > summary').click();await page.locator('#edit-module-options').getByRole('button',{name:'02  主题轮播',exact:true}).click();await page.getByRole('button',{name:'只调整第 1 张',exact:true}).click();assert.equal(await page.locator('#edit-instruction').inputValue(),'还没发送的要求');
  await page.locator('#edit-instruction').fill('需要澄清');await page.locator('#edit-send').click();await page.getByText('你想调整背景的明暗还是颜色？',{exact:true}).waitFor();assert.equal(calls().filter(x=>x.kind==='image').length,1);
  await page.locator('#edit-instruction').fill('失败测试：把背景调亮');await page.locator('#edit-send').click();await page.getByRole('button',{name:'应用修改 · 图片约 ¥0.60',exact:true}).click();await page.getByText('修改未完成',{exact:true}).waitFor();assert.deepEqual(fs.readFileSync(path.join(folder,'assets/first.png')),original);assert.match(await page.locator('.edit-failure').first().innerText(),/503/);assert.equal(await page.getByRole('button',{name:/继续这次修改/}).count(),0);assert.ok(calls().filter(x=>x.kind==='planner').at(-1).conversation>=2);
  await page.reload();await page.locator('#edit-toggle').click();await page.getByText('修改未完成',{exact:true}).waitFor();assert.equal(await page.locator('#edit-context').innerText(),'正在调整第 1 张图片');
  await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:path.join(proof,'mobile-history.png'),fullPage:true});
  await page.locator('#edit-close').click();assert.equal(await page.locator('#studio-form').isVisible(),true);assert.doesNotMatch(await page.frameLocator('#frame').locator('html').getAttribute('class')||'',/preview-editing/);
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(proof,'result.json'),JSON.stringify({plannerRequests:calls().filter(x=>x.kind==='planner').length,imageRequests:calls().filter(x=>x.kind==='image').length,realModelRequests:0,errors},null,2));
 }catch(error){const proof=path.join(__dirname,'output','local-edits-proof');fs.mkdirSync(proof,{recursive:true});fs.writeFileSync(path.join(proof,'failure.json'),JSON.stringify({state:JSON.parse(fs.readFileSync(path.join(folder,'state.json'))),events:fs.existsSync(events)?fs.readFileSync(events,'utf8'):'',serverErrors},null,2));if(activePage)await activePage.screenshot({path:path.join(proof,'failure.png'),fullPage:true});throw error;}finally{if(browser)await browser.close();if(child.exitCode===null){child.kill();await once(child,'exit');}if(!path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe cleanup');fs.rmSync(root,{recursive:true,force:true});}
});
