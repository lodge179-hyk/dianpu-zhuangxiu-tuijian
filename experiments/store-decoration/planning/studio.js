'use strict';
const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
const visible=(id,show)=>$(id).classList.toggle('hidden',!show);
// Shared in-flow disclosure: reversing a click starts at the current height,
// and closing content leaves the tab order before its visual transition ends.
const disclosureAnimations=new WeakMap(),reduceMotion=matchMedia('(prefers-reduced-motion: reduce)');
function reveal(content,expanded,finish=()=>{},animate=true){
 const start=content.getBoundingClientRect().height;
 disclosureAnimations.get(content)?.cancel();disclosureAnimations.delete(content);
 content.classList.remove('hidden');content.inert=!expanded;content.style.overflow='';
 const end=expanded?content.getBoundingClientRect().height:0;
 const done=()=>{content.style.overflow='';content.classList.toggle('hidden',!expanded);finish();};
 if(!animate||reduceMotion.matches||start===end){done();return;}
 content.style.overflow='hidden';
 const animation=content.animate([{height:start+'px',opacity:start?1:0},{height:end+'px',opacity:expanded?1:0}],{duration:220,easing:'cubic-bezier(.2,.7,.2,1)'});
 disclosureAnimations.set(content,animation);
 animation.finished.then(()=>{if(disclosureAnimations.get(content)!==animation)return;disclosureAnimations.delete(content);animation.cancel();done();},()=>{});
}
function expandPicker(trigger,content,expanded,animate=true){
 if(trigger.getAttribute('aria-expanded')===String(expanded))return;
 trigger.setAttribute('aria-expanded',String(expanded));reveal(content,expanded,()=>{},animate);
}
function revealOption(list,item){
 const top=item.getBoundingClientRect().top-list.getBoundingClientRect().top+list.scrollTop;
 // The opening animation starts at zero height. Use its final viewport size
 // so the selected first row is not scrolled past while the list unfolds.
 const height=disclosureAnimations.has(list)?Math.min(list.scrollHeight,parseFloat(getComputedStyle(list).maxHeight)||list.scrollHeight):list.clientHeight;
 if(top<list.scrollTop)list.scrollTop=top;
 else if(top+item.offsetHeight>list.scrollTop+height)list.scrollTop=top+item.offsetHeight-height;
}
function setDetailsOpen(details,expanded,animate=true){
 const body=details.querySelector(':scope > .disclosure-content');
 if(!body){details.open=expanded;return;}
 if(details.dataset.expanded===String(expanded))return;
 const wasOpen=details.open;details.dataset.expanded=String(expanded);
 details.querySelector('summary').setAttribute('aria-expanded',String(expanded));
 if(expanded&&!wasOpen){body.classList.add('hidden');details.open=true;}
 reveal(body,expanded,()=>{details.open=expanded;},animate);
}
for(const details of document.querySelectorAll('details')){
 const summary=details.querySelector(':scope > summary'),body=el('div',undefined,'disclosure-content');
 for(const child of [...details.children])if(child!==summary)body.append(child);
 details.append(body);details.dataset.expanded=String(details.open);body.inert=!details.open;
 summary.setAttribute('aria-expanded',String(details.open));
 if(!summary.querySelector('.disclosure-chevron')){const icon=el('span',undefined,'disclosure-chevron');icon.setAttribute('aria-hidden','true');summary.append(icon);}
 summary.addEventListener('click',event=>{event.preventDefault();setDetailsOpen(details,details.dataset.expanded!=='true');});
}
$('upload-spec-trigger').onclick=()=>expandPicker($('upload-spec-trigger'),$('upload-spec'),$('upload-spec-trigger').getAttribute('aria-expanded')!=='true');
let config=null,current=null,busy=false,exporting=false,poll=null,uploadQueue=Promise.resolve(),uploadPending=0,previewKey='',restoreToken=0,uploadRevision=0;
let categoryChosen=false,flowStep=1;
const selectedImages=[];
const missingImageMessage='请先添加至少一张商品图片';
const storage={get:key=>{try{return localStorage.getItem(key);}catch{return null;}},set:(key,value)=>{try{localStorage.setItem(key,value);}catch{}},remove:key=>{try{localStorage.removeItem(key);}catch{}}};
async function api(url,options={}){const response=await fetch(url,options);let data;try{data=await response.json();}catch{throw Error('服务响应异常，请稍后重试。');}if(!response.ok)throw Object.assign(Error(data.error||'操作未完成'),{status:response.status});return data;}
function notice(id,message,error=false){$(id).textContent=message;$(id).classList.toggle('error',error);visible(id,!!message);}
function options(){return {modules:[...document.querySelectorAll('[name=module]:checked')].map(n=>n.value),styleId:document.querySelector('[name=style]:checked')?.value||'auto',preserveProducts:$('preserve-products').checked,shopName:$('shop-name').value.trim()};}
// Illustrations only: this changes neither the generation contract nor saved artwork.
const previewLayouts={editorial:['editorial','urban','classic','salon','atelier','heritage','ritual','table','worklife'],graphic:['playful','street','sport','dynamic','pigment','market','color-home'],gallery:['gallery','horology','pure'],contrast:['luxury','gift'],split:['commute','graphic']};
// Each composition uses the same seven original-photo slots in a fixed viewport.
// Geometry and typography change; source photos and the finished shop do not.
const styleCompositions={
 calm:{hint:'内容居中，字细，间距宽松',hero:[18,62,264,258,8],copy:[150,84,115,138,'middle'],section:[150,426,'middle'],photos:[[50,160,200,144],[30,344,42,36],[96,344,42,36],[162,344,42,36],[228,344,42,36],[28,448,110,82],[162,448,110,82]],rules:'M120 392h60 M28 542h60m74 0h60'},
 editorial:{hint:'图文错落，像翻阅杂志',hero:[12,58,276,244,0],copy:[24,88,133,201,'start'],section:[24,416,'start'],photos:[[126,70,150,224],[28,328,44,44],[94,328,44,44],[160,328,44,44],[226,328,44,44],[24,440,150,96],[190,460,86,76]],rules:'M24 218h54 M24 426h252 M24 547h92m74 0h52'},
 graphic:{hint:'色块分区，大字醒目，内容紧凑',hero:[12,58,276,246,0],copy:[24,82,121,147,'start'],section:[18,411,'start'],photos:[[24,168,252,126],[22,324,56,48],[89,324,56,48],[156,324,56,48],[223,324,56,48],[18,430,104,106],[136,430,146,82]],rules:'M18 384h264 M136 526h146 M18 547h104'},
 gallery:{hint:'大图配少量文字，画面宽松',hero:[30,58,240,224,0],copy:[150,302,338,361,'middle'],section:[18,402,'start'],photos:[[32,66,236,204],[198,492,34,24],[248,492,34,24],[198,524,34,24],[248,524,34,24],[18,420,164,116],[198,420,84,58]],rules:'M132 382h36 M18 547h82'},
 contrast:{hint:'左右对称，字体典雅',hero:[0,54,300,284,0],copy:[150,80,112,132,'middle'],section:[150,440,'middle'],photos:[[38,151,224,164],[30,360,42,36],[96,360,42,36],[162,360,42,36],[228,360,42,36],[30,460,108,76],[162,460,108,76]],rules:'M106 348h88 M30 412h240 M30 547h108m24 0h108'},
 split:{hint:'左右错落，图片大小有变化',hero:[12,58,276,246,0],copy:[24,82,114,140,'start'],section:[22,356,'start'],photos:[[116,154,160,140],[24,174,34,34],[68,174,34,34],[24,236,34,34],[68,236,34,34],[22,382,110,152],[166,382,110,104]],rules:'M22 366h254 M166 502h110 M166 514h64 M22 547h72'}
};
const mobileStylePreview=matchMedia('(max-width:800px)');
function placeStylePreview(){const host=$(mobileStylePreview.matches?'style-preview-inline':'style-preview-desktop');if($('style-preview').parentElement!==host)host.append($('style-preview'));}
mobileStylePreview.addEventListener('change',placeStylePreview);placeStylePreview();
function previewInk(background,preferred){
 const light=hex=>{const values=hex.slice(1).match(/../g).map(n=>parseInt(n,16)/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);return values[0]*.2126+values[1]*.7152+values[2]*.0722;};
 const contrast=color=>{const a=light(color),b=light(background);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);};
 if(contrast(preferred)>=4.5)return preferred;
 return contrast('#17231E')>contrast('#FFFFFF')?'#17231E':'#FFFFFF';
}
const svgNode=(tag,attrs={})=>{const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [key,value] of Object.entries(attrs))n.setAttribute(key,value);return n;};
const svgAttrs=(node,attrs)=>{for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);};
const stylePhotoSlots=Array.from({length:7},()=>{
 const group=svgNode('g',{class:'sample-photo-slot'}),back=svgNode('rect',{class:'sample-photo-back'});group.append(back);$('style-preview-photos').append(group);return {group,back,url:null};
});
function stylePhotoNote(){
 const failed=stylePhotoSlots.some(s=>s.group.dataset.imageState==='error');
 $('style-preview-image-note').textContent=failed?'部分图片打不开，请返回上传图片更换':selectedImages.length?'用原图展示风格，不修改上传图片':'这里只展示风格，最终效果以生成为准';
}
function updateStylePhotos(composition){
 const count=selectedImages.length;$('style-preview').dataset.hasImages=String(count>0);
 // Use all six possible uploads: the lead photo, two product cards and the
 // last four navigation thumbnails. A single upload is reused as-is.
 const indices=[0,...Array.from({length:4},(_,i)=>Math.max(0,count-4)+i),1,2];
 stylePhotoSlots.forEach((slot,i)=>{
  const item=count?selectedImages[indices[i]%count]:null,url=item?.url||null,{group,back}=slot;
  if(slot.url!==url){
   slot.url=url;group.replaceChildren(back);delete group.dataset.imageState;slot.photo=null;slot.fallback=null;
   if(item){
    const photo=svgNode('image',{preserveAspectRatio:'xMidYMid meet'}),fallback=svgNode('text',{'text-anchor':'middle',class:'sample-photo-fallback'});
    slot.photo=photo;slot.fallback=fallback;group.dataset.imageState='loading';
    const finish=state=>{if(slot.url!==url||!photo.isConnected)return;group.dataset.imageState=state;stylePhotoNote();};
    photo.onload=()=>finish('loaded');photo.onerror=()=>finish('error');group.append(photo,fallback);photo.setAttribute('href',url);
   }
  }
  const [x,y,width,height]=composition.photos[i],bounds={x,y,width,height};svgAttrs(back,bounds);
  if(slot.photo)svgAttrs(slot.photo,bounds);
  if(slot.fallback){svgAttrs(slot.fallback,{x:x+width/2,y:y+height/2+3,'font-size':width<60?6:11});slot.fallback.textContent=width<60?'未加载':'图片不可用';}
 });
 stylePhotoNote();
}
function updateStylePreview(mode,{styleId,shopName}){
 const selected=mode.styles.find(s=>s.id===styleId),automatic=!selected,colors=selected?.colors||['#F3F5F2','#526058','#B9C6BD'];
 const darkHero=['luxury','dynamic'].includes(styleId),base=darkHero?colors[2]:colors[0],accent=darkHero?colors[1]:colors[2],hero=darkHero?colors[0]:base;
 const preview=$('style-preview'),title=automatic?'自动搭配':selected.name,layout=Object.entries(previewLayouts).find(([,ids])=>ids.includes(styleId))?.[0]||'calm',composition=styleCompositions[layout];
 preview.dataset.style=automatic?'auto':styleId;preview.dataset.mode=mode.id;preview.dataset.layout=layout;
 for(const [name,value] of Object.entries({base,accent,hero,ink:previewInk(base,colors[1]),'hero-ink':previewInk(hero,colors[1])}))preview.style.setProperty('--sample-'+name,value);
 $('style-preview-title').textContent=title;
 const description=automatic?'根据商品搭配颜色和页面布局':composition.hint;
 if($('style-preview-description').textContent!==description)$('style-preview-description').textContent=description;
 const name=Array.from(shopName||'你的店铺');$('style-preview-shop').textContent=name.length>14?name.slice(0,13).join('')+'…':name.join('');
 const art=preview.querySelector('.style-preview-art'),[x,y,width,height,rx]=composition.hero,[tx,kickerY,titleY,subtitleY,anchor]=composition.copy,[sx,sy,sectionAnchor]=composition.section;
 svgAttrs(art.querySelector('.sample-hero'),{x,y,width,height,rx});
 for(const [selector,y] of [['.sample-kicker',kickerY],['.sample-title',titleY],['.sample-title-second',titleY+37],['.sample-subtitle',subtitleY]])svgAttrs(art.querySelector(selector),{x:tx,y,'text-anchor':anchor});
 art.querySelector('.sample-title').textContent=layout==='editorial'?'精选':'精选系列';art.querySelector('.sample-title-second').textContent=layout==='editorial'?'系列':'';
 art.querySelector('.sample-kicker').textContent=layout==='editorial'?'EDIT / 01':'COLLECTION';art.querySelector('.sample-subtitle').textContent=layout==='editorial'?'日常好物':'发现生活里的质感';
 svgAttrs(art.querySelector('.sample-section-title'),{x:sx,y:sy,'text-anchor':sectionAnchor});art.querySelector('.sample-rule').setAttribute('d',composition.rules);
 updateStylePhotos(composition);
 preview.querySelector('[role=img]').setAttribute('aria-label',`${title}风格预览，${selectedImages.length?'展示你上传的 '+selectedImages.length+' 张原图。':''}${description} 尚未生成店铺设计。`);
}
function updateSummary(){
 if(!config)return;
 const mode=config.studio.modes.find(m=>m.id===$('generation-mode').value),o=options();
 const style=o.styleId==='auto'?'自动搭配':mode.styles.find(s=>s.id===o.styleId)?.name||'自动搭配';
 $('creation-summary').textContent=`${mode.name} · ${style} · ${o.preserveProducts?'保持外观':'创意呈现'}`;
 $('product-presentation-hint').textContent=o.preserveProducts?'按原图保留商品外观和细节':'关闭后，商品外观可能改变';
 $('module-summary').textContent=`${o.modules.length} 项`;
 $('module-selection').textContent=config.studio.families.filter(f=>o.modules.includes(f.id)).map(f=>f.name).join(' · ')||'自动搭配';
 $('category-value').textContent=mode.id==='general'?'通用设计':mode.name;
 $('category-hint').textContent=mode.id==='general'?'不确定选哪类，就选通用设计':mode.scope||'按所选商品类型设计店铺';
 $('category-trigger').title=mode.scope||mode.name;
 $('design-summary').textContent=[style,o.preserveProducts?'保持外观':'创意呈现',o.shopName].filter(Boolean).join(' · ');
 $('design-summary').title=$('design-summary').textContent;
 for(const n of $('category-options').children)n.setAttribute('aria-selected',String(categoryChosen&&n.dataset.value===mode.id));
 $('clear-images').disabled=busy||exporting||(!selectedImages.length&&!uploadPending);
 $('plan').disabled=busy||exporting||uploadPending>0||!config.configured;
 updateStylePreview(mode,o);
 updateFlow();
}
function renderStyles(selected='auto'){
 renderCategories();
 const mode=config.studio.modes.find(m=>m.id===$('generation-mode').value);
 const styles=[{id:'auto',name:'自动搭配',colors:['#E8EDDC','#D4DFC6','#B0C3A1'],description:'根据商品选择配色和排版'},...mode.styles];
 if(!styles.some(s=>s.id===selected))selected='auto';
 $('style-options').replaceChildren();
 for(const style of styles){
  const label=el('label',undefined,'style-option'),radio=el('input'),visual=el('span',undefined,'style-palette');
  radio.type='radio';radio.name='style';radio.value=style.id;radio.checked=style.id===selected;radio.onchange=updateSummary;radio.setAttribute('aria-label',style.name);radio.setAttribute('aria-describedby','style-description-'+style.id);
  visual.setAttribute('aria-hidden','true');
  if(style.id==='auto'){visual.classList.add('style-auto');visual.append(el('span','✦'),el('small','根据商品自动搭配'));}
  else for(const color of style.colors){const swatch=el('i');swatch.style.backgroundColor=color;visual.append(swatch);}
  const heading=el('span',undefined,'style-card-heading'),mark=el('span','✓','style-check'),description=el('small',style.description,'style-description');
  mark.setAttribute('aria-hidden','true');heading.append(el('strong',style.name),mark);description.id='style-description-'+style.id;
  label.append(radio,visual,heading,description);$('style-options').append(label);
 }
 updateSummary();
}
function renderModules(selected=config.studio.defaults.modules){
 $('module-options').replaceChildren();
 for(const item of config.studio.families){const label=el('label',undefined,'module-option'),input=el('input'),copy=el('span');input.type='checkbox';input.name='module';input.value=item.id;input.checked=item.required||selected.includes(item.id);input.disabled=!!item.required;input.onchange=updateSummary;copy.append(el('strong',item.name+(item.required?' · 必选':'')),el('small',item.description));label.append(input,copy);$('module-options').append(label);}
 updateSummary();
}
function lock(value){busy=value;if(value){closeCategory();closeRecent();$('resources-dialog').close();}document.body.classList.toggle('is-busy',value);for(const field of document.querySelectorAll('#studio-form fieldset'))field.disabled=value||exporting;for(const id of ['new-project','recent-runs','download','download-png','download-resources','edit-toggle'])$(id).disabled=value||exporting;for(const n of document.querySelectorAll('.input-remove,.recovery-actions button'))n.disabled=value||exporting;$('plan').textContent=value?'正在生成':'生成设计';updateSummary();}
function viewInput(item){$('viewer-image').src=item.url;$('viewer-image').alt=item.name;$('image-viewer-title').textContent=item.name;$('viewer-meta').textContent=`${item.width} × ${item.height}${item.file?' · '+(item.file.size/1024/1024).toFixed(1)+' MB':''}`;$('image-viewer').showModal();}
$('close-viewer').onclick=()=>$('image-viewer').close();
$('image-viewer').onclick=e=>{if(e.target===$('image-viewer')){const r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)e.target.close();}};
function renderInputs(){
 if(selectedImages.length&&$('form-error').textContent===missingImageMessage)notice('form-error','');
 $('input-list').replaceChildren();$('input-count').textContent=selectedImages.length+' / 6 张';$('upload-surface').classList.toggle('has-images',!!selectedImages.length);$('drop-zone').classList.toggle('has-images',!!selectedImages.length);$('drop-zone').classList.toggle('hidden',selectedImages.length>=6);$('upload-label').textContent='添加图片';updateSummary();
 for(const item of selectedImages){const box=el('div',undefined,'input-item'),preview=el('button',undefined,'input-preview'),img=el('img'),remove=el('button','×','input-remove');img.src=item.url;img.alt=item.name;preview.type='button';preview.setAttribute('aria-label','查看 '+item.name);preview.onclick=()=>viewInput(item);preview.append(img);remove.type='button';remove.setAttribute('aria-label','移除 '+item.name);remove.disabled=busy||exporting;remove.onclick=()=>{if(busy||exporting)return;if(item.file)URL.revokeObjectURL(item.url);selectedImages.splice(selectedImages.indexOf(item),1);renderInputs();};box.append(preview,remove);$('input-list').append(box);}
}
function clearImages(){uploadRevision++;$('image-viewer').close();for(const item of selectedImages)if(item.file instanceof File)URL.revokeObjectURL(item.url);selectedImages.length=0;$('screenshot').value='';notice('upload-errors','');renderInputs();}
$('clear-images').onclick=()=>{if(busy||exporting)return;clearImages();notice('form-error','');$('screenshot').focus();};
function addFiles(files){
 if(busy||exporting)return;
 const incoming=[...files],revision=uploadRevision;uploadPending++;updateSummary();
 uploadQueue=uploadQueue.then(async()=>{
  const errors=[];
  for(const file of incoming){
   if(revision!==uploadRevision)break;
   if(selectedImages.some(i=>i.file&&i.file.name===file.name&&i.file.size===file.size&&i.file.lastModified===file.lastModified))continue;
   if(!['image/png','image/jpeg','image/webp'].includes(file.type)){errors.push(file.name+'：请使用 JPG、PNG 或 WebP 图片');continue;}
   if(file.size>10*1024*1024){errors.push(file.name+'：单张图片不能超过 10 MB');continue;}
   if(selectedImages.length>=6){errors.push('最多上传6张，请先移除多余图片');break;}
   if(selectedImages.reduce((s,i)=>s+(i.file?.size||i.bytes||0),0)+file.size>30*1024*1024){errors.push('图片总大小不能超过 30 MB');continue;}
   const url=URL.createObjectURL(file),img=new Image();img.src=url;
   try{await img.decode();if(revision!==uploadRevision){URL.revokeObjectURL(url);break;}if(Math.min(img.naturalWidth,img.naturalHeight)<80||img.naturalWidth*img.naturalHeight>60000000)throw Error('短边至少80像素，总像素不超6000万');selectedImages.push({file,name:file.name,url,width:img.naturalWidth,height:img.naturalHeight});}
   catch(e){URL.revokeObjectURL(url);errors.push(file.name+'：'+(e.message.includes('80')?e.message:'图片无法打开，请换一张'));}
  }
  if(revision===uploadRevision){renderInputs();notice('upload-errors',errors.join(' '),true);}
 }).finally(()=>{uploadPending--;updateSummary();});
}
$('screenshot').onchange=e=>{addFiles(e.target.files);e.target.value='';};
let dragDepth=0;
for(const name of ['dragenter','dragover'])$('upload-surface').addEventListener(name,e=>{e.preventDefault();if(name==='dragenter')dragDepth++;if(!busy&&!exporting)$('upload-surface').classList.add('dragging');});
for(const name of ['dragleave','drop'])$('upload-surface').addEventListener(name,e=>{e.preventDefault();dragDepth=name==='drop'?0:Math.max(0,dragDepth-1);if(!dragDepth)$('upload-surface').classList.remove('dragging');if(name==='drop')addFiles(e.dataTransfer.files);});
document.addEventListener('paste',e=>{if(e.target.matches('input[type=text],textarea,[contenteditable]'))return;const files=e.clipboardData?.files;if(files?.length){e.preventDefault();addFiles(files);}});
$('generation-mode').onchange=()=>{categoryChosen=true;renderStyles();setDetailsOpen($('design-preferences'),true);};$('preserve-products').onchange=updateSummary;$('shop-name').oninput=updateSummary;
let activeCategory=0;
const categoryModes=()=>config.studio.modes.filter(m=>!m.legacy||m.id===$('generation-mode').value);
function closeCategory(animate=true){expandPicker($('category-trigger'),$('category-options'),false,animate);$('category-trigger').removeAttribute('aria-activedescendant');}
function highlightCategory(index){const list=$('category-options'),items=[...list.children];activeCategory=(index+items.length)%items.length;items.forEach((n,i)=>n.classList.toggle('active',i===activeCategory));const item=items[activeCategory];$('category-trigger').setAttribute('aria-activedescendant',item.id);revealOption(list,item);}
function placeCategories(){$('category-options').style.maxHeight=Math.min(360,innerHeight*.45)+'px';}
function openCategory(){if(!config||busy||exporting)return;placeCategories();expandPicker($('category-trigger'),$('category-options'),true);highlightCategory(categoryModes().findIndex(m=>m.id===$('generation-mode').value));}
function chooseCategory(index,{focus=true}={}){
 if(busy||exporting)return;
 const mode=categoryModes()[index],style=mode.id===$('generation-mode').value?options().styleId:'auto';
 const top=$('category-trigger').getBoundingClientRect().top;
 categoryChosen=true;$('generation-mode').value=mode.id;closeCategory(false);renderStyles(style);setDetailsOpen($('design-preferences'),true,false);
 // Commit the choice and the next pane together, without a shrinking picker
 // and an expanding form competing with browser scroll anchoring.
 const anchor=Math.max(document.querySelector('.flow-nav').offsetHeight+16,top);
 window.scrollBy({top:$('category-trigger').getBoundingClientRect().top-anchor,behavior:'instant'});
 if(focus)$('category-trigger').focus({preventScroll:true});
}
function renderCategories(){
 $('category-options').replaceChildren();categoryModes().forEach((mode,index)=>{const item=el('div',undefined,'category-option');const label=mode.id==='general'?'通用设计':mode.name;item.append(el('span',label),el('small',mode.scope||''));item.setAttribute('aria-label',label);item.id='category-'+mode.id;item.dataset.value=mode.id;item.setAttribute('role','option');item.setAttribute('aria-selected',String(mode.id===$('generation-mode').value));item.onmousedown=e=>e.preventDefault();item.onclick=()=>chooseCategory(index);$('category-options').append(item);});$('category-trigger').disabled=false;
}
$('category-trigger').onclick=()=>{$('category-trigger').getAttribute('aria-expanded')==='true'?closeCategory():openCategory();};
$('category-trigger').onkeydown=e=>{
 const open=$('category-trigger').getAttribute('aria-expanded')==='true';
 if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();if(!open)openCategory();else highlightCategory(e.key==='Home'?0:e.key==='End'?categoryModes().length-1:activeCategory+(e.key==='ArrowDown'?1:-1));}
 else if(e.key==='Enter'||e.key===' '){e.preventDefault();if(open)chooseCategory(activeCategory);else openCategory();}
 else if(e.key==='Escape'){e.preventDefault();closeCategory();}
 else if(e.key==='Tab'&&open)chooseCategory(activeCategory,{focus:false});
};
document.addEventListener('click',e=>{if(!e.target.closest('.category-field'))closeCategory();});
$('category-trigger').onblur=closeCategory;
window.addEventListener('resize',()=>{if($('category-trigger').getAttribute('aria-expanded')==='true')placeCategories();});
let recentItems=[],activeRecent=0;
function closeRecent(){expandPicker($('recent-runs'),$('recent-options'),false);$('recent-runs').removeAttribute('aria-activedescendant');}
function highlightRecent(index){
 if(!recentItems.length)return;
 activeRecent=(index+recentItems.length)%recentItems.length;
 const list=$('recent-options'),nodes=[...list.children];nodes.forEach((n,i)=>n.classList.toggle('active',i===activeRecent));
 const item=nodes[activeRecent];$('recent-runs').setAttribute('aria-activedescendant',item.id);
 revealOption(list,item);
}
function openRecent(){
 if(busy||exporting)return;closeCategory();placeRecent();expandPicker($('recent-runs'),$('recent-options'),true);
 highlightRecent(Math.max(0,recentItems.findIndex(r=>r.id===current?.id)));
}
function placeRecent(){$('recent-options').style.maxHeight=Math.min(320,innerHeight*.4)+'px';}
function chooseRecent(index){const run=recentItems[index];if(!run||busy||exporting)return;closeRecent();restoreRun(run.id);}
async function recentRuns(){
 try{
  recentItems=await api('/api/runs');const list=$('recent-options');list.replaceChildren();
  for(const [i,run]of recentItems.entries()){
   const item=el('div',undefined,'category-option recent-option');item.id='recent-'+run.id;item.dataset.value=run.id;item.setAttribute('role','option');item.setAttribute('aria-selected',String(run.id===current?.id));
   item.append(el('span',run.name),el('small',(run.complete?'已完成 · ':run.status==='ready'?'未完成 · ':'')+new Date(run.createdAt).toLocaleDateString('zh-CN')));item.onmousedown=e=>e.preventDefault();item.onclick=()=>chooseRecent(i);list.append(item);
  }
  if(!recentItems.length)list.append(el('p','暂无作品','recent-empty'));
 }catch{/* History availability does not block the current design. */}
}
$('recent-runs').onclick=()=>$('recent-runs').getAttribute('aria-expanded')==='true'?closeRecent():openRecent();
$('recent-runs').onkeydown=e=>{
 const open=$('recent-runs').getAttribute('aria-expanded')==='true';
 if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();if(!open)openRecent();else highlightRecent(e.key==='Home'?0:e.key==='End'?recentItems.length-1:activeRecent+(e.key==='ArrowDown'?1:-1));}
 else if(e.key==='Enter'||e.key===' '){e.preventDefault();if(open)chooseRecent(activeRecent);else openRecent();}
 else if(e.key==='Escape'){e.preventDefault();closeRecent();}else if(e.key==='Tab')closeRecent();
};
$('recent-runs').onblur=closeRecent;
document.addEventListener('click',e=>{if(!e.target.closest('.recent-picker,#recent-runs'))closeRecent();});
window.addEventListener('resize',()=>{if($('recent-runs').getAttribute('aria-expanded')==='true')placeRecent();});

// Navigation only changes the visible step. Inputs and the saved result remain intact.
const flowPositions=new Map();
function updateFlow(){
 for(const button of document.querySelectorAll('[data-flow-target]')){
  const step=Number(button.dataset.flowTarget);
  button.disabled=step===3?!current:busy||exporting||uploadPending>0||!config||(step===2&&!selectedImages.length);
  if(step===flowStep)button.setAttribute('aria-current','step');else button.removeAttribute('aria-current');
  button.classList.toggle('visited',step<flowStep);
 }
 $('images-next').disabled=busy||exporting||uploadPending>0||!config;
 $('images-next').textContent=uploadPending?'读取图片':'下一步';
 $('direction-back').disabled=busy||exporting;
}
function goFlow(step,{focus=true,scroll=true}={}){
 if(step===2&&!selectedImages.length)step=1;
 if(step===3&&!current)return;
 if(step!==3&&(busy||exporting))return;
 if(step===flowStep){window.studioEdits?.close();return;}
 if(scroll)flowPositions.set(flowStep,{top:scrollY,preview:flowStep===3?(window.studioEdits?.position()||capturePreviewPosition()):null});
 window.studioEdits?.close({restore:false});flowStep=step;document.body.dataset.flowStep=String(step);
 visible('flow-images',step===1);visible('flow-direction',step===2);updateFlow();
 if(step===2)setDetailsOpen($('design-preferences'),true,false);
 fitPreview();const heading=$(step===1?'images-heading':step===2?'direction-heading':'preview-heading-title');
 if(focus)heading.focus({preventScroll:true});
 if(scroll){const saved=flowPositions.get(step);if(saved?.preview)restorePreviewPosition(saved.preview);else window.scrollTo({top:saved?.top??Math.max(0,document.querySelector('.flow-nav').offsetTop-16),behavior:'instant'});}
}
function nextImages(){
 if(busy||exporting||uploadPending||!config)return;
 if(!selectedImages.length){notice('upload-errors',missingImageMessage,true);$('screenshot').focus();return;}
 notice('upload-errors','');goFlow(2);
}
$('images-next').onclick=nextImages;$('direction-back').onclick=()=>goFlow(1);
for(const button of document.querySelectorAll('[data-flow-target]'))button.onclick=()=>goFlow(Number(button.dataset.flowTarget));

const fileData=file=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(Error('图片读取失败'));r.readAsDataURL(file);});
async function inputData(item){if(item.file)return fileData(item.file);const response=await fetch(item.url);if(!response.ok)throw Error('原图无法读取，请重新上传');return fileData(await response.blob());}
$('studio-form').onsubmit=async e=>{
 e.preventDefault();if(busy||exporting||uploadPending)return;
 notice('form-error','');if(flowStep!==2){if(flowStep===1)nextImages();return;}if(!selectedImages.length){goFlow(1);notice('form-error',missingImageMessage,true);notice('upload-errors',missingImageMessage,true);$('screenshot').focus();return;}
 const chosen=options();
 const generationMode=$('generation-mode').value;lock(true);notice('form-error','正在上传图片并准备设计');
 try{const images=await Promise.all(selectedImages.map(async item=>({name:item.name,data:await inputData(item)})));const state=await api('/api/plan',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({images,generationMode,options:chosen})});notice('form-error','');previewKey='';show(state);goFlow(state.status==='needs-input'?1:3);await recentRuns();}
 catch(error){lock(false);notice('form-error',error.message,true);}
};
function fitPreview(){if($('preview-panel').classList.contains('hidden')||!$('preview-canvas').clientWidth)return;const width=Math.min(483,$('preview-canvas').clientWidth),scale=width/483;const actual=$('frame').contentDocument?.querySelector('#shop')?.getBoundingClientRect().height;const nativeHeight=actual??current?.layout?.height??0;const height=Math.ceil(nativeHeight*scale);$('frame').style.height=(Math.ceil(nativeHeight)+1)+'px';$('preview-stage').style.width=width+'px';$('preview-stage').style.height=height+'px';$('frame').style.transform=`scale(${scale})`;}
function capturePreviewPosition(){
 const canvas=$('preview-canvas'),scale=Math.min(483,canvas.clientWidth)/483;
 if(!scale)return null;
 return {runId:current?.id,documentTop:scrollY,nativeTop:canvas.scrollTop/scale};
}
function restorePreviewPosition(position){
 if(!position||position.runId!==current?.id)return;
 const scale=Math.min(483,$('preview-canvas').clientWidth)/483;
 $('preview-canvas').scrollTo({top:Math.max(0,position.nativeTop*scale),behavior:'instant'});
 window.scrollTo({top:position.documentTop,behavior:'instant'});
}
function scrollPreviewTo(id,assetId=null,{returning=false,onlyIfNeeded=false}={}){
 const section=$('frame').contentDocument?.getElementById(id);if(!section)return;
 const target=$('frame').contentWindow.storefrontPreview?.reveal({moduleId:id,assetId})||section;
 const scale=Math.min(483,$('preview-canvas').clientWidth)/483,rect=target.getBoundingClientRect();
 const top=(rect.top+$('frame').contentWindow.scrollY)*scale;
 const behavior=returning||reduceMotion.matches?'instant':'smooth';
 const actions=$('download-actions').getBoundingClientRect();
 const usableBottom=actions.height&&actions.top<innerHeight&&actions.bottom>0?Math.min(innerHeight,actions.top):innerHeight;
 if(onlyIfNeeded){
  const viewTop=Math.max(innerWidth<=800?document.querySelector('.flow-nav').offsetHeight+16:0,$('preview-canvas').getBoundingClientRect().top);
  const viewBottom=Math.min(usableBottom-12,$('preview-canvas').getBoundingClientRect().bottom);
  const screenTop=$('preview-stage').getBoundingClientRect().top+top;
  if(Math.min(viewBottom,screenTop+rect.height*scale)-Math.max(viewTop,screenTop)>Math.min(40,rect.height*scale/2))return;
 }
 $('preview-canvas').scrollTo({top,behavior});
 if(returning){
  const limit=innerWidth<=800?document.querySelector('.flow-nav').offsetHeight+16:16,bottom=usableBottom-16;
  const screenTop=$('preview-stage').getBoundingClientRect().top+top,screenBottom=screenTop+rect.height*scale;
  if(screenTop<limit||screenBottom>bottom)window.scrollBy({top:screenTop<limit?screenTop-limit:Math.min(screenBottom-bottom,screenTop-limit),behavior});
 }
}
function updatePreview(){const state=current;if(!state?.plan)return;try{$('frame').contentWindow.storefrontPreview?.update({
 id:state.id,filledAssets:state.filledAssets||[],active:['planning','generating'].includes(state.status),failed:!!state.generationError,
 versions:{...Object.fromEntries((state.batches||[]).flatMap(b=>b.rows.flat().map(id=>[id,state.assetRevisions?.[id]||state.generatedSheets?.[b.id]||1]))),...state.assetRevisions},
});}catch{/* A new frame will receive its state on load. */}}
const shopSizeObserver=new ResizeObserver(fitPreview);new ResizeObserver(fitPreview).observe($('preview-canvas'));$('frame').onload=()=>{shopSizeObserver.disconnect();const doc=$('frame').contentDocument,shop=doc?.querySelector('#shop');if(doc){const style=doc.createElement('style');style.textContent='html{scrollbar-width:none}html::-webkit-scrollbar{display:none}';doc.head.append(style);}if(shop)shopSizeObserver.observe(shop);fitPreview();updatePreview();window.studioEdits?.selection(true);};
function status(text,error=false){visible('status-card',!!text);$('status-card').classList.toggle('error',error);$('status').textContent=error?'尚未完成':text;visible('error-details',error);$('error-message').textContent=error?text:'';}
function recovery(label,url,body){const b=el('button',label,'primary');b.onclick=async()=>{if(busy||exporting)return;lock(true);try{show(await api(url,{method:'POST',...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})}));}catch(e){lock(false);status(e.message,true);}};$('recovery').append(b);return b;}
function updateGenerationTime(){
 const estimate=window.studioTiming?.whole(current,config?.timing);
 if(estimate){$('preview-guidance').textContent=estimate;$('preview-guidance').title='时间为估算，可能因排队而延长';}
 else $('preview-guidance').removeAttribute('title');
}
setInterval(updateGenerationTime,15000);
function show(state,{navigate=false}={}){
 const changed=current?.id!==state.id;if(changed)flowPositions.clear();current=state;clearTimeout(poll);storage.set('store-planning-run',state.id);history.replaceState(null,'','?run='+state.id);
 const pending=['planning','generating'].includes(state.status),total=state.plan?.assets.length||0,filled=state.plan?.assets.filter(a=>state.filledAssets?.includes(a.id)).length||0,complete=state.status==='ready'&&total>0&&filled===total&&!state.generationError;
 const studio=state.visualProfile?.studio||state.plan?.studio;
 $('result-title').textContent=state.plan?.shop.name||studio?.options.shopName||'店铺预览';$('result-badge').textContent=complete?'已完成':pending?'生成中':state.status==='needs-input'?'补充图片':'等待继续';
 visible('progress',pending);$('progress').dataset.complete=String(complete);const stage=complete?3:['generating','cropping','generation-failed','planned'].includes(state.workflow?.stage)?2:['planning-content','designing','selecting-style'].includes(state.workflow?.stage)?1:state.plan?2:state.recognition?.sufficient?1:0;
 $('progress').dataset.running=String(pending);
 for(const n of document.querySelectorAll('[data-stage]')){n.hidden=Number(n.dataset.stage)>stage;const done=Number(n.dataset.stage)<stage,active=Number(n.dataset.stage)===stage;n.classList.toggle('active',active);n.classList.toggle('done',done);n.querySelector('.step-marker').textContent=done?'✓':'';n.querySelector('.step-state').textContent=done?'已完成':active?(pending?'进行中':'已暂停'):'未开始';if(active)n.setAttribute('aria-current','step');else n.removeAttribute('aria-current');}
 $('progress-message').textContent=complete?'设计已完成，可以查看或下载':pending?(total?'图片陆续完成，可先查看已有结果':'正在分析商品并设计页面'):'进度已保存';$('asset-progress').textContent=total&&!complete?`${filled} / ${total} 张已完成`:'';
 $('generation-progress').max=total||1;$('generation-progress').value=filled;visible('generation-progress',total>0&&!complete);
 $('recovery').replaceChildren();$('recovery-note').textContent='';status('');lock(pending||!!state.activeLocalEdit);if(state.activeLocalEdit)$('result-badge').textContent='修改中';
 if(state.status==='failed'){status(state.error||'已有结果已保存，可以继续',true);if(state.canResumeResearch)recovery('继续完成','/api/runs/'+state.id+'/resume');$('recovery-note').textContent='沿用上次设置继续。\n更改风格或页面内容，请返回设置。';}
 if(state.status==='needs-input'){status(state.workflow?.label||'请补充更清楚的商品图片。',true);$('recovery-note').textContent='返回上传图片，补图后重新生成';}
 if(state.status==='ready'&&(total>filled||state.generationError)){if(state.generationError)status(state.generationError,true);else status(filled?'已有图片已保存':'设计已准备好，可以生成图片');
  const otherSaved=(state.recoverableBatches||[]).filter(b=>b.batchId!==state.generationFailure?.batchId);
  for(const b of otherSaved){const action=recovery(b.kind==='crop'?'重做图片':'恢复图片','/api/runs/'+state.id+'/generate',{batchId:b.batchId,regenerate:b.kind==='crop'});const scope=`${b.imageCount}张图片`;action.setAttribute('aria-label',action.textContent+'，'+scope);action.append(el('small',scope,'recovery-count'));}
  if(state.generationIssueDetails?.length)$('error-message').textContent=state.generationIssueDetails.map(i=>`${i.imageCount} 张图片：${i.message}${i.code?' ['+i.code+']':''}${i.requestId?' 请求编号：'+i.requestId:''}`).join('\n\n');
  if(state.generationError&&state.remainingIndependent){recovery('生成其余','/api/runs/'+state.id+'/generate',{continueOthers:true});$('status').textContent='已有结果已保存，可生成其余图片';}
  if(state.generationFailure?.kind==='crop'){$('status').textContent='排版未完';recovery('恢复排版','/api/runs/'+state.id+'/recover-images');$('recovery-note').textContent='整理已保存图片，不重新生成';
   if(state.cropRecoveryRequests>0){const redo=recovery('重新生成','/api/runs/'+state.id+'/generate',{regenerate:true});redo.className='text-button';redo.title='只重做未完成部分，另行计费';}
  }
  else if(state.generationFailure?.kind==='assembly'){$('status').textContent='页面未完';recovery('恢复页面','/api/runs/'+state.id+'/generate',{regenerate:false});$('recovery-note').textContent='使用已有图片重新整理页面';}
  else if(state.imageRecovery){
   const info=state.imageRecovery,copy=window.studioCopy.failure(info);if(otherSaved.length)$('status').textContent='尚未完成';else if(!state.remainingIndependent)$('status').textContent=copy.title;
   const blockedImages=(state.generationIssueDetails||[]).filter(i=>i.category==='policy').reduce((n,i)=>n+i.imageCount,0);
   const notes=[`已保存 ${filled} / ${total} 张图片`];
   if(otherSaved.length){if(blockedImages)notes.push(`${blockedImages}张未通过${info.reason==='copyright'?'版权':'服务'}审核`);notes.push(`另有${otherSaved.reduce((n,b)=>n+b.imageCount,0)}张可单独${otherSaved.every(b=>b.kind==='crop')?'重做':'恢复'}`,'重做图片另行计费');}
   else if(state.remainingIndependent)notes.push('跳过待处理部分，继续其余图片');
   else if(info.retry==='blocked')notes.push(copy.message,'不会原样重试，请返回设置检查');
   else if(info.retry==='confirm')notes.push('上次结果与计费未确认','重新请求可能再次计费');
   else notes.push(copy.message);
   $('recovery-note').textContent=notes.join('\n');
   if(info.retry==='blocked'){const back=el('button','返回设置',state.remainingIndependent||otherSaved.length?'text-button':'primary');back.type='button';back.onclick=()=>goFlow(2);$('recovery').append(back);}
   else if(!state.remainingIndependent)recovery(info.retry==='confirm'?'确认重试':'继续生成','/api/runs/'+state.id+'/generate',{regenerate:false,...(info.retry==='confirm'?{acknowledgeUncertain:true}:{})});
   const browse=el('button','查看作品','text-button');browse.type='button';browse.onclick=async()=>{await recentRuns();$('recent-runs').scrollIntoView({block:'nearest',behavior:'smooth'});openRecent();$('recent-runs').focus({preventScroll:true});};$('recovery').append(browse);
  }
  else if(state.generationFailure?.kind!=='budget'){recovery(state.generationFailure?.kind==='download'?'取回图片':filled?'继续生成':'生成图片','/api/runs/'+state.id+'/generate',{regenerate:false});$('recovery-note').textContent=state.generationFailure?.kind==='download'?'优先取回已生成图片，不重做。\n恢复后继续生成剩余图片。':'已有结果会保留';}
 }
 const preview=!!state.preview&&!!state.layout;visible('preview-panel',preview);visible('empty-preview',!preview);$('empty-preview').dataset.loading=String(pending);visible('empty-hint',!pending);$('empty-preview').querySelector('[role=img]').setAttribute('aria-label',pending?'正在规划店铺布局':'店铺布局预览占位，尚未生成方案');
 if(preview){$('frame').style.height=Math.ceil(state.layout.height)+'px';const key=state.id+':'+state.plan.modules.map(m=>m.id).join(',')+':'+(state.renderRevision||0);if(key!==previewKey){previewKey=key;$('frame').src=state.preview+'?v='+encodeURIComponent(key);}else updatePreview();requestAnimationFrame(fitPreview);}
 visible('download-actions',preview&&!pending);$('download-resources').disabled=!complete||busy||exporting;$('download-resources').title=complete?'':'图片全部完成后即可下载';for(const n of $('recent-options').children)n.setAttribute('aria-selected',String(n.dataset.value===state.id));if(changed||navigate)goFlow(state.status==='needs-input'?1:3,{focus:false,scroll:false});window.studioEdits?.sync(state);
 $('preview-heading-title').textContent=pending?'正在生成':complete?'设计完成':'店铺预览';
 $('preview-guidance').textContent=complete?'上下滑动查看，可修改或下载':pending?'生成的图片会陆续显示在这里':'进度已保存，可以继续';
 updateGenerationTime();
 if(state.status==='needs-input')notice('upload-errors',state.workflow?.label||'请补充更清楚的商品图片。',true);
 if(pending||state.activeLocalEdit)poll=setTimeout(()=>refresh(state.id),2200);
}
async function refresh(id){try{const state=await api('/api/runs/'+id);if(current?.id===id)show(state);}catch(e){if(current?.id!==id)return;if(!e.status||e.status>=500){status('正在恢复连接，没有重新生成',true);poll=setTimeout(()=>refresh(id),5000);}else{lock(false);status(e.message,true);}}}
async function restoreRun(id){
 if(busy||exporting||uploadPending)return;
 const token=++restoreToken;clearTimeout(poll);lock(true);
 try{const state=await api('/api/runs/'+id);if(token!==restoreToken)return;clearImages();categoryChosen=true;setDetailsOpen($('design-preferences'),false,false);setDetailsOpen($('module-settings'),false,false);const o=state.visualProfile?.studio?.options||config.studio.defaults;$('generation-mode').value=config.studio.modes.some(m=>m.id===state.generationMode)?state.generationMode:'general';$('shop-name').value=o.shopName||'';$('preserve-products').checked=!!o.preserveProducts;renderStyles(o.styleId);renderModules(o.modules);for(const input of state.inputs||[])selectedImages.push({...input,file:null,savedFile:input.file,url:`/runs/${state.id}/${input.file}`});renderInputs();previewKey='';show(state,{navigate:true});}
 catch(e){if(token!==restoreToken)return;if(!e.status||e.status>=500){current={id};lock(true);goFlow(3,{focus:false,scroll:false});status('正在恢复连接，没有重新生成',true);poll=setTimeout(()=>{if(token===restoreToken){busy=false;restoreRun(id);}},5000);}else{lock(false);status(e.message,true);if(flowStep!==3)notice(flowStep===1?'upload-errors':'form-error',e.message,true);}}
}
$('new-project').onclick=()=>{if(!config||busy||exporting||uploadPending)return;++restoreToken;clearTimeout(poll);current=null;window.studioEdits?.sync(null);previewKey='';categoryChosen=false;setDetailsOpen($('design-preferences'),false,false);clearImages();storage.remove('store-planning-run');history.replaceState(null,'','/');$('generation-mode').value='general';$('shop-name').value='';$('preserve-products').checked=false;setDetailsOpen($('module-settings'),false,false);renderStyles();renderModules();for(const id of ['progress','preview-panel','download-actions'])visible(id,false);visible('empty-preview',true);$('empty-preview').dataset.loading='false';visible('empty-hint',true);closeRecent();$('result-title').textContent='店铺预览';$('result-badge').textContent='等待开始';$('download-status').textContent='';status('');notice('form-error','');notice('upload-errors','');lock(false);goFlow(1,{scroll:false});flowPositions.clear();window.scrollTo({top:0,behavior:'instant'});};
async function download(kind){if(busy||exporting||!current)return;$('resources-dialog').close();exporting=true;lock(false);$('download-status').textContent='准备下载';try{const result=await api(`/api/runs/${current.id}/download/${kind}`,{method:'POST'});const link=el('a');link.href=result.url;link.download='';document.body.append(link);link.click();link.remove();$('download-status').textContent=kind==='shop.png'?'长图已开始下载':'图片包已开始下载，解压后查看说明';}catch(e){$('download-status').textContent=e.message+(kind==='shop.png'?' 仍可选择图片打包下载':'');}finally{exporting=false;lock(false);}}
$('download-resources').onclick=()=>{if(!busy&&!exporting&&current)$('resources-dialog').showModal();};$('resources-close').onclick=()=>$('resources-dialog').close();
$('download').onclick=()=>download('materials.zip');$('download-png').onclick=()=>download('shop.png');
async function boot(){
 try{let localConnectionError='';const ticket=new URLSearchParams(location.hash.slice(1)).get('connect');if(ticket){history.replaceState(null,'',location.pathname+location.search);try{await api('/api/credentials/local-connect',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticket})});}catch(error){localConnectionError=error.message;}}config=window.studioCopy.config(await api('/api/config'));if(!config.studio)throw Error('页面已更新，请重启程序');$('generation-mode').replaceChildren();for(const mode of config.studio.modes){const option=el('option',mode.name);option.value=mode.id;$('generation-mode').append(option);}$('generation-mode').disabled=false;renderCategories();renderStyles();renderModules();if(!config.configured)notice('config-notice',localConnectionError||'生成前，请先连接两项服务');window.dispatchEvent(new Event('studio-config-ready'));await recentRuns();const id=new URLSearchParams(location.search).get('run')||storage.get('store-planning-run');if(id&&/^[a-f0-9-]{36}$/.test(id))await restoreRun(id);else lock(false);}
 catch(e){notice('config-notice',e.message||'无法连接程序，请刷新重试',true);}
}
boot();
