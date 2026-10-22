const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawn,spawnSync}=require('node:child_process');
const args=process.argv.slice(2),portIndex=args.indexOf('--port'),port=Number((portIndex<0?process.env.PLANNER_PORT:args[portIndex+1])||5184);
const url=`http://127.0.0.1:${port}`;
async function health(){
 try{const response=await fetch(url+'/api/health',{signal:AbortSignal.timeout(1000)});if(response.ok){const info=await response.json();if(info.application==='chengjing')return info;}return {other:true};}
 catch(e){if(e.cause?.code==='ECONNREFUSED')return null;return {other:true};}
}
async function openBrowser(){
 if(args.includes('--no-open'))return;
 const root=path.resolve(process.env.PLANNER_OUTPUT_DIR||path.join(__dirname,'output/runs'));
 const link=require('./local-connection.cjs').localLink(root,url);
 const browser=await require('./browser-launch.cjs').openBrowser(link);
 console.log(`网页已交给 ${browser || '浏览器'} 打开。`);
}
async function main(){
 if(!Number.isInteger(port)||port<1024||port>65535)throw Error('端口需要在 1024–65535 之间。');
 if(Number(process.versions.node.split('.')[0])<22)throw Error('请先安装 Node.js 22 或更新版本：https://nodejs.org/');
 const existing=await health();
 if(existing?.other)throw Error(`${port} 端口已被其他程序或旧版服务占用。请先关闭该服务，再重新启动；不会结束其他程序。`);
 if(existing){console.log(`服务已经运行：${url}`);await openBrowser();return;}
 const manifest=require('./package.json');
 let installed=true;try{for(const name of Object.keys(manifest.dependencies))require.resolve(name,{paths:[__dirname]});require('sharp');}catch{installed=false;}
 if(!installed){
  console.log('首次启动，正在安装所需组件，请保持联网…');
  const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
  if(!fs.existsSync(npm))throw Error('Node.js 缺少 npm，请重新安装完整的 Node.js LTS。');
  const result=spawnSync(process.execPath,[npm,'ci','--no-audit','--no-fund'],{cwd:__dirname,stdio:'inherit',windowsHide:true,timeout:180000});
  if(result.error||result.status!==0)throw Error('组件安装未完成，请检查网络后重新双击启动文件。');
 }
 const envFile=path.resolve(__dirname,'../../../.env.local');
 if(fs.existsSync(envFile))process.loadEnvFile(envFile);
 const logDir=path.join(__dirname,'output');fs.mkdirSync(logDir,{recursive:true});
 const out=fs.openSync(path.join(logDir,'service.log'),'a'),err=fs.openSync(path.join(logDir,'service.err.log'),'a');
 const child=spawn(process.execPath,['server.cjs'],{cwd:__dirname,env:{...process.env,PLANNER_PORT:String(port),PLANNER_HOST:args.includes('--local-only')?'127.0.0.1':'0.0.0.0'},detached:true,windowsHide:true,stdio:['ignore',out,err]});
 fs.closeSync(out);fs.closeSync(err);
 let startError=null;child.on('error',e=>{startError=e;});child.unref();
 for(let i=0;i<80;i++){
  if(startError)throw Error('服务启动失败，请查看 output/service.err.log。');
  const ready=await health();
  if(ready&&!ready.other){
   console.log(`服务已启动：${url}`);
   if(!args.includes('--local-only'))for(const item of Object.values(os.networkInterfaces()).flat().filter(n=>n.family==='IPv4'&&!n.internal))console.log(`同一 Wi-Fi 的手机可打开：http://${item.address}:${port}`);
   console.log('服务在后台运行，关闭此窗口不会停止。再次双击可重新打开网页。');
   fs.writeFileSync(path.join(logDir,'service-process.json'),JSON.stringify({pid:child.pid,port,startedAt:new Date().toISOString()}));
   await openBrowser();return;
  }
  await new Promise(resolve=>setTimeout(resolve,250));
 }
 throw Error('服务尚未就绪，请查看 experiments/store-decoration/planning/output/service.err.log。');
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
