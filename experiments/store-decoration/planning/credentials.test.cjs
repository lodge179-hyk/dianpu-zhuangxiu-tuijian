require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createVault,checkConnection}=require('./credentials.cjs');
const {withCredentials}=require('./credential-context.cjs');
const {settings,redact}=require('./qwen-provider.cjs'),{imageSettings}=require('./ark-image-provider.cjs');
const {spawn}=require('node:child_process');
const good='offline-own-key-123456',other='offline-second-key-987654';
function folder(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'chengjing-keys-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}
const success=async(url,opts)=>{assert.equal(opts.method,'GET');assert(!url.includes('generations'));assert.equal(opts.redirect,'error');return new Response(JSON.stringify({data:[{id:'test-model'}]}));};
test('connection checks are read-only, reject invalid keys and do not accept malformed success responses',async()=>{
 assert.ok((await checkConnection('ark',good,{fetcher:success})).checkedAt);
 for(const status of [401,403,429,500])await assert.rejects(checkConnection('bailian',good,{fetcher:async()=>new Response('{}',{status})}));
 await assert.rejects(checkConnection('ark',good,{fetcher:async()=>new Response('{}')}));
 await assert.rejects(checkConnection('ark',good,{fetcher:async()=>{throw Error(good);}}),e=>!e.message.includes(good));
 await assert.rejects(checkConnection('ark','bad key',{fetcher:()=>{throw Error('must not call');}}),/完整/);
});
test('credentials persist encrypted only after success, failed replacement preserves old value, clearing stays isolated',async t=>{
 const dir=folder(t),vault=createVault(dir),a='a'.repeat(64),b='b'.repeat(64),req=token=>({headers:{cookie:'chengjing_credentials='+token}});
 await vault.checkAndSave(a,'bailian',good,{fetcher:success});await vault.checkAndSave(b,'bailian',other,{fetcher:success});
 assert.equal(vault.envFor(req(a)).DASHSCOPE_API_KEY,good);assert.equal(vault.envFor(req(b)).DASHSCOPE_API_KEY,other);
 assert.equal(vault.envFor({headers:{}}).DASHSCOPE_API_KEY,'');assert.equal(vault.envFor({headers:{}}).ARK_API_KEY,'');
 await assert.rejects(vault.checkAndSave(a,'bailian',other,{fetcher:async()=>new Response('{}',{status:401})}));
 assert.equal(createVault(dir).envFor(req(a)).DASHSCOPE_API_KEY,good);
 assert(!JSON.stringify(vault.status(a)).includes(good));
 for(const file of fs.readdirSync(dir)){const bytes=fs.readFileSync(path.join(dir,file));assert(!bytes.includes(Buffer.from(good)));assert(!bytes.includes(Buffer.from(other)));}
 vault.remove(a,'bailian');assert.equal(vault.envFor(req(a)).DASHSCOPE_API_KEY,'');assert.equal(vault.envFor(req(b)).DASHSCOPE_API_KEY,other);
});
test('concurrent and detached tasks keep the submitting keys without changing global environment; audit redacts them',async()=>{
 const original=process.env.ARK_API_KEY;
 const tasks=[good,other].map(key=>withCredentials({...process.env,DASHSCOPE_API_KEY:key,ARK_API_KEY:key},()=>new Promise(resolve=>setTimeout(()=>resolve({text:settings().key,image:imageSettings().key,log:redact(key)}),10))));
 const result=await Promise.all(tasks);assert.deepEqual(result.map(r=>[r.text,r.image,r.log]),[[good,good,'[已隐藏]'],[other,other,'[已隐藏]']]);assert.equal(process.env.ARK_API_KEY,original);
 withCredentials({...process.env,DASHSCOPE_API_KEY:'',ARK_API_KEY:''},()=>{assert.equal(settings().key,'');assert.equal(imageSettings().key,'');});
});
test('an in-flight check cannot race a replacement or removal',async t=>{
 const vault=createVault(folder(t)),token='e'.repeat(64);let release;
 const wait=new Promise(resolve=>{release=resolve;});
 const checking=vault.checkAndSave(token,'bailian',good,{fetcher:async()=>{await wait;return new Response(JSON.stringify({data:[]}));}});
 await assert.rejects(vault.checkAndSave(token,'ark',other,{fetcher:success}),/正在检测/);
 assert.throws(()=>vault.remove(token,'bailian'),/正在检测/);release();await checking;
 assert.equal(vault.status(token).bailian.configured,true);assert.equal(vault.status(token).ark.configured,false);
});
async function serverFixture(t){
 const root=folder(t),preload=path.join(root,'provider.cjs');
 fs.writeFileSync(preload,`global.fetch=async(url,opts)=>{if(!String(url).endsWith('/models')||opts.method!=='GET')throw Error('Unexpected provider call');const key=opts.headers.Authorization;await new Promise(r=>setTimeout(r,40));return new Response(JSON.stringify(key.includes('invalid')?{error:{code:'InvalidKey'}}:{data:[{id:'fake-model'}]}),{status:key.includes('invalid')?401:200});};`);
 const child=spawn(process.execPath,['--require',preload,'server.cjs'],{cwd:__dirname,windowsHide:true,env:{...process.env,PLANNER_PORT:'0',PLANNER_OUTPUT_DIR:path.join(root,'runs'),DASHSCOPE_API_KEY:'service-owner-must-not-be-used',ARK_API_KEY:'service-owner-must-not-be-used'},stdio:['ignore','pipe','pipe']});
 t.after(async()=>{if(child.exitCode===null){child.kill();await new Promise(resolve=>child.once('exit',resolve));}});
 const url=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Server timeout')),15000);child.stdout.on('data',b=>{const m=String(b).match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0]);}});child.once('error',reject);});
 return {url,root};
}
test('HTTP clients must configure their own keys; save, clear, reload and origin checks never disclose credentials',async t=>{
 const {url}=await serverFixture(t);
 const initial=await fetch(url+'/api/config'),cookie=initial.headers.get('set-cookie').split(';')[0],config=await initial.json();
 assert.equal(config.configured,false);assert.match(initial.headers.get('set-cookie'),/HttpOnly/);
 assert.equal((await fetch(url+'/api/plan',{method:'POST'})).status,503);
 const request=(provider,key,method='POST',extra={})=>fetch(url+'/api/credentials',{method,headers:{cookie,'Content-Type':'application/json',...extra},body:JSON.stringify({provider,key})});
 let r=await request('bailian',good);assert.equal(r.status,200);assert(!(await r.text()).includes(good));
 await request('ark',other);assert.equal((await (await fetch(url+'/api/config',{headers:{cookie}})).json()).configured,true);
 assert.equal((await (await fetch(url+'/api/config')).json()).configured,false);
 assert.equal((await request('ark','invalid-test-key')).status,400);
 assert.equal((await request('ark',good,'POST',{Origin:'https://another.example'})).status,403);
 assert.equal((await request('ark',good,'POST',{'Sec-Fetch-Site':'cross-site'})).status,403);
 const reveal=(headers={})=>fetch(url+'/api/credentials/reveal',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify({provider:'ark'})});
 assert.equal((await reveal()).status,400);
 assert.equal((await reveal({cookie,Origin:'https://another.example'})).status,403);
 const own=await reveal({cookie});assert.equal(own.headers.get('cache-control'),'no-store');assert.equal((await own.json()).key,other);
 assert.equal((await request('ark',null,'DELETE')).status,200);
 assert.equal((await reveal({cookie})).status,400);
 const state=await (await fetch(url+'/api/credentials',{headers:{cookie}})).json();assert.equal(state.bailian.configured,true);assert.equal(state.ark.configured,false);
});
test('explicit local setup connects a launched browser once without exposing keys to ordinary visitors',async t=>{
 const {url,root}=await serverFixture(t),runs=path.join(root,'runs'),{localLink,redeem}=require('./local-connection.cjs');
 assert.equal(localLink(runs,url),url);
 const token='f'.repeat(64),vault=createVault(path.join(runs,'.credentials'));
 for(const provider of ['bailian','ark'])await vault.checkAndSave(token,provider,good,{fetcher:success});
 fs.writeFileSync(path.join(runs,'.credentials/local-owner.json'),JSON.stringify({token}));
 const link=localLink(runs,url),ticket=new URL(link).hash.slice('#connect='.length);
 assert.throws(()=>redeem(runs,ticket,'192.168.1.50'),/本机/);
 const {chromium}=require('playwright-core'),browser=await chromium.launch({channel:'chrome',headless:true});t.after(()=>browser.close());
 const page=await browser.newPage();await page.goto(link);await page.waitForFunction(()=>document.querySelector('#credentials-open').dataset.connected==='true');
 assert.equal(new URL(page.url()).hash,'');assert.equal(await page.locator('#plan').isDisabled(),false);
 await page.reload();await page.waitForFunction(()=>document.querySelector('#credentials-open').dataset.connected==='true');
 assert.equal((await (await fetch(url+'/api/config')).json()).configured,false);
 assert.equal((await fetch(url+'/api/credentials/local-connect',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticket})})).status,400);
 assert(fs.existsSync(path.join(runs,'.credentials/last-local-connection.json')));
 const expired=localLink(runs,url),expiredTicket=new URL(expired).hash.slice('#connect='.length),claimFile=path.join(runs,'.credentials/claims',require('node:crypto').createHash('sha256').update(expiredTicket).digest('hex')+'.json');
 fs.writeFileSync(claimFile,JSON.stringify({token,expires:0}));assert.throws(()=>redeem(runs,expiredTicket,'127.0.0.1'),/过期/);
});

test('desktop and mobile key UI handles failure, automatic save, refresh, replacement and clearing without model generation',async t=>{
 const {url}=await serverFixture(t),{chromium}=require('playwright-core');
 const browser=await chromium.launch({channel:'chrome',headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(url);await page.waitForFunction(()=>document.querySelectorAll('[name=module]').length===6);
 assert(await page.locator('#plan').isDisabled());await page.locator('#credentials-open').click();
 await page.locator('#key-bailian').fill('invalid-test-key');await page.locator('#key-check-bailian').click();await page.waitForFunction(()=>document.querySelector('#key-status-bailian').textContent.includes('未通过'));
 await page.locator('#key-bailian').fill(good);await page.locator('#key-bailian').press('Enter');await page.waitForFunction(()=>document.querySelector('#key-status-bailian').textContent.includes('已自动保存'));
 assert.equal(await page.locator('#key-bailian').inputValue(),'••••••••••••3456');assert.equal(await page.locator('#key-bailian').evaluate(n=>n.readOnly),true);await page.locator('#key-ark').fill(other);await page.locator('#key-reveal-ark').click();assert.equal(await page.locator('#key-ark').getAttribute('type'),'text');await page.locator('#key-check-ark').click();await page.waitForFunction(()=>document.querySelector('#key-status-ark').textContent.includes('已自动保存'));
 assert.equal(await page.locator('#key-ark').inputValue(),'••••••••••••7654');await page.locator('#credentials-close').click();assert.equal(await page.locator('#plan').isDisabled(),false);
 await page.reload();await page.waitForFunction(()=>document.querySelector('#credentials-open').dataset.connected==='true');await page.locator('#credentials-open').click();await page.waitForFunction(()=>document.querySelector('#key-status-bailian').textContent.includes('已自动保存'));
 assert.equal(await page.locator('#key-bailian').inputValue(),'••••••••••••3456');
 await page.locator('#key-reveal-bailian').click();await page.waitForFunction(()=>document.querySelector('#key-reveal-bailian').textContent==='隐藏');assert.equal(await page.locator('#key-bailian').inputValue(),good);
 await page.locator('#credentials-close').click();await page.locator('#credentials-open').click();await page.waitForFunction(()=>document.querySelector('#key-bailian').readOnly);assert.equal(await page.locator('#key-bailian').inputValue(),'••••••••••••3456');
 await page.locator('#key-check-bailian').click();await page.waitForFunction(()=>document.querySelector('#key-status-bailian').textContent.includes('已自动保存'));
 await page.locator('#key-change-bailian').click();await page.locator('#key-bailian').fill('draft-replacement');await page.locator('#key-change-bailian').click();assert.equal(await page.locator('#key-bailian').inputValue(),'••••••••••••3456');
 const proof=path.join(__dirname,'output/credentials-proof');fs.mkdirSync(proof,{recursive:true});await page.screenshot({path:path.join(proof,'desktop.png')});
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(proof,'mobile.png')});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await page.locator('#key-change-bailian').click();await page.locator('#key-bailian').fill('invalid-replacement');await page.locator('#key-check-bailian').click();await page.waitForFunction(()=>document.querySelector('#key-status-bailian').textContent.includes('仍保留'));
 await page.locator('#key-clear-ark').click();await page.waitForFunction(()=>document.querySelector('#key-status-ark').textContent==='尚未连接');await page.keyboard.press('Escape');assert(await page.locator('#plan').isDisabled());
 const second=await browser.newContext(),guest=await second.newPage();await guest.goto(url);await guest.waitForFunction(()=>document.querySelectorAll('[name=module]').length===6);assert(await guest.locator('#plan').isDisabled());await second.close();assert.deepEqual(errors,[]);
});
