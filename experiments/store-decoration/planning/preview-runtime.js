(() => {
  const initial=window.__storefrontPreview;
  if(!initial||window.storefrontPreview)return;
  const staticView=new URLSearchParams(location.search).has('static');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const slots=[],carousels=[];
  let editing={enabled:false,moduleId:null,assetId:null};
  let state=initial;
  let suppressClickUntil=0;
  // Lock a gesture only after horizontal intent is clear. Vertical gestures
  // remain native page scrolling; taps still select a module in edit mode.
  function horizontalDrag(section,handlers){
    let pointer=null;
    const finish=(event,cancelled=false)=>{
      if(!pointer||event.pointerId!==pointer.id)return;
      const p=pointer;pointer=null;
      section.classList.remove('is-dragging');
      if(p.horizontal){
        suppressClickUntil=performance.now()+400;
        handlers.end(p.dx,performance.now()-p.lastTime>120?0:p.velocity,cancelled);
      }
      handlers.release?.();
      if(section.hasPointerCapture(p.id))section.releasePointerCapture(p.id);
    };
    section.addEventListener('dragstart',event=>event.preventDefault());
    section.addEventListener('pointerdown',event=>{
      if(pointer||event.isPrimary===false||event.button!==0||event.target.closest('button,a,input')||handlers.enabled?.()===false)return;
      suppressClickUntil=0;
      pointer={id:event.pointerId,x:event.clientX,y:event.clientY,lastX:event.clientX,lastTime:performance.now(),dx:0,velocity:0,horizontal:false};
      handlers.hold?.();
    });
    window.addEventListener('pointermove',event=>{
      if(!pointer||event.pointerId!==pointer.id)return;
      const p=pointer,dx=event.clientX-p.x,dy=event.clientY-p.y,now=performance.now();
      if(!p.horizontal){
        if(Math.max(Math.abs(dx),Math.abs(dy))<7)return;
        if(Math.abs(dy)>=Math.abs(dx)){finish(event,true);return;}
        p.horizontal=true;handlers.start();
        section.setPointerCapture(p.id);section.classList.add('is-dragging');
      }
      if(event.cancelable)event.preventDefault();
      p.velocity=(event.clientX-p.lastX)/Math.max(1,now-p.lastTime);p.lastX=event.clientX;p.lastTime=now;p.dx=dx;
      handlers.move(dx);
    },{passive:false});
    window.addEventListener('pointerup',event=>finish(event));
    window.addEventListener('pointercancel',event=>finish(event,true));
    // Touch starts with implicit capture on the image. Its bubbled release is
    // expected when capture moves to this section, not a cancelled gesture.
    section.addEventListener('lostpointercapture',event=>{if(event.target===section)finish(event,true);});
    window.addEventListener('blur',()=>{if(pointer)finish({pointerId:pointer.id},true);});
  }
  if(!staticView)document.addEventListener('click',event=>{
    if(performance.now()<suppressClickUntil&&event.target.closest('.preview-carousel,.preview-scroll')){event.preventDefault();event.stopImmediatePropagation();}
  },true);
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
    const c={section,slides,index:0,visible:true,finish:null,held:false,resumeAt:0};
    const pagination=section.querySelector('.carousel-pagination'),dots=[...section.querySelectorAll('[data-carousel-dot]')];
    const show=(index,animate=true,offset=0)=>{
      c.finish?.();
      const next=(index+slides.length)%slides.length,previous=c.index,direction=index>=previous?1:-1;
      c.index=next;
      dots.forEach((dot,i)=>dot.classList.toggle('is-active',i===next));
      pagination?.setAttribute('aria-label',`第${next+1}张，共${slides.length}张`);
      const settle=()=>slides.forEach((s,i)=>{s.holder.style.transform='';s.holder.hidden=i!==next;s.holder.setAttribute('aria-hidden',String(i!==next));});
      settle();
      if(!animate||staticView||reduced.matches||(next===previous&&!offset))return;
      const outgoing=slides[previous].holder;outgoing.hidden=false;
      const width=outgoing.offsetWidth;
      const rebound=next===previous,travel=rebound?(offset<0?1:-1):direction;
      const incoming=slides[rebound?(previous+travel+slides.length)%slides.length:next].holder;
      outgoing.hidden=false;incoming.hidden=false;
      const timing={duration:offset?300:560,easing:'cubic-bezier(.22,.61,.36,1)'};
      const animations=[outgoing.animate([{transform:`translateX(${offset}px)`},{transform:`translateX(${rebound?0:-travel*width}px)`}],timing),incoming.animate([{transform:`translateX(${travel*width+offset}px)`},{transform:`translateX(${rebound?travel*width:0}px)`}],timing)];
      const finish=()=>{if(c.finish!==finish)return;c.finish=null;animations.forEach(a=>a.cancel());settle();};
      c.finish=finish;Promise.all(animations.map(a=>a.finished)).then(finish,()=>{});
    };
    if(!staticView){
      section.addEventListener('keydown',e=>{if(!c.held&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){e.preventDefault();c.resumeAt=performance.now()+5000;show(c.index+(e.key==='ArrowLeft'?-1:1));}});
      let scale=1,width=0;
      horizontalDrag(section,{
        hold(){c.held=true;},release(){c.held=false;c.resumeAt=performance.now()+5000;},
        start(){c.finish?.();const slide=slides[c.index].holder;width=slide.offsetWidth;scale=slide.getBoundingClientRect().width/width||1;},
        move(dx){
          const offset=Math.max(-width,Math.min(width,dx/scale)),neighbor=(c.index+(dx<0?1:-1)+slides.length)%slides.length;
          slides.forEach((s,i)=>{s.holder.hidden=i!==c.index&&i!==neighbor;s.holder.style.transform=i===c.index?`translateX(${offset}px)`:i===neighbor?`translateX(${(dx<0?width:-width)+offset}px)`:'';});
        },
        end(dx,velocity,cancelled){
          const offset=Math.max(-width,Math.min(width,dx/scale));
          const advance=!cancelled&&(Math.abs(offset)>Math.min(90,width*.18)||(Math.abs(dx)>18&&Math.abs(velocity)>.45));
          show(c.index+(advance?(dx<0?1:-1):0),true,offset);
        },
      });
      new IntersectionObserver(entries=>{c.visible=entries[0].isIntersecting;}).observe(section);
    }
    c.show=show;show(0,false);carousels.push(c);
  }
  for(const section of document.querySelectorAll('[data-kind$=".sliding"]')){
    section.classList.add('preview-scroll');
    if(staticView)continue;
    section.tabIndex=0;section.setAttribute('aria-roledescription','横向滑动列表');
    const available=()=>section.scrollWidth>section.clientWidth+1;
    const mark=()=>section.classList.toggle('can-drag',available());mark();new ResizeObserver(mark).observe(section);
    let left=0,scale=1;
    horizontalDrag(section,{
      enabled:available,
      start(){left=section.scrollLeft;scale=section.getBoundingClientRect().width/section.offsetWidth||1;},
      move(dx){section.scrollLeft=left-dx/scale;},
      end(dx,velocity,cancelled){
        const max=section.scrollWidth-section.clientWidth;
        const projected=Math.max(0,Math.min(max,section.scrollLeft+(cancelled?0:-velocity*100/scale)));
        const photos=[...section.querySelectorAll('.preview-slot')],origin=photos[0]?.offsetLeft||0;
        const points=[0,max,...photos.map(s=>Math.max(0,Math.min(max,s.offsetLeft-origin)))];
        const target=points.reduce((best,point)=>Math.abs(point-projected)<Math.abs(best-projected)?point:best,0);
        section.scrollTo({left:target,behavior:reduced.matches?'instant':'smooth'});
      },
    });
    section.addEventListener('keydown',event=>{if(event.key==='ArrowLeft'||event.key==='ArrowRight'){event.preventDefault();section.scrollBy({left:(event.key==='ArrowLeft'?-1:1)*section.clientWidth*.7,behavior:reduced.matches?'instant':'smooth'});}});
  }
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
  // Reveal the selected image even when it lives in a later carousel slide or
  // outside a horizontal list's viewport. Never scroll the iframe document.
  const reveal=({moduleId,assetId})=>{
    const section=editableSections.find(s=>s.id===moduleId);if(!section)return null;
    const slot=slots.find(s=>s.id===assetId&&section.contains(s.holder));
    if(slot){
      for(const c of carousels){const i=c.slides.indexOf(slot);if(i>=0){c.show(i,false);c.resumeAt=performance.now()+5000;}}
      if(section.classList.contains('preview-scroll')){
        const rect=slot.holder.getBoundingClientRect(),view=section.getBoundingClientRect();
        if(rect.left<view.left||rect.right>view.right)section.scrollTo({left:section.scrollLeft+rect.left-view.left,behavior:'instant'});
      }
    }
    return slot?.holder||section;
  };
  const setEditing=next=>{
    editing=next;document.documentElement.classList.toggle('preview-editing',!!next.enabled);
    for(const section of editableSections){section.classList.toggle('preview-edit-selected',!!next.enabled&&!next.assetId&&section.id===next.moduleId);if(next.enabled)section.tabIndex=0;else{const tab=originalTabs.get(section);if(tab===null)section.removeAttribute('tabindex');else section.setAttribute('tabindex',tab);}}
    for(const s of slots)s.holder.classList.toggle('preview-asset-selected',!!next.enabled&&s.id===next.assetId);
    if(next.enabled&&next.assetId&&next.reveal!==false)reveal(next);
  };
  const selectTarget=target=>{const section=target.closest('[data-kind]');if(!section)return;const asset=target.closest('[data-asset-id]');window.parent.postMessage({type:'storefront-select',runId:initial.id,moduleId:section.id,assetId:asset?.dataset.assetId||null},location.origin);};
  if(!staticView&&window.parent!==window){
    document.addEventListener('click',e=>{if(editing.enabled&&e.target.closest('[data-kind]')){e.preventDefault();e.stopPropagation();selectTarget(e.target);}},true);
    document.addEventListener('keydown',e=>{if(editing.enabled&&(e.key==='Enter'||e.key===' ')&&e.target.matches('[data-kind]')){e.preventDefault();selectTarget(e.target);}});
  }
  window.storefrontPreview={update,setEditing,reveal};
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
    for(const c of carousels)if(c.visible&&!c.held&&performance.now()>=c.resumeAt&&c.slides.every(s=>s.loaded))c.show(c.index+1);
  },5000);
  reduced.addEventListener('change',()=>{if(reduced.matches)carousels.forEach(c=>c.finish?.());});
})();
