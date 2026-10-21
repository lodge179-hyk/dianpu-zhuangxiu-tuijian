// Product-facing categories, not industries, sales channels or price segments.
// Legacy IDs remain valid for saved tasks; new selections use the current entry.
const categories = [
  {id:'general',name:'其他商品',scope:'未列出的商品，按上传内容设计'},
  {id:'jewelry',name:'珠宝饰品',scope:'项链、戒指、耳饰、手链等佩戴饰品'},
  {id:'apparel',name:'服装',scope:'日常服装、潮流穿搭；只呈现实际经营款式'},
  {id:'footwear',name:'鞋履',scope:'运动鞋、通勤鞋、靴、凉鞋等'},
  {id:'bags',name:'箱包',scope:'手袋、背包、旅行箱等携带用品'},
  {id:'watches',name:'腕表',scope:'指针式、电子式腕表与表带'},
  {id:'beauty',name:'美妆个护',scope:'护肤、彩妆、洗护及香水香氛'},
  {id:'food',name:'食品饮品',scope:'生鲜、零食、茶饮及包装食品'},
  {id:'home',name:'家居家纺',scope:'床品、织物、餐厨及日用收纳'},
  {id:'digital',name:'数码配件',scope:'消费数码、影音、桌面设备与配件'},
  {id:'fragrance',name:'香氛',scope:'历史任务的香氛方向',legacy:true},
];
const modeNames=Object.fromEntries(categories.map(c=>[c.id,c.name]));
const p=(id,name,colors,description,direction)=>({id,name,colors,description,direction});
const extraStyles={
 watches:[
  p('horology','精密光影',['#F0F2F0','#293639','#9DABA8'],'清楚表盘与层次反光','表壳曲线、刻度与表带连接成为焦点，以大比例整体和斜向近景组织节奏，不默认黑底奢华，不画未知机芯。'),
  p('heritage','温润经典',['#F0E7DB','#584A3C','#AD8F68'],'暖调佩戴与安静静物','暖日光、袖口与腕表尺度关系，光泽不过曝，浏览区保持刻度清楚；不虚构年代、收藏价值与皮革材质。'),
 ],
 beauty:[
  p('fresh','清透日常',['#F5F7F2','#4D6861','#BDCEC0'],'柔光、洁净台面、轻盈容器','按实际护肤洗护商品组织生活关系与独立包装，适度使用水光，不画功效前后对比，不推断成分。'),
  p('pigment','色彩实验室',['#F7E7E1','#64464A','#D87C72'],'色彩组合、质地与利落排字','只对有依据的彩妆表现色彩或质地；其他商品改用包装色与形状，不能把护肤品变成彩妆或臆造试色。'),
  p('ritual','静谧香氛',['#EDE5D8','#5E5145','#A3977A'],'容器、室内光影与生活仪式','香水、蜡烛、扩香按各自形态设计；植物仅是氛围，不代表成分与香调。不把洗护产品改成香水。'),
  p('graphic','明快图形',['#F2F0E7','#393E52','#D6A352'],'包装轮廓、图形节奏、轻快色面','围绕已有包装的轮廓与配色构图，短横幅和近景搭配，不套白色文本板，不添加虚构认证或配方。'),
 ],
 food:[
  p('market','鲜活市集',['#F7F1E1','#45614A','#E3AC56'],'食物本色、干净陈列','以完整食物与可见纹理吸引注意，轻快短横幅与选品组呼应，不把海鲜或茶叶都改成果盘。'),
  p('table','日常餐桌',['#F1E8DA','#6D5541','#BB8961'],'自然侧光、餐桌关系','根据实际品种安排食用或摆放情境；不能从包装推断内馅、配方与烹饪方式，不把所有食物改成熟食。'),
  p('gift','雅致礼序',['#EEE9DE','#3C4745','#AA8760'],'成组包装、清楚主次、克制留白','礼盒只在实际经营时出现；单品以有序组合替代礼盒，不虚构礼赠服务、产地与等级。'),
 ],
 home:[
  p('lived-in','自然居家',['#F2EDE3','#686756','#AAB29B'],'舒展空间、织纹与使用尺度','先判断实际商品属于床品、餐厨或收纳，场景与独立单品交替，空间只为交代尺度，不经营家具时不把家具当主角。'),
  p('color-home','轻彩生活',['#F5EEE3','#547578','#CC957E'],'生活色点、组合陈列','由商品配色延伸柔和色面，织物、器皿、收纳按各自表面表现，避免重复卧室模板与未经证实的材质标签。'),
 ],
};
const extraDefinitions={
 watches:{version:1,label:'腕表',traits:'表盘比例、指针或显示屏、刻度、表冠、表耳、表带连接与可见表面',narrativeExample:'以可辨认的表型提出主题，系列浏览、腕部尺度与外观局部按选择需要展开，不重复珠宝台座或虚构机芯故事。',usageDirection:'可采用自然腕部佩戴或单表静物；表带绕腕方向与连接可信，智能手表仅画已知屏幕，不添加功能。',subjectFocus:'表盘、指针、刻度及表带连接',physical:'表盘刻度均匀可读，表冠位置合理，指针和表带结构连续，同款跨图保持表壳形态和表面配色。未知内部结构不可展示。',bounds:'不从外观推断机芯、精度、防水深度、材质、认证、产地和收藏价值；不因为参考品牌昂贵就升级实际商品。',references:['watches-collection-v1','watches-editorial-v1'],editorialReferences:[{source:'https://www.rolex.com/watches',observed:'按系列与经典/专业方向组织浏览，系列主视觉各有完整入口。',apply:'借系列识别、表盘尺度和反射层次；不继承品牌、独特表型、技术、认证及价值宣称。'}]},
 beauty:{version:1,label:'美妆个护',traits:'实际商品用途分类、容器与包装比例、开合方式、可见质地和色彩',narrativeExample:'按本店实际经营的护肤、彩妆、洗护或香氛建立明确方向，再把日常使用、包装浏览与可见细节联系起来，不强行覆盖全部子类。',usageDirection:'容器静物、日常台面或合适的手部动作由具体商品决定；只有确有依据才表现挤出质地或试色，未知内容不打开包装。',subjectFocus:'容器、瓶口、标签区、可见质地与正确使用位置',physical:'瓶盖、泵头与容器口对应，玻璃折射和液面自然；颜色与质地以资料为准，不用皮肤变化暗示功效。',bounds:'不推断成分、配方、SPF、适用肤质、疗效、过敏安全或留香时长；植物花果是场景意象，不能变成成分证据。医美、药品与美容服务不由商品外观延伸。',references:['beauty-ritual-v1','fragrance-product-v1'],editorialReferences:[{source:'https://www.aesop.com/skin-care.html',observed:'商品形态分类、产品浏览与选择帮助分别展开，情境图片和独立包装并存。',apply:'借清楚的商品入口与生活关系，不复制其肤质建议、配方、功效或包装装潢。'}]},
 food:{version:1,label:'食品饮品',traits:'食品形态、包装、可见颜色与纹理、份量关系及有依据的食用形态',narrativeExample:'用完整食品或包装建立食欲与辨识，按品种或实际食用情境深入，穿插可见纹理与组合选择，不把所有生鲜改成熟食。',usageDirection:'只选择实际可支持的食用或陈列关系；生鲜、干货、饮料和包装零食分别处理，画面道具不自动成为售卖内容。',subjectFocus:'完整食物、包装、盛放关系与可见表面',physical:'水果切面或食品内部仅在资料确认时呈现；餐具承托、液面与食物质地可信，食品与包装数量对应，不添加未提供的配料。',bounds:'不编造产地、新鲜度、保质期、营养成分、无糖有机、功效、认证及冷链承诺；照片不是配料表。只借参考的构图与色彩，不复制包装品牌。',references:['food-selection-v1','food-table-v1'],editorialReferences:[{source:'https://bonnemaman.us/',observed:'按商品形态组织浏览，也以口味、节日及食谱提供选择路径。',apply:'借食物本色、俯拍与餐桌关系，配方、营养与健康宣称不迁移；非水果商品使用自己的形态。'}]},
 home:{version:1,label:'家居家纺',traits:'实际用品类型、整体尺寸关系、织纹或表面、收纳与摆放方式、空间配色',narrativeExample:'根据实际经营用品选择居住情境，用完整使用关系解释尺度，再用局部表面和组合浏览帮助选择；不固定成整屋家装效果图。',usageDirection:'床品用铺陈与织物关系，餐厨用品用餐桌和台面，收纳用可见摆放；房间只提供尺度，不无依据添加功能演示或大量未经营家具。',subjectFocus:'织物边缘、器皿轮廓、连接关系与使用尺度',physical:'织物有自然垂坠和连续纹理，器皿有可信壁厚、透视与接触阴影；同款颜色、纹样、边缘结构在各图保持一致。',bounds:'不从外观推断纤维成分、支数、防螨抗菌、承重、食品接触安全与家具尺寸；建材装修和大型家具不自动纳入家纺用品。',references:['home-room-v1','home-textile-v1'],editorialReferences:[{source:'https://www.muji.eu/home/bedding',observed:'床品以具体用品分类和商品列表组织选择，官方图片包含空间使用与织物单品。',apply:'借空间尺度和织物近景交替，不继承面料、质量、认证和商品文案。'}]},
};
const pageReferences={general:['seafood','flowers'],jewelry:['jewelry'],digital:['seafood','footwear'],apparel:['apparel','kids'],footwear:['footwear','kids'],fragrance:['beauty','flowers'],bags:['bags'],watches:['jewelry'],beauty:['beauty'],food:['seafood'],home:[]};
module.exports={categories,modeNames,extraStyles,extraDefinitions,pageReferences};
