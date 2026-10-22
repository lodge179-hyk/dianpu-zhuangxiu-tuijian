(() => {
  const initial=window.__storefrontPreview;
  if(!initial||window.storefrontPreview)return;
  const staticView=new URLSearchParams(location.search).has('static');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const slots=[],carousels=[];
  let editing={enabled:false,moduleId:null,assetId:null};
  let state=initial;
  for(const img of document.querySelectorAll('img[src]')){
    const id=/assets\/([a-z][a-z0-9_-]*)\.png(?:\?|$)/.exec(img.getAttribute('src'))?.[1];
    if(!initial.assets.includes(id))continue;
    const holder=document.createElement('div');holder.className='preview-slot '+img.className.replace(/\bphoto\b/g,'');
    holder.style.cssText=img.style.cssText;holder.dataset.assetId=id;holder.setAttribute('aria-label','图片待生成');
    const skeleton=document.createElement('span');skeleton.className='preview-skeleton';skeleton.setAttribute('aria-hidden','true');
    img.before(holder);holder.append(img,skeleton);img.hidden=false;
    slots.push({id,img,holder,source:img.getAttribute('src').split('?')[0],loaded:false,request:null});
  }
  for(const section of document.querySelectorAll('[data-kind^="carousel."]')){
    const slides=slots.filter(s=>section.contains(s.holder));if(slides.length<2)continue;
    section.setAttribute('aria-roledescription','轮播图');section.tabIndex=0;
    section.classList.add('preview-carousel');
    const c={section,slides,index:0,visible:true,finish:null};
    const pagination=section.querySelector('.carousel-pagination'),dots=[...section.querySelectorAll('[data-carousel-dot]')];
    const show=(index,animate=true)=>{
      c.finish?.();
      const next=(index+slides.length)%slides.length,previous=c.index,direction=index>=previous?1:-1;
      c.index=next;
      dots.forEach((dot,i)=>dot.classList.toggle('is-active',i===next));
      pagination?.setAttribute('aria-label',`第${next+1}张，共${slides.length}张`);
      const settle=()=>slides.forEach((s,i)=>{s.holder.hidden=i!==next;s.holder.setAttribute('aria-hidden',String(i!==next));});
      settle();
      if(!animate||staticView||reduced.matches||next===previous)return;
      const outgoing=slides[previous].holder,incoming=slides[next].holder;
      outgoing.hidden=false;
      const timing={duration:560,easing:'cubic-bezier(.22,.61,.36,1)'};
      const animations=[outgoing.animate([{transform:'translateX(0)'},{transform:`translateX(${-direction*100}%)`}],timing),incoming.animate([{transform:`translateX(${direction*100}%)`},{transform:'translateX(0)'}],timing)];
      const finish=()=>{if(c.finish!==finish)return;c.finish=null;animations.forEach(a=>a.cancel());settle();};
      c.finish=finish;Promise.all(animations.map(a=>a.finished)).then(finish,()=>{});
    };
    if(!staticView){
      section.addEventListener('keydown',e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();show(c.index+(e.key==='ArrowLeft'?-1:1));}});
      let start=null;
      section.addEventListener('pointerdown',e=>{if(!e.target.closest('button'))start={x:e.clientX,y:e.clientY};});
      section.addEventListener('pointerup',e=>{if(start){const dx=e.clientX-start.x,dy=e.clientY-start.y;if(Math.abs(dx)>45&&Math.abs(dx)>Math.abs(dy))show(c.index+(dx>0?-1:1));}start=null;});
      section.addEventListener('pointercancel',()=>{start=null;});
      new IntersectionObserver(entries=>{c.visible=entries[0].isIntersecting;}).observe(section);
    }
    c.show=show;show(0,false);carousels.push(c);
  }
  for(const section of document.querySelectorAll('[data-kind$=".sliding"]'))section.classList.add('preview-scroll');
  const update=next=>{
    if(next.id&&state.id&&next.id!==state.id)return;
    state=next;
    document.documentElement.classList.toggle('preview-paused',!state.active||staticView);
    const filled=new Set(state.filledAssets||[]);
    const waiting=[];
    for(const s of slots){
      const ready=filled.has(s.id);
      s.holder.setAttribute('aria-busy',String(!ready&&state.active));
      if(!ready){s.holder.setAttribute('aria-label',state.failed?'图片尚未完成':state.active?'图片正在生成':'图片待生成');continue;}
      const revision=String(state.versions?.[s.id]||state.revision||'ready');
      if(s.request===revision)continue;
      s.request=revision;
      waiting.push(new Promise(resolve=>{
        const done=()=>{s.loaded=true;s.holder.classList.add('loaded');s.holder.setAttribute('aria-busy','false');s.holder.removeAttribute('aria-label');resolve();};
        s.img.onload=done;s.img.onerror=()=>{s.request=null;s.holder.setAttribute('aria-label','图片加载失败，稍后重试');resolve();};
        s.img.src=s.source+(location.protocol==='file:'?'':'?v='+encodeURIComponent(revision));
        if(s.img.complete&&s.img.naturalWidth)done();
      }));
    }
    return Promise.all(waiting);
  };
  const editableSections=[...document.querySelectorAll('[data-kind]')];
  const originalTabs=new Map(editableSections.map(s=>[s,s.getAttribute('tabindex')]));
  const setEditing=next=>{
    editing=next;document.documentElement.classList.toggle('preview-editing',!!next.enabled);
    for(const section of editableSections){section.classList.toggle('preview-edit-selected',!!next.enabled&&section.id===next.moduleId);if(next.enabled)section.tabIndex=0;else{const tab=originalTabs.get(section);if(tab===null)section.removeAttribute('tabindex');else section.setAttribute('tabindex',tab);}}
    for(const s of slots)s.holder.classList.toggle('preview-asset-selected',!!next.enabled&&s.id===next.assetId);
    if(next.enabled&&next.assetId)for(const c of carousels){const i=c.slides.findIndex(s=>s.id===next.assetId);if(i>=0&&i!==c.index)c.show(i,false);}
  };
  const selectTarget=target=>{const section=target.closest('[data-kind]');if(!section)return;const asset=target.closest('[data-asset-id]');window.parent.postMessage({type:'storefront-select',runId:initial.id,moduleId:section.id,assetId:asset?.dataset.assetId||null},location.origin);};
  if(!staticView&&window.parent!==window){
    document.addEventListener('click',e=>{if(editing.enabled&&e.target.closest('[data-kind]')){e.preventDefault();e.stopPropagation();selectTarget(e.target);}},true);
    document.addEventListener('keydown',e=>{if(editing.enabled&&(e.key==='Enter'||e.key===' ')&&e.target.matches('[data-kind]')){e.preventDefault();selectTarget(e.target);}});
  }
  window.storefrontPreview={update,setEditing};
  // Replacing src cancels the renderer's initial decode(). This preview owns
  // the new loads; an aborted old decode must not reject the ready promise.
  const ready=Promise.resolve(window.experimentReady).catch(()=>{});
  window.experimentReady=Promise.all([ready,update(initial)]).then(()=>{document.documentElement.dataset.ready='true';});
  // An independently opened full preview has no parent polling its state.
  if(!staticView&&window.parent===window&&location.protocol!=='file:'&&initial.id){
    const refresh=async()=>{
      try{
        if(!document.hidden){
          const response=await fetch(`/api/runs/${encodeURIComponent(initial.id)}`);
          if(response.ok){const saved=await response.json();await update({...saved,active:['planning','generating'].includes(saved.status),failed:!!saved.generationError,
            versions:{...Object.fromEntries((saved.batches||[]).flatMap(b=>b.rows.flat().map(id=>[id,saved.assetRevisions?.[id]||saved.generatedSheets?.[b.id]||1]))),...saved.assetRevisions} });}
        }
      }catch{/* Retain the preview and retry only this read-only status request. */}
      if((state.filledAssets||[]).length<initial.assets.length||state.active)setTimeout(refresh,4000);
    };
    setTimeout(refresh,4000);
  }
  if(!staticView&&carousels.length)setInterval(()=>{
    if(document.hidden||reduced.matches||editing.enabled)return;
    for(const c of carousels)if(c.visible&&c.slides.every(s=>s.loaded))c.show(c.index+1);
  },5000);
  reduced.addEventListener('change',()=>{if(reduced.matches)carousels.forEach(c=>c.finish?.());});
})();
