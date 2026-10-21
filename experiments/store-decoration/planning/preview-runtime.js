(() => {
  const initial=window.__storefrontPreview;
  if(!initial||window.storefrontPreview)return;
  const staticView=new URLSearchParams(location.search).has('static');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const slots=[],carousels=[];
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
    const c={section,slides,index:0,playing:!reduced.matches,hover:false,focused:false,visible:true,dots:[]};
    const show=index=>{c.index=(index+slides.length)%slides.length;slides.forEach((s,i)=>{s.holder.hidden=i!==c.index;s.holder.setAttribute('aria-hidden',String(i!==c.index));});c.dots.forEach((d,i)=>d.setAttribute('aria-current',String(i===c.index)));};
    if(!staticView){
      const bar=document.createElement('div');bar.className='preview-carousel-controls';
      const button=(label,text,fn,cls='')=>{const b=document.createElement('button');b.type='button';b.setAttribute('aria-label',label);b.textContent=text;b.className=cls;b.onclick=fn;bar.append(b);return b;};
      button('上一张','‹',()=>show(c.index-1));
      slides.forEach((_,i)=>c.dots.push(button(`查看第${i+1}张`,'',()=>show(i),'slide-dot')));
      button('下一张','›',()=>show(c.index+1));
      const play=button(c.playing?'暂停轮播':'播放轮播',c.playing?'Ⅱ':'▶',()=>{c.playing=!c.playing;play.textContent=c.playing?'Ⅱ':'▶';play.setAttribute('aria-label',c.playing?'暂停轮播':'播放轮播');},'play-control');
      section.append(bar);
      section.onmouseenter=()=>{c.hover=true;};section.onmouseleave=()=>{c.hover=false;};
      section.addEventListener('focusin',()=>{c.focused=true;});section.addEventListener('focusout',e=>{c.focused=section.contains(e.relatedTarget);});
      section.addEventListener('keydown',e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();show(c.index+(e.key==='ArrowLeft'?-1:1));}});
      let start=null;
      section.addEventListener('pointerdown',e=>{if(!e.target.closest('button'))start={x:e.clientX,y:e.clientY};});
      section.addEventListener('pointerup',e=>{if(start){const dx=e.clientX-start.x,dy=e.clientY-start.y;if(Math.abs(dx)>45&&Math.abs(dx)>Math.abs(dy))show(c.index+(dx>0?-1:1));}start=null;});
      section.addEventListener('pointercancel',()=>{start=null;});
      new IntersectionObserver(entries=>{c.visible=entries[0].isIntersecting;}).observe(section);
    }
    c.show=show;show(0);carousels.push(c);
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
  window.storefrontPreview={update};
  // Replacing src cancels the renderer's initial decode(). This preview owns
  // the new loads; an aborted old decode must not reject the ready promise.
  const ready=Promise.resolve(window.experimentReady).catch(()=>{});
  window.experimentReady=Promise.all([ready,update(initial)]).then(()=>{document.documentElement.dataset.ready='true';});
  // An independently opened full preview has no parent polling its state.
  if(window.parent===window&&location.protocol!=='file:'&&initial.active){
    const refresh=async()=>{
      try{
        if(!document.hidden){
          const response=await fetch(`/api/runs/${encodeURIComponent(initial.id)}`);
          if(response.ok){const saved=await response.json();await update({...saved,active:saved.status==='generating',failed:!!saved.generationError,
            versions:Object.fromEntries((saved.batches||[]).flatMap(b=>b.rows.flat().map(id=>[id,saved.assetRevisions?.[id]||saved.generatedSheets?.[b.id]||1]))) });}
        }
      }catch{/* Retain the preview and retry only this read-only status request. */}
      if(state.active)setTimeout(refresh,4000);
    };
    setTimeout(refresh,4000);
  }
  if(!staticView&&carousels.length)setInterval(()=>{
    if(document.hidden||reduced.matches)return;
    for(const c of carousels)if(c.playing&&!c.hover&&!c.focused&&c.visible&&c.slides.every(s=>s.loaded))c.show(c.index+1);
  },5000);
})();
