function allowsGraphicOnly(type,treatment,version){
  if(version<2||!['graphic','texture'].includes(treatment))return false;
  return type==='carousel.small'||version>=3&&/^(poster|carousel)\./.test(type);
}
module.exports={allowsGraphicOnly};
