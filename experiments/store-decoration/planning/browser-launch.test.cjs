const test=require('node:test'),assert=require('node:assert/strict');
const {openBrowser}=require('./browser-launch.cjs');
test('launcher awaits browser dispatch and passes the URL as one literal argument',async()=>{
 let complete,settled=false;
 const result=openBrowser('http://127.0.0.1:5184',{runner:(file,args,options,callback)=>{
  assert.equal(file,'powershell.exe');assert.equal(args.at(-1),'http://127.0.0.1:5184');assert(args.includes('-File'));assert(!args.includes('-Command'));assert.equal(options.windowsHide,true);complete=callback;
 }}).then(value=>{settled=true;return value;});
 await new Promise(resolve=>setImmediate(resolve));assert.equal(settled,false);complete(null,'chrome.exe\r\n');assert.equal(await result,'chrome.exe');
});
test('browser failure and timeout are visible instead of reporting launch success',async()=>{
 for(const code of ['ENOENT','ETIMEDOUT',1])await assert.rejects(openBrowser('http://127.0.0.1:5184',{runner:(_file,_args,_options,callback)=>callback(Object.assign(Error('failed'),{code}))}),/浏览器未能打开/);
 await assert.rejects(openBrowser("http://127.0.0.1:5184'; bad"),/地址无效/);
});
