require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process'),{once}=require('node:events'),{chromium}=require('playwright-core'),{makeFixture}=require('./local-edit-fixture.cjs');
test('old failed runs receive conservative recovery on desktop/mobile and cannot bypass the guard through HTTP',async()=>{
 const base=path.resolve(__dirname,'output'),root=fs.mkdtempSync(path.join(base,'failure-ui-')),id='11111111-2222-4333-8444-555555555555',goodId='11111111-2222-4333-8444-555555555556',bad=await makeFixture(path.join(root,id),id),good=await makeFixture(path.join(root,goodId),goodId);
 bad.state.inputs=[{file:'assets/first.png',name:'已有商品.png',width:600,height:200}];bad.state.plan.imageMode='category-inspired';bad.state.filledAssets=['first','second'];bad.state.generationAttempts={'batch-a':1};bad.state.generationFailure={kind:'generation',batchId:'batch-a'};bad.state.generationError='火山生图返回 HTTP 400 / OutputImageSensitiveContentDetected.PolicyViolation。没有自动重试。';bad.save(bad.folder,bad.state);
 fs.writeFileSync(path.join(bad.folder,'batch-a-attempt-1-call.json'),JSON.stringify({provider:'volcengine',status:'failed',httpStatus:400,code:'OutputImageSensitiveContentDetected.PolicyViolation',reservedFen:60}));
 const vault=require('./credentials.cjs').createVault(path.join(root,'.credentials')),token='a'.repeat(64);for(const provider of ['bailian','ark'])await vault.checkAndSave(token,provider,'offline-ui-test-key',{fetcher:async()=>new Response(JSON.stringify({data:[]}))});
 const child=spawn(process.execPath,['--require','./test-network-guard.cjs','server.cjs'],{cwd:__dirname,windowsHide:true,env:{...process.env,PLANNER_PORT:'0',PLANNER_OUTPUT_DIR:root,TEMP:root,TMP:root},stdio:['ignore','pipe','pipe']});let browser;
 try{
  const address=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Server timeout')),10000);child.stdout.on('data',b=>{const m=b.toString().match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0]);}});child.once('error',reject);});
  const headers={'Content-Type':'application/json',Cookie:'chengjing_credentials='+token},before=fs.readFileSync(path.join(bad.folder,'state.json'),'utf8');
  for(const regenerate of [false,true]){const response=await fetch(address+'/api/runs/'+id+'/generate',{method:'POST',headers,body:JSON.stringify({regenerate,acknowledgeUncertain:true})});assert.equal(response.status,409);assert.match((await response.json()).error,/内容审核/);}
  assert.equal(fs.readFileSync(path.join(bad.folder,'state.json'),'utf8'),before);assert(!fs.existsSync(path.join(bad.folder,'batch-a-attempt-2-call.json')));
  const list=await(await fetch(address+'/api/runs')).json();assert.equal(list.find(r=>r.id===id).complete,false);assert.equal(list.find(r=>r.id===goodId).complete,true);
  // Even when every image exists, the HTTP continuation must still rebuild a failed page.
  good.state.plan.imageMode='category-inspired';good.state.plan.artDirection={concept:'测试',narrative:'离线组装',anchors:['已有素材'],focalAssetId:'first'};
  for(const a of good.state.plan.assets)Object.assign(a,{prompt:'仅使用已保存的素材进行离线页面装配回归测试。',direction:{role:'product',camera:'eye-level',background:'浅色',accents:'绿色'}});
  good.state.generationFailure={batchId:'batch-a',kind:'assembly'};good.state.generationError='组装中断';good.save(good.folder,good.state);
  const assembled=await fetch(address+'/api/runs/'+goodId+'/generate',{method:'POST',headers,body:'{}'});assert.equal(assembled.status,202);
  const rebuilt=await(await fetch(address+'/api/runs/'+goodId)).json();assert.equal(rebuilt.workflow.stage,'complete');assert.equal(rebuilt.generationError,undefined);assert.equal(rebuilt.imageGenerationCallsByThisTool,0);
  browser=await chromium.launch({channel:'chrome',headless:true,env:{...process.env,TEMP:root,TMP:root}});let writes=0;const errors=[],proof=path.join(base,'failure-proof');fs.mkdirSync(proof,{recursive:true});
  for(const width of [1440,390,320]){
   const context=await browser.newContext({viewport:{width,height:900},isMobile:width<800,hasTouch:width<800});await context.addCookies([{name:'chengjing_credentials',value:token,url:address}]);const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',r=>{if(r.request().method()!=='GET'){writes++;return r.abort();}return r.request().url().startsWith(address+'/')?r.continue():r.abort();});
   await page.goto(address+'/?run='+id);await page.locator('#recovery button').first().waitFor();assert.match(await page.locator('#status').innerText(),/未通过服务审核/);assert.match(await page.locator('#recovery-note').innerText(),/2 \/ 3/);assert.equal(await page.getByRole('button',{name:'继续未完成素材',exact:true}).count(),0);
   await page.screenshot({path:path.join(proof,'policy-'+width+'.png')});assert(await page.locator('.phone').isVisible());assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   await page.getByRole('button',{name:'返回设计方向',exact:true}).click();assert.equal(await page.locator('body').getAttribute('data-flow-step'),'2');await page.locator('[data-flow-target="3"]').click();
   await page.getByRole('button',{name:'查看已有作品',exact:true}).click();assert.match(await page.locator('[data-value="'+goodId+'"]').innerText(),/已完成/);await page.locator('[data-value="'+goodId+'"]').click();await page.waitForFunction(id=>current?.id===id,goodId);assert.match(await page.locator('#preview-heading-title').innerText(),/已就绪/);
   // A persisted timeout uses a clearly labelled, explicit request rather than silent retry.
   fs.writeFileSync(path.join(bad.folder,'batch-a-attempt-1-call.json'),JSON.stringify({provider:'volcengine',status:'transport-unknown',reservedFen:60}));await page.goto(address+'/?run='+id);await page.getByRole('button',{name:'确认重新请求',exact:true}).waitFor();assert.match(await page.locator('#recovery-note').innerText(),/可能再次计费/);
   fs.writeFileSync(path.join(bad.folder,'batch-a-attempt-1-call.json'),JSON.stringify({provider:'volcengine',status:'failed',httpStatus:400,code:'OutputImageSensitiveContentDetected.PolicyViolation',reservedFen:60}));
   const originalState=structuredClone(bad.state);bad.state.filledAssets=['first'];bad.state.batches=[{id:'batch-a',rows:[['second']]},{id:'batch-b',rows:[['third']]}];bad.save(bad.folder,bad.state);
   await page.goto(address+'/?run='+id);await page.getByRole('button',{name:'继续其余图片',exact:true}).waitFor();assert.match(await page.locator('#recovery-note').innerText(),/跳过待处理部分/);assert.equal(await page.getByRole('button',{name:'返回设计方向',exact:true}).getAttribute('class'),'text-button');await page.screenshot({path:path.join(proof,'continue-'+width+'.png')});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   bad.state.filledAssets=['first','second','third'];bad.state.generationFailure={kind:'assembly',batchId:'batch-b'};bad.state.generationError='页面装配暂未完成';bad.save(bad.folder,bad.state);await page.goto(address+'/?run='+id);await page.getByRole('button',{name:'恢复页面',exact:true}).waitFor();assert.match(await page.locator('#preview-heading-title').innerText(),/店铺预览/);
   bad.state=originalState;bad.save(bad.folder,bad.state);await context.close();
  }
  assert.equal(writes,0);assert.deepEqual(errors,[]);
 }finally{if(browser)await browser.close();if(child.exitCode===null){child.kill();await once(child,'exit');}assert(root.startsWith(base+path.sep));fs.rmSync(root,{recursive:true,force:true});}
});
