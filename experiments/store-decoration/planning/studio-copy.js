// Display-only vocabulary. Never mutate saved plans, model directions or option IDs.
(function(root){
 const categories={
 "general": [
  "其他商品",
  "没有合适分类时选择"
 ],
 "jewelry": [
  "珠宝饰品",
  "项链、戒指、耳饰、手链等"
 ],
 "apparel": [
  "服装",
  "日常服装及穿搭单品"
 ],
 "footwear": [
  "鞋子",
  "运动鞋、通勤鞋、靴子、凉鞋等"
 ],
 "bags": [
  "箱包",
  "手袋、背包、旅行箱等"
 ],
 "watches": [
  "手表",
  "指针手表、电子手表及表带"
 ],
 "beauty": [
  "美妆洗护",
  "护肤、彩妆、洗护及香水香氛"
 ],
 "food": [
  "食品饮品",
  "生鲜、零食、茶饮及包装食品"
 ],
 "home": [
  "家居用品",
  "床品、餐厨用品及日用收纳"
 ],
 "digital": [
  "数码产品",
  "数码设备、影音产品及配件"
 ],
 "fragrance": [
  "香氛",
  "香水及室内香氛用品"
 ]
};
 const styles={
 "clean": [
  "清爽简约",
  "浅色背景，突出商品本身"
 ],
 "editorial": [
  "杂志风格",
  "人物和商品交替，像翻阅杂志"
 ],
 "playful": [
  "明亮活泼",
  "明亮色块搭配商品拼贴"
 ],
 "luxury": [
  "华丽光影",
  "明暗对比，突出光泽和细节"
 ],
 "soft-gold": [
  "米白浅金",
  "米白背景，搭配少量浅金色"
 ],
 "gallery": [
  "艺术陈列",
  "柔和背景，像展品一样展示商品"
 ],
 "precision": [
  "简约科技",
  "冷白背景，清楚展示产品结构"
 ],
 "worklife": [
  "温暖桌面",
  "自然光线，展示桌面使用场景"
 ],
 "dynamic": [
  "动感撞色",
  "倾斜画面搭配醒目颜色"
 ],
 "urban": [
  "都市穿搭",
  "城市背景，搭配人物穿着展示"
 ],
 "natural": [
  "自然日光",
  "柔和日光，穿搭轻松自然"
 ],
 "street": [
  "街头撞色",
  "大胆色块搭配活力穿搭"
 ],
 "daily": [
  "日常出行",
  "展示鞋型和日常上脚效果"
 ],
 "sport": [
  "活力运动",
  "明快颜色，突出运动氛围"
 ],
 "classic": [
  "经典暖调",
  "温暖光线，突出鞋型和细节"
 ],
 "botanical": [
  "自然绿意",
  "绿植作背景，突出瓶身光影"
 ],
 "salon": [
  "法式暖调",
  "温暖室内，搭配柔和玻璃反光"
 ],
 "pure": [
  "清透简约",
  "明亮浅底，文字少而清楚"
 ],
 "commute": [
  "都市通勤",
  "展示包型和日常携带效果"
 ],
 "vacation": [
  "阳光假日",
  "明亮日光，搭配轻松出游场景"
 ],
 "atelier": [
  "暖调细节",
  "温暖近景，突出纹理和连接细节"
 ],
 "horology": [
  "清晰光影",
  "清楚展示表盘和金属反光"
 ],
 "heritage": [
  "经典暖调",
  "暖色光线，搭配佩戴和单表展示"
 ],
 "fresh": [
  "清透日常",
  "柔和光线，搭配干净台面"
 ],
 "pigment": [
  "色彩拼搭",
  "组合商品颜色，突出表面细节"
 ],
 "ritual": [
  "温暖居家",
  "室内光影，搭配日常使用场景"
 ],
 "graphic": [
  "明快图形",
  "简单图形，呼应商品包装"
 ],
 "market": [
  "缤纷市集",
  "突出食物本色，陈列清楚"
 ],
 "table": [
  "日常餐桌",
  "自然光线，搭配餐桌场景"
 ],
 "gift": [
  "雅致陈列",
  "商品有序排列，画面宽松"
 ],
 "lived-in": [
  "自然居家",
  "展示日常摆放和使用场景"
 ],
 "color-home": [
  "柔彩居家",
  "柔和配色，搭配用品组合"
 ]
};
 const families={
 "signboard": [
  "店铺招牌",
  "在页面顶部展示店铺信息"
 ],
 "navigation": [
  "商品分类",
  "帮顾客快速找到想看的商品"
 ],
 "carousel": [
  "滑动大图",
  "用可切换的图片展示重点"
 ],
 "poster": [
  "主题海报",
  "展示搭配、使用场景或细节"
 ],
 "showcase": [
  "商品展示",
  "集中展示商品，方便浏览"
 ],
 "text": [
  "文字介绍",
  "添加标题、公告或简短介绍"
 ]
};
 const recovery={
 "uncertain": [
  "结果未明",
  "是否生成及计费仍未确认"
 ],
 "copyright": [
  "版权受限",
  "服务方提示存在版权限制"
 ],
 "policy": [
  "审核未过",
  "请检查设计要求和参考图片"
 ],
 "balance": [
  "额度不足",
  "请检查服务账户余额和可用额度"
 ],
 "credentials": [
  "连接异常",
  "请检查服务连接和使用权限"
 ],
 "rate-limit": [
  "服务繁忙",
  "请稍后继续，已有图片已保存"
 ],
 "unavailable": [
  "服务异常",
  "请稍后继续，已有图片已保存"
 ],
 "invalid-request": [
  "请求失败",
  "请查看原因并检查设计设置"
 ]
};
 function config(value){
  if(!value.studio)return value;
  return {...value,studio:{...value.studio,
   modes:value.studio.modes.map(m=>({...m,...(categories[m.id]?{name:categories[m.id][0],scope:categories[m.id][1]}:{}),
    styles:m.styles.map(s=>({...s,...(styles[s.id]?{name:styles[s.id][0],description:styles[s.id][1]}:{})}))})),
   families:value.studio.families.map(f=>({...f,...(families[f.id]?{name:families[f.id][0],description:families[f.id][1]}:{})}))
  }};
 }
 function failure(info){const text=recovery[info.reason||info.category];return text?{title:text[0],message:text[1]}:{title:info.title,message:info.message};}
 const notices={
  '请粘贴完整的 API Key，不能包含空格或换行。':'请粘贴完整的 API Key\n不要包含空格或换行',
  '连接超时或服务暂时不可达，请稍后重新检测。':'连接超时，请稍后检查连接',
  '密钥未通过验证，请检查是否复制完整，以及是否为北京地域的 API Key。':'密钥未通过验证\n请确认复制完整，并使用北京地区密钥',
  '服务暂时限流，请稍后重新检测。':'服务繁忙，请稍后检查连接',
  '服务未返回有效的连接结果，请稍后重新检测。':'连接未成功，请稍后检查连接',
  '尚未保存密钥，请先连接。':'请先填写密钥并连接服务',
  '正在检测连接，请稍候。':'正在连接，请稍候'
 };
 function message(text){let value=String(text||'');for(const [before,after]of Object.entries(notices))value=value.replace(before,after);return value.replaceAll('我的密钥','连接服务');}
 const api={config,failure,message};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.studioCopy=api;
})(typeof window==='undefined'?globalThis:window);
