function allowsGraphicOnly(type,treatment,version){
  if(!(version>=2)||!['graphic','texture'].includes(treatment))return false;
  return type==='carousel.small'||version>=3&&/^(poster|carousel)\./.test(type);
}
function allowsProductFreeVisual(type,treatment,version){
  return ['signboard.default','signboard.classic'].includes(type)||allowsGraphicOnly(type,treatment,version);
}
function allowsProductFreeAsset(plan,asset){
  if(plan.delivery!=='platform-slots-v1'||asset.direction?.role!=='atmosphere'||asset.productReferences?.length)return false;
  const uses=plan.modules.filter(m=>m.props.assetIds.includes(asset.id));
  return uses.length>0&&uses.every(m=>allowsProductFreeVisual(m.type,asset.direction.treatment,plan.studio?.version));
}
function productFreeScope(version){
  return '无商品的招牌背景'+(version>=3?'、纯图形或抽象纹理海报及轮播':version>=2?'、纯图形或抽象纹理短轮播':'');
}
module.exports={allowsGraphicOnly,allowsProductFreeVisual,allowsProductFreeAsset,productFreeScope};
