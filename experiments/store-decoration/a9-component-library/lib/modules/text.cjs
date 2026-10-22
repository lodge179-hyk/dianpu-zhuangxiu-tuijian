const{icons,keys,escape}=require('../core.cjs');
module.exports=function text(c){const m=c.module,d=m.content||{};keys(d,['text'],'text content');keys(m.options,[],'text options');if(d.text===undefined)throw Error('Missing text content');let html='';
const content=String(d.text).split(/\r\n?|\n/).map(line=>line.trim()).filter(Boolean).join('\n');
if(!content)return {html:'',height:0};
if(m.type==='text.single'){html+=c.panel(c.node('ScrollNotice_ScrollNotice.1'),m.id+'.notice.background');html+=c.image(c.node('ScrollNotice_icon.1'),m.id+'.notice.icon',icons.notice);html+=c.text(c.node('ScrollNotice_line.1'),m.id+'.notice.text',d.text);}
else if(m.type==='text.multiline'){
 const panel=c.node('FoldNotice_FoldNotice.1'),copy=c.node('EllipsisText_EllipsisText.1'),font=parseFloat(copy.style['font-size']),lineHeight=parseFloat(copy.style['line-height']);
 // Planning needs a synchronous height estimate. The actual page uses normal
 // browser text flow (including font fallback), never this estimate as a clamp.
 const lines=content.split('\n').reduce((sum,line)=>sum+Math.max(1,Math.ceil(Array.from(line).reduce((n,ch)=>n+(/[\u0000-\u007f]/.test(ch)?.55:1),0)*font/copy.rect[2])),0);
 const textHeight=lines*lineHeight,height=textHeight+36;
 html=`<div style="padding:12px"><div class="component notice-panel" ${c.attrs(m.id+'.notice.background','fixed-background',[12,12,panel.rect[2],textHeight+12])} style="position:relative;background:${panel.style['background-color']};border-radius:${panel.style['border-radius']};padding:6px 12px"><div class="component text multiline notice-copy" ${c.attrs(m.id+'.notice.text','fixed-text',[24,18,copy.rect[2],textHeight])} style="position:relative;font-size:${copy.style['font-size']};font-weight:${copy.style['font-weight']};line-height:${copy.style['line-height']};color:${copy.style.color};overflow-wrap:anywhere">${escape(content)}</div></div></div>`;
 return {html,height,autoHeight:true};
}
else html+=c.text(c.node('EllipsisText_EllipsisText.1'),m.id+'.link.text',d.text);
return{html,height:c.source.height};};
