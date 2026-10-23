(() => {
 let open=false,runId=null,moduleId=null,assetId=null,sending=false,composing=false,lastAttempt=null,renderKey='',draftKey='',previewPosition=null,selectedDuringEdit=false;
 const drafts=new Map(),panel=$('edit-panel'),input=$('edit-instruction');
 const readings=new Map(),messages=$('edit-messages');let conversationId='',conversationContent='',unread=false;
 const nearLatest=()=>messages.scrollHeight-messages.clientHeight-messages.scrollTop<36;
 function updateLatest(){const atEnd=nearLatest();if(atEnd)unread=false;$('edit-latest').hidden=atEnd;$('edit-latest').textContent=unread?'有新回复 · 查看最新':'回到最新';}
 function rememberReading(){if(conversationId&&open&&!panel.hidden)readings.set(conversationId,{top:messages.scrollTop,following:nearLatest(),unread,content:conversationContent});}
 function latest(){messages.scrollTop=messages.scrollHeight;unread=false;updateLatest();rememberReading();}
 function fitConversation(){const height=Math.round(window.visualViewport?.height||innerHeight);panel.style.setProperty('--edit-viewport-height',height+'px');$('edit-conversation').dataset.compact=String(height<500);}
 function updateTimes(){
  if(!open)return;const follow=nearLatest(),top=messages.scrollTop;
  for(const line of messages.querySelectorAll('[data-edit-time]')){const edit=current?.localEdits?.find(e=>e.id===line.dataset.editTime);line.textContent=window.studioTiming?.local(edit,config?.timing)||'';}
  messages.scrollTop=follow?messages.scrollHeight:top;
 }
 setInterval(updateTimes,15000);
 const module=()=>current?.plan?.modules.find(m=>m.id===moduleId);
 const selectedAssets=()=>assetId?[assetId]:module()?.props.assetIds||[];
 const moduleNames={
  'signboard.default':'氛围招牌','signboard.classic':'经典招牌','signboard.minimal':'极简招牌','signboard.fullscreen':'全屏招牌',
  'navigation.four':'四列分类导航','navigation.five':'五列分类导航',
  'carousel.small':'小图轮播','carousel.medium':'中图轮播','carousel.large':'大图轮播',
  'poster.single':'单图海报','poster.two':'双列海报','poster.three':'三列海报','poster.combo1':'组合海报','poster.combo2':'组合海报','poster.combo3':'组合海报','poster.sliding':'滑动海报',
  'showcase.single':'单列商品橱窗','showcase.two':'双列商品橱窗','showcase.three':'三列商品橱窗','showcase.sliding':'滑动商品橱窗',
  'text.single':'单行公告','text.multiline':'多行公告','text.link':'文字链接'
 };
 const moduleName=m=>moduleNames[m.type]||'店铺模块';
 const imageUrl=id=>`/runs/${current.id}/assets/${id}.png?v=${current.assetRevisions?.[id]||1}`;
 function remember(){if(draftKey)drafts.set(draftKey,input.value);}
 function select(id,asset=null,{scroll=false,preserveView=false}={}){
  if(sending||current?.activeLocalEdit)return;
  const m=current?.plan?.modules.find(m=>m.id===id);if(!m||asset&&!m.props.assetIds.includes(asset))return;
  remember();moduleId=id;assetId=asset;draftKey=[current.id,id,asset||'all'].join(':');input.value=drafts.get(draftKey)||'';lastAttempt=null;
  if(!preserveView)selectedDuringEdit=true;
  // Selection is provisional: keep the list, its scroll position and focus in place.
  notice('edit-error','');render();
  if(!preserveView)selection(true);
  if(scroll&&innerWidth>800)scrollPreviewTo(id,asset);
 }
 function selection(reveal=false){try{$('frame').contentWindow.storefrontPreview?.setEditing({enabled:open,moduleId,assetId,reveal});}catch{}}
 function toggle(value,{restore=true}={}){
  if(!current?.plan&&value)return;
  if(value===open)return;
  let position=previewPosition;
  if(value){previewPosition=capturePreviewPosition();selectedDuringEdit=false;}
  else if(innerWidth>800&&previewPosition){const live=capturePreviewPosition();if(live)position={...live,documentTop:previewPosition.documentTop};}
  remember();rememberReading();open=value;document.body.classList.toggle('is-editing',open);panel.hidden=!open;
  $('edit-toggle').textContent=open?'结束调整':'局部调整';$('edit-toggle').setAttribute('aria-pressed',String(open));
  if(open&&!moduleId){const latest=[...(current.localEdits||[])].reverse()[0];if(latest)select(latest.moduleId,latest.assetIds.length===1?latest.assetIds[0]:null,{preserveView:true});}
  fitConversation();render();selection();
  if(open&&!moduleId)setDetailsOpen($('edit-module-picker'),true,false);
  // Resolve layout and restore once, before painting the new mode. A delayed
  // smooth scroll would show the top of the page before returning to the image.
  fitPreview();
  if(open){const reading=readings.get(conversationId);if(reading)messages.scrollTop=reading.following?messages.scrollHeight:reading.top;updateLatest();}
  if(open){if(innerWidth<=800)window.scrollTo({top:0,behavior:'instant'});}
  else if(restore&&flowStep===3){restorePreviewPosition(position);if(selectedDuringEdit&&moduleId)scrollPreviewTo(moduleId,assetId,{returning:true,onlyIfNeeded:true});}
 }
 function button(text,fn,cls='text-button'){const b=el('button',text,cls);b.type='button';b.onclick=fn;return b;}
 function render(){
  if(!open||!current?.plan)return;
  const m=module(),working=!!current.activeLocalEdit||sending;
  $('edit-module-name').textContent=m?moduleName(m):'选择要调整的模块';
  $('edit-form').hidden=!m;
  const choices=$('edit-module-options'),choicesKey=JSON.stringify([current.id,current.plan.modules.map(m=>[m.id,m.type,m.props.assetIds]),current.filledAssets,current.assetRevisions,working]);
  if(choices.dataset.key!==choicesKey){choices.dataset.key=choicesKey;choices.replaceChildren();for(const [index,item]of current.plan.modules.entries()){
   const name=String(index+1).padStart(2,'0')+'  '+moduleName(item);
   const b=button('',()=>select(item.id,null,{scroll:true}),'edit-module-option');b.setAttribute('aria-label',name);b.disabled=working;b.dataset.moduleId=item.id;
   const thumb=el('span',undefined,'edit-option-thumb'),id=item.props.assetIds[0];
   if(id&&current.filledAssets.includes(id)){const img=el('img');img.alt='';img.src=imageUrl(id);thumb.append(img);}else thumb.textContent=id?'待完成':'文字';
   const info=el('span',undefined,'edit-option-info');info.append(el('span',name),el('small',item.props.assetIds.length?`${item.props.assetIds.length} 张图片`:'文字模块'));b.append(thumb,info);choices.append(b);
  }}
  for(const b of choices.children)b.setAttribute('aria-current',String(b.dataset.moduleId===moduleId));
  const thumbs=$('edit-targets'),targetsKey=JSON.stringify([m?.id,m?.props.assetIds,working]);
  if(thumbs.dataset.key!==targetsKey){thumbs.dataset.key=targetsKey;thumbs.replaceChildren();
  if(m?.props.assetIds.length){
   const all=button('整个模块',()=>select(m.id,null,{scroll:true}),'edit-target');all.dataset.assetId='';all.disabled=working;thumbs.append(all);
   for(const [index,id]of m.props.assetIds.entries()){
    const b=button(`第 ${index+1} 张`,()=>select(m.id,id,{scroll:true}),'edit-target');b.setAttribute('aria-label',`只调整第 ${index+1} 张`);b.dataset.assetId=id;b.disabled=working;thumbs.append(b);
   }
  }}
  for(const b of thumbs.children)b.setAttribute('aria-pressed',String(b.dataset.assetId===(assetId||'')));
  const ready=m&&selectedAssets().every(id=>current.filledAssets.includes(id));
  input.disabled=working||!ready;$('edit-send').disabled=working||!ready||!input.value.trim();
  $('edit-context').textContent=!m?(innerWidth<=800?'从上方选择模块，再选择要修改的图片。':'点击右侧预览中的图片，或从上方选择模块。'):!ready?'选中的图片还未完成，完成后即可调整。':'';
  const preview=$('edit-selection-preview');preview.replaceChildren();
  if(m){
   const ids=selectedAssets(),scope=assetId?`第 ${m.props.assetIds.indexOf(assetId)+1} 张`:'整个模块';
   $('edit-selection-title').textContent=moduleName(m)+' · '+scope;
   $('edit-conversation-target').textContent=moduleName(m)+' · '+scope;
   $('edit-scope-heading').hidden=!m.props.assetIds.length;
   const columns=ids.length>4?3:Math.min(2,Math.max(1,ids.length));
   preview.style.setProperty('--preview-columns',columns);
   preview.style.setProperty('--preview-rows',Math.min(2,Math.max(1,Math.ceil(ids.length/columns))));
   for(const id of ids){
    const figure=el('figure'),number=m.props.assetIds.indexOf(id)+1;
    if(current.filledAssets.includes(id)){const img=el('img');img.src=imageUrl(id);img.alt=`${moduleName(m)}，第 ${number} 张`;figure.append(img);}else figure.append(el('span','图片尚未完成','edit-preview-waiting'));
    figure.append(el('figcaption',`第 ${number} 张`));preview.append(figure);
   }
   if(!ids.length)preview.append(el('p',m.props.text||current.plan.shop?.name||moduleName(m),'edit-text-preview'));
   $('edit-scope-description').textContent=assetId?`本次范围：第 ${m.props.assetIds.indexOf(assetId)+1} 张图片及其文字。`:ids.length?`本次范围：整个模块，包含 ${ids.length} 张图片及模块文字。`:'本次范围：此模块的文字，不生成图片。';
  }
  input.placeholder=m?.props.assetIds.length?'例如：背景再浅一点，保留商品和文字':'例如：把标题改成「夏日新作」';
  const history=(current.localEdits||[]).filter(e=>e.moduleId===moduleId),content=JSON.stringify(history),key=JSON.stringify([moduleId,history,working]);
  if(key!==renderKey){
   const nextId=[current.id,moduleId].join(':');
   rememberReading();const reading=readings.get(nextId)||{top:0,following:true,unread:false};
   unread=reading.unread||(!reading.following&&content!==reading.content);
   conversationId=nextId;conversationContent=content;renderKey=key;const list=messages;list.replaceChildren();
   for(const e of history){
    const entry=el('article',undefined,'edit-exchange'),scope=e.assetIds.length===m.props.assetIds.length?'整个模块':e.assetIds.map(id=>'第 '+(m.props.assetIds.indexOf(id)+1)+' 张').join('、');entry.append(el('small',scope,'edit-fee'),el('p',e.instruction,'edit-user'));
    if(e.message)entry.append(el('p',e.message,'edit-assistant'));
    const status={planning:'正在理解你的调整…',generating:'正在修改，原结果暂时保留…',committing:'正在应用修改…',restoring:'正在恢复…',applied:'已应用',restored:'已恢复修改前的版本',clarify:'请补充说明',failed:'修改未完成',superseded:'已由后续要求替代',proposed:''}[e.status];
    if(status)entry.append(el('p',status,'edit-state'+(['planning','generating','committing'].includes(e.status)?' edit-pending':'')));
    const estimate=window.studioTiming?.local(e,config?.timing);if(estimate){const line=el('p',estimate,'edit-estimate');line.dataset.editTime=e.id;line.setAttribute('aria-live','off');line.title='按待修改图片数和近期耗时估算，实际时间会随排队与画面复杂度变化。';entry.append(line);}
    if(e.error)entry.append(el('p',e.error,'edit-failure'));
    if(e.status==='proposed'||e.status==='failed'&&e.canContinue){
     const remaining=Math.max(0,e.quoteFen-e.reservedFen),label=e.status==='failed'?'继续这次修改':'应用修改';
     const b=button(label+(remaining?` · 图片约 ¥${(remaining/100).toFixed(2)}`:''),()=>action(e,'apply'),'primary');b.disabled=working;entry.append(b);
     entry.append(el('small',e.imageCount?`仅调整所选范围内的 ${e.imageCount} 张图片，其他部分保留。`:'只调整模块文字，不生成图片。','edit-fee'));
    }
    if(e.status==='applied'&&e.canRestore){const b=button('恢复修改前',()=>action(e,'restore'));b.disabled=working;entry.append(b);}
    list.append(entry);
   }
   if(!history.length)list.append(el('p','回复会显示在这里，可以继续补充调整要求。','edit-history-empty'));
   list.scrollTop=reading.following?list.scrollHeight:reading.top;updateLatest();rememberReading();
  }
  updateTimes();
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
  latest();sending=true;notice('edit-error','');render();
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
 messages.addEventListener('scroll',()=>{if(!open||panel.hidden)return;updateLatest();rememberReading();});$('edit-latest').onclick=latest;
 function resizeConversation(){
  if(!open)return;rememberReading();const reading=readings.get(conversationId),previous=parseFloat(panel.style.getPropertyValue('--edit-viewport-height'));fitConversation();
  if(reading?.following)messages.scrollTop=messages.scrollHeight;updateLatest();
  const viewport=window.visualViewport,height=viewport?.height||innerHeight;
  if(height<previous&&document.activeElement===input){const bottom=$('edit-conversation').getBoundingClientRect().bottom,limit=(viewport?.offsetTop||0)+height-12;if(bottom>limit)window.scrollBy({top:bottom-limit,behavior:'instant'});}
 }
 window.addEventListener('resize',()=>{if(open)requestAnimationFrame(()=>{resizeConversation();render();});});
 window.visualViewport?.addEventListener('resize',resizeConversation);
 window.addEventListener('message',event=>{
  if(event.origin!==location.origin||event.source!==$('frame').contentWindow||event.data?.type!=='storefront-select'||event.data.runId!==current?.id||!open)return;
  select(event.data.moduleId,event.data.assetId||null);if(innerWidth<=800)panel.scrollIntoView({block:'start',behavior:'smooth'});
 });
 window.studioEdits={select,selection,close:options=>{if(open)toggle(false,options);},position:()=>open?previewPosition:null,isOpen:()=>open,sync(state){
  const changed=state?.id!==runId;
  if(changed){remember();runId=state?.id||null;moduleId=assetId=null;draftKey='';input.value='';renderKey='';lastAttempt=null;previewPosition=null;selectedDuringEdit=false;toggle(false);readings.clear();conversationId=conversationContent='';unread=false;}
  $('edit-toggle').disabled=!state?.plan||state.status!=='ready'||!!state.activeLocalEdit||exporting;
  if(state?.activeLocalEdit&&!open&&changed){const e=state.localEdits?.find(e=>e.id===state.activeLocalEdit);if(e){moduleId=e.moduleId;assetId=e.assetIds.length===1?e.assetIds[0]:null;}toggle(true);}
  render();
 }};
})();
