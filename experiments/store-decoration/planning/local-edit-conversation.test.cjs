require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process'),{once}=require('node:events'),{chromium}=require('playwright-core');
const {makeFixture}=require('./local-edit-fixture.cjs');

test('local conversations stay bounded, keep the composer nearby and respect reading older replies without model calls',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'edit-conversation-')),id='11111111-2222-4333-8444-555555555555',folder=path.join(root,id),fixture=await makeFixture(folder,id);
 const reply=(i,moduleId='hero')=>({id:'reply-'+i,moduleId,assetIds:moduleId==='hero'?['first','second']:[],instruction:'第 '+i+' 次调整：保留商品，让背景浅一点。',message:'可以保留商品和文字，只调整背景。请说明你希望更接近米白色还是浅灰色。\n这条记录用于检查长对话的阅读与输入位置。',status:'clarify'});
 const child=spawn(process.execPath,['--require','./test-network-guard.cjs','server.cjs'],{cwd:__dirname,windowsHide:true,env:{...process.env,PLANNER_PORT:'0',PLANNER_OUTPUT_DIR:root},stdio:['ignore','pipe','pipe']});let browser;
 try{
  const address=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Server timeout')),10000);child.stdout.on('data',b=>{const m=b.toString().match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0]);}});child.once('error',reject);});
  browser=await chromium.launch({channel:'chrome',headless:true});const errors=[],findings=[];let blockedWrites=0;
  const proof=path.join(__dirname,'output/edit-conversation-proof');fs.mkdirSync(proof,{recursive:true});
  for(const [width,height]of [[1440,1000],[801,700],[390,844],[320,640],[568,320]]){
   const context=await browser.newContext({viewport:{width,height},isMobile:width<=800,hasTouch:width<=800}),page=await context.newPage();page.setDefaultTimeout(10000);
   let state={...fixture.state,localEdits:[]},sent=0;
   page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',r=>{if(r.request().method()!=='GET'){blockedWrites++;return r.abort();}return r.request().url().startsWith(address+'/')?r.continue():r.abort();});
   await page.route('**/api/runs/'+id,r=>r.fulfill({json:state}));
   // Only the HTTP UI response is simulated. No model route or provider runs.
   await page.route('**/api/runs/'+id+'/edits',r=>{const body=r.request().postDataJSON();state={...state,localEdits:[...state.localEdits,{...reply(100+sent++),instruction:body.instruction,assetIds:body.assetIds,moduleId:body.moduleId}]};return r.fulfill({json:state});});
   await page.goto(address+'/?run='+id);await page.locator('#edit-toggle').click();await page.getByRole('button',{name:'02 小图轮播',exact:true}).click();
   const metrics=()=>page.evaluate(()=>{const rect=s=>{const r=document.querySelector(s).getBoundingClientRect();return {x:r.x,y:r.y+scrollY,width:r.width,height:r.height};};const list=document.querySelector('#edit-messages');return {chat:rect('#edit-conversation'),input:rect('#edit-instruction'),send:rect('#edit-send'),pageHeight:document.documentElement.scrollHeight,pageY:scrollY,readerHeight:list.clientHeight,top:list.scrollTop,end:list.scrollHeight-list.clientHeight-list.scrollTop};});
   const base=await metrics();
   const publish=async edits=>{state={...state,localEdits:edits};await page.evaluate(id=>refresh(id),id);};
   const stable=(a,b,label)=>{assert.equal(b.pageHeight,a.pageHeight,width+' '+label+' page must not grow');for(const selector of ['chat','input','send'])for(const key of ['x','y','width','height'])assert(Math.abs(a[selector][key]-b[selector][key])<1.1,width+' '+label+' '+selector+'.'+key);};
   await publish([reply(1)]);stable(base,await metrics(),'first reply');
   await publish(Array.from({length:36},(_,i)=>reply(i)));const long=await metrics();stable(base,long,'36 replies');assert(long.end<2,'follow latest while already at the end');
   // Focus brings this single bounded area into view; long history stays above the input.
   await page.locator('#edit-instruction').fill('下一条草稿');
   await page.locator('#edit-messages').evaluate(n=>{n.scrollTop=240;});await page.waitForFunction(()=>!document.querySelector('#edit-latest').hidden);
   const reading=await metrics();await publish([...state.localEdits,reply(37)]);const updated=await metrics();stable(reading,updated,'reply while reading');
   assert(Math.abs(updated.top-reading.top)<1.1,'new reply preserves reading position');assert.equal(updated.pageY,reading.pageY,'new reply does not scroll the page');
   assert.match(await page.locator('#edit-latest').innerText(),/有新回复/);assert.equal(await page.locator('#edit-instruction').inputValue(),'下一条草稿');
   await page.locator('#edit-latest').click();assert((await metrics()).end<2);assert.equal(await page.locator('#edit-latest').isVisible(),false);
   // Sending another request needs no trip to the end of the document.
   await page.locator('#edit-instruction').fill('请用米白色');await page.locator('#edit-instruction').press('Enter');await page.waitForFunction(()=>document.querySelector('#edit-instruction').value==='');
   assert.equal(sent,1);stable(base,await metrics(),'send and reply');assert((await metrics()).end<2);
   // Per-module reading position survives comparison and returning to this conversation.
   await page.locator('#edit-messages').evaluate(n=>{n.scrollTop=320;});await page.waitForFunction(()=>!document.querySelector('#edit-latest').hidden);const saved=(await metrics()).top;
   await page.getByRole('button',{name:'04 多行公告',exact:true}).click();await publish([...state.localEdits,reply(39)]);await page.getByRole('button',{name:'02 小图轮播',exact:true}).click();assert(Math.abs((await metrics()).top-saved)<1.1);assert.match(await page.locator('#edit-latest').innerText(),/有新回复/);
   await page.locator('#edit-close').click();await page.locator('#edit-toggle').click();assert(Math.abs((await metrics()).top-saved)<1.1,'reopening keeps the reading position');assert.match(await page.locator('#edit-latest').innerText(),/有新回复/);
   await page.locator('#edit-latest').click();await page.locator('#edit-instruction').fill('保留输入位置');
   const visible=await page.locator('#edit-conversation').evaluate(n=>{const r=n.getBoundingClientRect(),input=document.querySelector('#edit-instruction').getBoundingClientRect(),send=document.querySelector('#edit-send').getBoundingClientRect();return {height:r.height,inputTop:input.top,sendBottom:send.bottom};});
   assert(visible.height<=height-20,'conversation fits available viewport');
   assert(visible.inputTop>=0&&visible.sendBottom<=height,'input and send stay visible together');
   assert((await page.locator('#edit-send').boundingBox()).height<50,'send label does not wrap');
   if(width<=800){
    const client=await context.newCDPSession(page),box=await page.locator('#edit-messages').boundingBox(),x=box.x+box.width*.5,y=Math.max(box.y+12,15),before=await metrics();
    await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
    for(let i=1;i<=5;i++)await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y+Math.min(box.height-24,100)*i/5}]});
    await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await page.waitForFunction(()=>!document.querySelector('#edit-latest').hidden);
    const touched=await metrics();assert(touched.top<before.top,'touch scroll reads earlier replies');assert.equal(touched.pageY,before.pageY,'reading gestures stay inside the conversation');assert.equal(touched.input.y,before.input.y);await client.detach();
   }
   // Exercise the actual visual viewport resize path used when the keyboard reduces space.
   if(width<=800){await page.setViewportSize({width,height:340});await page.waitForFunction(()=>document.querySelector('#edit-conversation').dataset.compact==='true');await page.locator('#edit-instruction').fill('键盘展开时继续输入');const compact=await metrics();assert(compact.chat.height<=320);assert(compact.readerHeight>=35,'keep a readable reply area with the keyboard');assert.equal(await page.locator('#edit-instruction').inputValue(),'键盘展开时继续输入');const sendBox=await page.locator('#edit-send').boundingBox();assert(sendBox.y>=0&&sendBox.y+sendBox.height<=340,'send stays above the reduced viewport edge');await page.setViewportSize({width,height});}
   await page.locator('#edit-instruction').fill('继续说明你希望怎样调整');await page.screenshot({path:path.join(proof,'conversation-'+width+'.png')});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);findings.push({width,height,pageGrowth:long.pageHeight-base.pageHeight,composerDrift:updated.input.y-reading.input.y,readingDrift:updated.top-reading.top,readerHeight:long.readerHeight});await context.close();
  }
  fs.writeFileSync(path.join(proof,'measurements.json'),JSON.stringify(findings,null,2));console.log(JSON.stringify(findings));assert.deepEqual(errors,[]);assert.equal(blockedWrites,0);
 }finally{if(browser)await browser.close();if(child.exitCode===null){child.kill();await once(child,'exit');}if(!path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe cleanup');fs.rmSync(root,{recursive:true,force:true});}
});
