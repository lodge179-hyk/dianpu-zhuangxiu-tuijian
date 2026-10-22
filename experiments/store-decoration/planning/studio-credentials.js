(() => {
 const dialog=$('credentials-dialog'),trigger=$('credentials-open'),ids=['bailian','ark'];
 let saved={},checking=false;
 const editing={},revealed={};
 function configNotice(){
  const needed=!config.configured,node=$('config-notice');
  notice('config-notice',needed?'生成前，请先连接你自己的密钥。':'');
  node.classList.toggle('key-needed',needed);node.setAttribute('role',needed?'button':'status');node.tabIndex=needed?0:-1;
 }
 function message(id,text,error=false){const node=$(`key-status-${id}`);node.textContent=text;node.classList.toggle('key-error',error);}
 function paintProvider(id){
  const exists=!!saved[id]?.configured,input=$(`key-${id}`),stored=exists&&!editing[id];
  input.readOnly=stored;input.dataset.saved=String(stored);
  if(stored)input.value=revealed[id]||saved[id].maskedKey||'••••••••••••';
  input.type=stored||revealed[id]?'text':'password';
  input.placeholder=exists?'粘贴新的 API Key':'粘贴你的 API Key';
  $(`key-clear-${id}`).hidden=!exists;$(`key-change-${id}`).hidden=!exists;
  $(`key-change-${id}`).textContent=editing[id]?'取消更换':'更换密钥';
  $(`key-check-${id}`).textContent=stored?'重新检测':'检测并保存';
  $(`key-reveal-${id}`).textContent=revealed[id]?'隐藏':'显示';
  $(`key-reveal-${id}`).setAttribute('aria-pressed',String(!!revealed[id]));
  message(id,stored?'已连接 · 已自动保存':editing[id]?'新密钥检测成功后替换，原密钥仍可用。':input.value.trim()?'检测成功后自动保存':'尚未连接');
 }
 function applyState(state){
  saved=state;ids.forEach(paintProvider);
  const connected=!!saved.bailian?.configured&&!!saved.ark?.configured;
  trigger.dataset.connected=String(connected);
  config={...config,configured:connected,plannerConfigured:!!saved.bailian?.configured,imageConfigured:!!saved.ark?.configured};
  updateSummary();configNotice();
 }
 async function refresh(){applyState(await api('/api/credentials'));}
 function setBusy(value){checking=value;for(const n of dialog.querySelectorAll('input,button:not(#credentials-close)'))n.disabled=value;dialog.setAttribute('aria-busy',String(value));}
 trigger.onclick=async()=>{
  dialog.showModal();setBusy(true);
  try{await refresh();}catch{message('bailian','无法读取连接状态，请检查服务是否启动。',true);}finally{setBusy(false);}
 };
 $('credentials-close').onclick=()=>dialog.close();
 dialog.addEventListener('close',()=>{for(const id of ids){delete revealed[id];paintProvider(id);}});
 for(const id of ids){
  const input=$(`key-${id}`);
  input.oninput=()=>{message(id,editing[id]?'新密钥检测成功后替换，原密钥仍可用。':'检测成功后自动保存');};
  $(`key-change-${id}`).onclick=()=>{
   editing[id]=!editing[id];delete revealed[id];input.value='';paintProvider(id);if(editing[id])input.focus();
  };
  $(`key-reveal-${id}`).onclick=async()=>{
   if(checking)return;
   if(revealed[id]){delete revealed[id];paintProvider(id);return;}
   if(!input.readOnly){revealed[id]=true;input.type='text';$(`key-reveal-${id}`).textContent='隐藏';$(`key-reveal-${id}`).setAttribute('aria-pressed','true');return;}
   setBusy(true);
   try{const result=await api('/api/credentials/reveal',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({provider:id})});if(dialog.open){revealed[id]=result.key;paintProvider(id);}}
   catch(error){message(id,error.message,true);}finally{setBusy(false);}
  };
  $(`key-form-${id}`).onsubmit=async e=>{
   e.preventDefault();if(checking)return;
   // Never send the masked saved display as a credential.
   const key=input.readOnly?'':input.value.trim();
   if(!key&&!input.readOnly){message(id,'请先粘贴你的 API Key。',true);input.focus();return;}
   setBusy(true);message(id,'正在检测连接…');
   try{
    const state=await api('/api/credentials',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({provider:id,key})});
    editing[id]=false;delete revealed[id];applyState(state);
   }catch(error){message(id,error.message+(saved[id]?.configured?' 原已保存密钥仍保留。':''),true);}
   finally{setBusy(false);}
  };
  $(`key-clear-${id}`).onclick=async()=>{
   if(checking)return;setBusy(true);
   try{const state=await api('/api/credentials',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({provider:id})});editing[id]=false;delete revealed[id];input.value='';applyState(state);}
   catch(error){message(id,error.message,true);}finally{setBusy(false);}
  };
 }
 $('config-notice').addEventListener('click',()=>{if($('config-notice').classList.contains('key-needed'))trigger.click();});
 $('config-notice').addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&$('config-notice').classList.contains('key-needed')){e.preventDefault();trigger.click();}});
 function ready(){trigger.disabled=false;trigger.dataset.connected=String(!!config.configured);configNotice();}
 window.addEventListener('studio-config-ready',ready);
 if(config?.studio)ready();
})();
