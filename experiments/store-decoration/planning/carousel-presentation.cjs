// These slots are full-bleed images. A matte painted into the source cannot be
// removed reliably by cropping when the product extends across its inner edge.
function withCarouselGuidance(prompt,plan,batch){
 const batchIds=new Set(batch.rows.flat());
 const ids=[...new Set((plan.modules||[]).filter(m=>m.type.startsWith('carousel.')).flatMap(m=>m.props.assetIds).filter(id=>batchIds.has(id)))];
 if(!ids.length)return prompt;
 const rule='【轮播图片显示规则；仅适用于 '+ids.join('、')+'，覆盖相冲突的嵌套照片或外框构图】'+
  '每张轮播图的场景或设计背景连续铺满本格目标比例的四边，直接作为最终显示画面。不要把照片缩小后嵌入米色、白色或其他颜色的宽边框、卡纸、相框、画中画；不要用外围纯色条补足比例。参考图中的页面底色、照片外框与留边不属于本格设计，不继承。'+
  '主体和包带等必要部位完整放在本格内，留少量自然场景余量；自然场景中的天空、墙面、光影和构图留白可以保留，不要求放大商品到贴边，也不能裁掉主体来换取铺满。洋红分隔带只在本格画面之外；同批其他模块按各自设计执行。';
 return prompt.includes(rule)?prompt:prompt+'\n\n'+rule;
}
module.exports={withCarouselGuidance};
