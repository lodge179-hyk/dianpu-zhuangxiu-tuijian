const fs=require('node:fs'),path=require('node:path');
const defaults={batch:[60,180],localImage:[45,180],preparation:[120,360],typicalBatches:7};
const cache=new Map();
function read(file){try{if(fs.statSync(file).size>256*1024)return null;return JSON.parse(fs.readFileSync(file,'utf8'));}catch{return null;}}
function files(folder){try{return fs.readdirSync(folder,{withFileTypes:true});}catch{return [];}}
function modified(folder){try{return fs.statSync(folder).mtimeMs;}catch{return 0;}}
function range(values,fallback,padding=0){
 if(values.length<3)return fallback;
 const sorted=values.sort((a,b)=>a-b),q=p=>sorted[Math.min(sorted.length-1,Math.floor((sorted.length-1)*p))];
 return [Math.max(30,Math.floor(q(.25)*.8+padding)),Math.max(60,Math.ceil(q(.9)*1.4+padding))];
}
// Read only bounded, successful timing audits. Prompts, images and credentials
// never enter the public configuration; failed calls do not train the estimate.
function timingProfile(root,now=Date.now()){
 const prior=cache.get(root);if(prior&&now-prior.at<60000)return prior.value;
 const groups={batch:[],localImage:[],preparation:[]},counts=[];
 const folders=files(root).filter(d=>d.isDirectory()&&/^[a-f0-9-]{36}$/.test(d.name)).map(d=>({folder:path.join(root,d.name),modified:modified(path.join(root,d.name))})).sort((a,b)=>b.modified-a.modified).slice(0,12);
 for(const {folder}of folders){
  let preparation=0;const batches=new Set();
  for(const file of files(folder).filter(f=>f.isFile()&&f.name.endsWith('-call.json'))){
   const a=read(path.join(folder,file.name));if(a?.status!=='completed'||!Number.isFinite(a.durationMs)||a.durationMs<1000||a.durationMs>1800000)continue;
   if(a.provider==='volcengine'){groups.batch.push(a.durationMs/1000);batches.add(file.name.replace(/-attempt-\d+-call.json$/,''));}
   else if(/^(recognition|content|design|layout-repair|research|style)(-|\.)/.test(file.name))preparation+=a.durationMs/1000;
  }
  if(preparation>=30&&preparation<=1800)groups.preparation.push(preparation);
  if(batches.size)counts.push(batches.size);
  for(const edit of files(path.join(folder,'edits')).filter(d=>d.isDirectory()&&/^[a-f0-9-]{36}$/.test(d.name)).slice(-20)){
   const dir=path.join(folder,'edits',edit.name);
   for(const file of files(dir).filter(f=>f.isFile()&&f.name.endsWith('-call.json'))){const a=read(path.join(dir,file.name));if(a?.provider==='volcengine'&&a.status==='completed'&&Number.isFinite(a.durationMs)&&a.durationMs>=1000&&a.durationMs<=600000)groups.localImage.push(a.durationMs/1000);}
  }
 }
 counts.sort((a,b)=>a-b);
 const value={batch:range(groups.batch,defaults.batch,15),localImage:range(groups.localImage,defaults.localImage,10),preparation:range(groups.preparation,defaults.preparation,15),typicalBatches:counts.length?Math.min(10,counts[Math.floor(counts.length/2)]):defaults.typicalBatches,samples:{batch:groups.batch.length,localImage:groups.localImage.length,preparation:groups.preparation.length}};
 cache.set(root,{at:now,value});return value;
}
module.exports={timingProfile,defaults};
