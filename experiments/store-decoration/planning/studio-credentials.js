(() => {
 const dialog=$('credentials-dialog'),trigger=$('credentials-open');
 let saved={},checking=false;
 function configNotice(){
  const needed=!config.configured,node=$('config-notice');
  notice('config-notice',needed?'生成前，请先连接你自己的密钥。':'');
  node.classList.toggle('key-needed',needed);node.setAttribute('role',needed?'button':'status');node.tabIndex=needed?0:-1;
 }
 function message(id,text,error=false){const node=$(`key-status-${id}`);node.textContent=text;node.classList.toggle('key-error',error);}
 function paint(){
  for(const id of ['bailian','ark']){
   const exists=!!saved[id]?.configured,input=$(`key-${id}`);
   input.placeholder=exists?'已保存；输入新密钥可更换':'粘贴你的 API Key';
   $(`key-clear-${id}`).hidden=!exists;
   $(`key-check-${id}`).textContent=exists&&!input.value.trim()?'重新检测':'检测并保存';
   message(id,input.value.trim()?'检测成功后自动保存':exists?'已连接 · 已自动保存':'尚未连接');
  }
  trigger.dataset.connected=String(!!saved.bailian?.configured&&!!saved.ark?.configured);
 }
 async function refresh(){
  saved=await api('/api/credentials');paint();
  config=await api('/api/config');updateSummary();
  configNotice();
 }
 function setBusy(value){checking=value;for(const n of dialog.querySelectorAll('input,button:not(#credentials-close)'))n.disabled=value;dialog.setAttribute('aria-busy',String(value));}
 trigger.onclick=async()=>{
  dialog.showModal();
  try{await refresh();}catch{message('bailian','无法读取连接状态，请检查服务是否启动。',true);}
 };
 $('credentials-close').onclick=()=>dialog.close();
 dialog.addEventListener('close',()=>{for(const id of ['bailian','ark']){$(`key-${id}`).value='';$(`key-${id}`).type='password';$(`key-reveal-${id}`).textContent='显示';$(`key-reveal-${id}`).setAttribute('aria-pressed','false');}});
 for(const id of ['bailian','ark']){
  const input=$(`key-${id}`);
  input.oninput=()=>{$(`key-check-${id}`).textContent=saved[id]?.configured&&!input.value.trim()?'重新检测':'检测并保存';message(id,input.value.trim()?'检测成功后自动保存':saved[id]?.configured?'已连接 · 已自动保存':'尚未连接');};
  $(`key-reveal-${id}`).onclick=()=>{const show=input.type==='password';input.type=show?'text':'password';$(`key-reveal-${id}`).textContent=show?'隐藏':'显示';$(`key-reveal-${id}`).setAttribute('aria-pressed',String(show));};
  $(`key-form-${id}`).onsubmit=async e=>{
   e.preventDefault();if(checking)return;
   const key=input.value.trim();
   if(!key&&!saved[id]?.configured){message(id,'请先粘贴你的 API Key。',true);input.focus();return;}
   setBusy(true);message(id,'正在检测连接…');
   try{
    await api('/api/credentials',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({provider:id,key})});
    input.value='';input.type='password';$(`key-reveal-${id}`).textContent='显示';$(`key-reveal-${id}`).setAttribute('aria-pressed','false');
    await refresh();
   }catch(error){message(id,error.message+(saved[id]?.configured?' 原已保存密钥仍保留。':''),true);}
   finally{setBusy(false);}
  };
  $(`key-clear-${id}`).onclick=async()=>{
   if(checking)return;setBusy(true);
   try{await api('/api/credentials',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({provider:id})});input.value='';await refresh();}
   catch(error){message(id,error.message,true);}finally{setBusy(false);}
  };
 }
 $('config-notice').addEventListener('click',()=>{if($('config-notice').classList.contains('key-needed'))trigger.click();});
 $('config-notice').addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&$('config-notice').classList.contains('key-needed')){e.preventDefault();trigger.click();}});
 // Let the main app finish configuration without a second startup request.
 function ready(){trigger.disabled=false;trigger.dataset.connected=String(!!config.configured);configNotice();}
 window.addEventListener('studio-config-ready',ready);
 if(config?.studio)ready();
})();
