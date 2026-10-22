const styles=require('../a9-component-library/lib/styles.snapshot.json');

// The platform identity is an overlay, not a separate blank area in the bitmap.
const signboardGuidance='招牌背景连续铺满整个图片槽位，包括原生头像、店名和数据后方。原生信息及其渐变由平台叠加在背景之上，显示优先级高于图片，不占用额外图片高度；不要为它预留底部空白、纯色条、透明区或单独的信息面板，也不要在图内重画原生控件。背景纹理、光影、场景和商品可延伸到信息层后方；需要完整可读的设计文案放在上部避开控件。';
function signboardPresentation(type){
 if(!['signboard.default','signboard.classic'].includes(type))return null;
 const source=styles[type],overlay=source.nodes.find(n=>n.name==='SignboardInfo_SignboardInfo.1');
 return {component:type,background:{width:source.width,height:source.height,fit:'cover'},identityOverlay:overlay.rect,
  backgroundContinuesBehindIdentity:true,instruction:signboardGuidance};
}
function withSignboardGuidance(prompt,plan,batch){
 const ids=(plan.modules||[]).filter(m=>signboardPresentation(m.type)).flatMap(m=>m.props.assetIds).filter(id=>batch.rows.flat().includes(id));
 if(!ids.length)return prompt;
 const rule='【招牌组件显示规则；覆盖旧方案中的平台留白要求，仅适用于 '+ids.join('、')+'】'+signboardGuidance;
 return prompt.endsWith(rule)?prompt:prompt+'\n\n'+rule;
}
module.exports={signboardGuidance,signboardPresentation,withSignboardGuidance};
