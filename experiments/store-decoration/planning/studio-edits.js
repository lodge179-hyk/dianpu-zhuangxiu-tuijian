(() => {
 let open=false,runId=null,moduleId=null,assetId=null,sending=false,composing=false,lastAttempt=null,renderKey='',draftKey='',previewScroll=0;
 const drafts=new Map(),panel=$('edit-panel'),input=$('edit-instruction');
 const module=()=>current?.plan?.modules.find(m=>m.id===moduleId);
 const selectedAssets=()=>assetId?[assetId]:module()?.props.assetIds||[];
 function remember(){if(draftKey)drafts.set(draftKey,input.value);}
 function select(id,asset=null,{scroll=false}={}){
  if(sending||current?.activeLocalEdit)return;
  const m=current?.plan?.modules.find(m=>m.id===id);if(!m||asset&&!m.props.assetIds.includes(asset))return;
  remember();moduleId=id;assetId=asset;draftKey=[current.id,id,asset||'all'].join(':');input.value=drafts.get(draftKey)||'';lastAttempt=null;renderKey='';
  setDetailsOpen($('edit-module-picker'),false);notice('edit-error','');render();
  if(scroll&&innerWidth>800)scrollPreviewTo(id);
 }
 function selection(){try{$('frame').contentWindow.storefrontPreview?.setEditing({enabled:open,moduleId,assetId});}catch{}}
 function toggle(value){
  if(!current?.plan&&value)return;
  if(value&&!open)previewScroll=scrollY;remember();open=value;document.body.classList.toggle('is-editing',open);panel.hidden=!open;
  $('edit-toggle').textContent=open?'结束调整':'局部调整';$('edit-toggle').setAttribute('aria-pressed',String(open));
  if(open&&!moduleId){const latest=[...(current.localEdits||[])].reverse()[0];if(latest)select(latest.moduleId,latest.assetIds.length===1?latest.assetIds[0]:null);}
  render();selection();requestAnimationFrame(()=>{fitPreview();if(!open&&innerWidth<=800&&flowStep===3){if(moduleId)scrollPreviewTo(moduleId);else window.scrollTo({top:previewScroll});}});if(open)panel.scrollIntoView({block:'start',behavior:reduceMotion.matches?'instant':'smooth'});
 }
 function button(text,fn,cls='text-button'){const b=el('button',text,cls);b.type='button';b.onclick=fn;return b;}
 function render(){
  if(!open||!current?.plan)return;
  const m=module(),working=!!current.activeLocalEdit||sending;
  $('edit-module-name').textContent=m?(m.narrative?.chapter||m.purpose):'选择要调整的模块';
  const choices=$('edit-module-options');choices.replaceChildren();
  for(const [index,item]of current.plan.modules.entries()){
   const b=button(String(index+1).padStart(2,'0')+'  '+(item.narrative?.chapter||item.purpose),()=>select(item.id,null,{scroll:true}),'edit-module-option');b.disabled=working;b.setAttribute('aria-current',String(item.id===moduleId));choices.append(b);
  }
  const thumbs=$('edit-targets');thumbs.replaceChildren();
  if(m?.props.assetIds.length){
   const all=button('整个模块',()=>select(m.id),'edit-target');all.setAttribute('aria-pressed',String(!assetId));all.disabled=working;thumbs.append(all);
   for(const [index,id]of m.props.assetIds.entries()){
    const b=button('',()=>select(m.id,id),'edit-target'),img=el('img');img.alt='';img.src=`/runs/${current.id}/assets/${id}.png?v=${current.assetRevisions?.[id]||1}`;b.append(img,el('span',`第 ${index+1} 张`));b.setAttribute('aria-label',`只调整第 ${index+1} 张`);b.setAttribute('aria-pressed',String(assetId===id));b.disabled=working;thumbs.append(b);
   }
  }
  const ready=m&&selectedAssets().every(id=>current.filledAssets.includes(id));
  input.disabled=working||!ready;$('edit-send').disabled=working||!ready||!input.value.trim();
  $('edit-context').textContent=!m?'点击预览中的模块，或从上方选择。':!ready?'选中的图片还未完成，完成后即可调整。':'';
  input.placeholder=m?.props.assetIds.length?'例如：背景再浅一点，保留商品和文字':'例如：把标题改成「夏日新作」';
  const history=(current.localEdits||[]).filter(e=>e.moduleId===moduleId),key=JSON.stringify([moduleId,history,working]);
  if(key!==renderKey){
   renderKey=key;const list=$('edit-messages');list.replaceChildren();
   for(const e of history){
    const entry=el('article',undefined,'edit-exchange'),scope=e.assetIds.length===m.props.assetIds.length?'整个模块':e.assetIds.map(id=>'第 '+(m.props.assetIds.indexOf(id)+1)+' 张').join('、');entry.append(el('small',scope,'edit-fee'),el('p',e.instruction,'edit-user'));
    if(e.message)entry.append(el('p',e.message,'edit-assistant'));
    const status={planning:'正在理解你的调整…',generating:'正在修改，原结果暂时保留…',committing:'正在应用修改…',restoring:'正在恢复…',applied:'已应用',restored:'已恢复修改前的版本',clarify:'请补充说明',failed:'修改未完成',superseded:'已由后续要求替代',proposed:''}[e.status];
    if(status)entry.append(el('p',status,'edit-state'+(['planning','generating','committing'].includes(e.status)?' edit-pending':'')));
    if(e.error)entry.append(el('p',e.error,'edit-failure'));
    if(e.status==='proposed'||e.status==='failed'&&e.canContinue){
     const remaining=Math.max(0,e.quoteFen-e.reservedFen),label=e.status==='failed'?'继续这次修改':'应用修改';
     const b=button(label+(remaining?` · 图片约 ¥${(remaining/100).toFixed(2)}`:''),()=>action(e,'apply'),'primary');b.disabled=working;entry.append(b);
     entry.append(el('small',e.imageCount?`仅调整所选范围内的 ${e.imageCount} 张图片，其他部分保留。`:'只调整模块文字，不生成图片。','edit-fee'));
    }
    if(e.status==='applied'&&e.canRestore){const b=button('恢复修改前',()=>action(e,'restore'));b.disabled=working;entry.append(b);}
    list.append(entry);
   }
   if(history.length)list.scrollTop=list.scrollHeight;
  }
  selection();
 }
 async function action(edit,action){
  if(sending||busy||exporting)return;sending=true;notice('edit-error','');render();
  try{show(await api(`/api/runs/${current.id}/edits/${edit.id}/${action}`,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}));}
  catch(e){notice('edit-error',e.message,true);}finally{sending=false;render();}
 }
 $('edit-form').onsubmit=async event=>{
  event.preventDefault();if(sending||busy||exporting||!module()||!input.value.trim())return;
  const instruction=input.value.trim(),assetIds=selectedAssets(),key=JSON.stringify([current.id,moduleId,assetIds,instruction]);
  if(lastAttempt?.key!==key)lastAttempt={key,id:crypto.randomUUID()};
  sending=true;notice('edit-error','');render();
  try{
   const state=await api(`/api/runs/${current.id}/edits`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId:lastAttempt.id,moduleId,assetIds,instruction})});
   input.value='';drafts.delete(draftKey);lastAttempt=null;show(state);
  }catch(e){notice('edit-error',e.message,true);}finally{sending=false;render();}
 };
 input.oninput=()=>{remember();$('edit-send').disabled=sending||busy||!input.value.trim();};
 input.oncompositionstart=()=>{composing=true;};
 input.oncompositionend=()=>{composing=false;};
 input.onkeydown=e=>{
  if(e.key!=='Enter'||e.shiftKey||e.isComposing||composing||e.keyCode===229)return;
  e.preventDefault();
  if(!e.repeat&&!$('edit-send').disabled)$('edit-form').requestSubmit();
 };
 $('edit-toggle').onclick=()=>toggle(!open);$('edit-close').onclick=()=>toggle(false);
 window.addEventListener('resize',()=>{if(open)requestAnimationFrame(()=>{$('edit-messages').scrollTop=$('edit-messages').scrollHeight;});});
 window.addEventListener('message',event=>{
  if(event.origin!==location.origin||event.source!==$('frame').contentWindow||event.data?.type!=='storefront-select'||event.data.runId!==current?.id||!open)return;
  select(event.data.moduleId,event.data.assetId||null);if(innerWidth<=800)panel.scrollIntoView({block:'start',behavior:'smooth'});
 });
 window.studioEdits={select,selection,close:()=>{if(open)toggle(false);},isOpen:()=>open,sync(state){
  const changed=state?.id!==runId;
  if(changed){remember();runId=state?.id||null;moduleId=assetId=null;draftKey='';input.value='';renderKey='';lastAttempt=null;toggle(false);}
  $('edit-toggle').disabled=!state?.plan||state.status!=='ready'||!!state.activeLocalEdit||exporting;
  if(state?.activeLocalEdit&&!open&&changed){const e=state.localEdits?.find(e=>e.id===state.activeLocalEdit);if(e){moduleId=e.moduleId;assetId=e.assetIds.length===1?e.assetIds[0]:null;}toggle(true);}
  render();
 }};
})();
