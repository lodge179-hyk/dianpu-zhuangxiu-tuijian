// Explicit local setup only. Ordinary web visitors never inherit machine keys.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const privateDir=root=>path.join(root,'.credentials');
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
function localLink(root,url){
 const directory=privateDir(root),ownerFile=path.join(directory,'local-owner.json');
 if(!fs.existsSync(ownerFile))return url;
 const {token}=JSON.parse(fs.readFileSync(ownerFile,'utf8'));
 if(!/^[a-f0-9]{64}$/.test(token))throw Error('本机连接记录无效。');
 const ticket=crypto.randomBytes(32).toString('hex'),folder=path.join(directory,'claims');fs.mkdirSync(folder,{recursive:true});
 for(const name of fs.readdirSync(folder))if(/^[a-f0-9]{64}\.json$/.test(name)){const file=path.join(folder,name);if(Date.now()-fs.statSync(file).mtimeMs>120000)fs.unlinkSync(file);}
 fs.writeFileSync(path.join(folder,digest(ticket)+'.json'),JSON.stringify({token,expires:Date.now()+120000}),{mode:0o600,flag:'wx'});
 return url+'#connect='+ticket;
}
function redeem(root,ticket,remoteAddress){
 if(!['127.0.0.1','::ffff:127.0.0.1','::1'].includes(remoteAddress))throw Error('本机连接只能在启动服务的电脑使用。');
 if(typeof ticket!=='string'||!/^[a-f0-9]{64}$/.test(ticket))throw Error('连接凭证无效，请重新双击启动文件。');
 const directory=privateDir(root),file=path.join(directory,'claims',digest(ticket)+'.json');let data;
 try{data=JSON.parse(fs.readFileSync(file,'utf8'));}catch{throw Error('连接凭证已使用或过期，请重新双击启动文件。');}
 fs.unlinkSync(file);
 if(data.expires<Date.now()||!/^[a-f0-9]{64}$/.test(data.token))throw Error('连接凭证已过期，请重新双击启动文件。');
 fs.writeFileSync(path.join(directory,'last-local-connection.json'),JSON.stringify({connectedAt:new Date().toISOString(),ticketHash:digest(ticket)}),{mode:0o600});
 return data.token;
}
async function configureLocal(root,env=process.env){
 const directory=privateDir(root),vault=require('./credentials.cjs').createVault(directory),token=crypto.randomBytes(32).toString('hex');
 for(const [provider,key] of [['bailian',env.DASHSCOPE_API_KEY],['ark',env.ARK_API_KEY]]){
  if(!key)throw Error('原配置缺少密钥，尚未设置本机连接。');
  await vault.checkAndSave(token,provider,key);
 }
 fs.writeFileSync(path.join(directory,'local-owner.json'),JSON.stringify({token}),{mode:0o600});
 return vault.status(token);
}
module.exports={localLink,redeem,configureLocal};
if(require.main===module)configureLocal(path.resolve(process.env.PLANNER_OUTPUT_DIR||path.join(__dirname,'output/runs'))).then(()=>console.log('已有两项密钥已验证并保存为本机启动连接。')).catch(()=>{console.error('本机连接配置未完成；未启用共享密钥。');process.exitCode=1;});
