const {execFile}=require('node:child_process');
const path=require('node:path');
function openBrowser(url,{runner=execFile}={}){
 if(!/^http:\/\/127\.0\.0\.1:\d{4,5}\/?(?:#connect=[a-f0-9]{64})?$/.test(url))return Promise.reject(Error('浏览器地址无效。'));
 return new Promise((resolve,reject)=>{
  runner('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'open-browser.ps1'),'-Url',url],{windowsHide:true,timeout:20000},(error,stdout)=>{
   if(error)return reject(Error(`服务已经启动，但浏览器未能打开。请打开 ${url.split('#')[0]}；详细原因请检查浏览器是否安装完整。`));
   resolve(stdout.trim());
  });
 });
}
module.exports={openBrowser};
