// Observations from official page structure/accessible content, checked 2026-10-20.
// Methods are options, never compulsory module sequences or product evidence.
const sources={
 rolex:{url:'https://www.rolex.com/watches',observation:'按系列与经典/专业方向组织入口，各系列配有独立表款主视觉。'},
 aesopSkin:{url:'https://www.aesop.com/skin-care.html',observation:'包装浏览、生活情境与按商品类型选择分别展开。'},
 dole:{url:'https://www.dolesunshine.com/us/en/',observation:'按产品形态浏览，同时用食用场景与食谱提供另一条路径。'},
 bonne:{url:'https://bonnemaman.us/',observation:'商品入口按形态组织；食谱按口味与主题浏览，系列横幅与生活内容分担不同用途。'},
 mujiHome:{url:'https://www.muji.eu/home/bedding',observation:'具体用品分类与商品列表组织浏览，空间和织物图片交代使用尺度。'},
 nike:{url:'https://www.nike.com.cn/',observation:'活动专题、系列与按运动项目浏览并存。'},
 ctf:{url:'https://www.ctf.com.cn/zh-hans/jewelry/index.html',observation:'分类入口包括系列、商品类型与送礼场景。'},
 apple:{url:'https://www.apple.com.cn/iphone/',observation:'产品家族比较、重点体验和生态关系分别展开。'},
 cos:{url:'https://www.cos.com/en-us/women/new-arrivals',observation:'新品商品列表中穿插穿搭情境图；浏览入口按服装类型组织。'},
 aesop:{url:'https://www.aesop.com/fragrance/',observation:'香氛按香气类型筛选，并提供Fragrance Finder入口；浏览与选择帮助并存。'},
 loewe:{url:'https://www.loewe.com/int/en/women/bags',observation:'箱包按产品家族与包型分组，系列识别先于细分商品。'},
 ikea:{url:'https://www.ikea.com/us/en/ideas/',observation:'按居住空间、活动与生活需求提供灵感入口。'},
};
const methods=[
 {id:'occasion',name:'按使用情境导购',modes:['general','footwear','bags','apparel','fragrance'],sources:['nike','ikea','aesop'],
  fit:'用户先想知道什么时候、怎样使用；同类商品也有不同情境。',
  organization:'让情境成为入口，每个情境选择真正有关的商品。场景、整体与可见细节可并置，也可逐层展开，不要求每章以横幅起头。',
  images:'用人与商品的尺度/接触关系、场景取景和独立轮廓构图；导航可用有依据的场景切片或线描。情境图不盖满说明。',
  avoid:'没有依据的运动性能、容量、香调或功能不能由情境暗示成事实。'},
 {id:'collection',name:'系列与造型展览',modes:['general','jewelry','bags','fragrance'],sources:['ctf','loewe'],
  fit:'商品有清楚的外形、颜色或系列关系，适合从整体风格深入具体选择。',
  organization:'先呈现一种系列关系，再按不同尺度深入；可以一个重点款带出相关组，也可以数个系列并置。标题由必要的信息决定。',
  images:'完整轮廓与局部有明确的主次，用重复的曲线、色点或字形串联；可以无字大图、群像、细节配对、图形短横幅。',
  avoid:'不虚构品牌历史、贵金属、手工工艺或官方系列名；不同系列不必同台座同背景。'},
 {id:'editorial',name:'穿插式编辑浏览',modes:['general','apparel','footwear','bags','jewelry'],sources:['cos'],
  fit:'商品有搭配或人物尺度关系，用户需要在灵感与挑选之间切换。',
  organization:'将穿搭/携带/佩戴内容嵌入浏览过程，长度和密度不等的段落形成节奏。允许直接以选品开场，再插入一组故事。',
  images:'全身、半身、独立商品、局部与成组关系各有用途；混合单幅与不对称组合，但不重复同一三格骨架。',
  avoid:'不把全部产品做成同一张杂志封面；镜头只表现商品适用的真实使用关系。'},
 {id:'focus',name:'少数重点款深入展开',modes:['general','digital','jewelry','fragrance'],sources:['apple'],
  fit:'少数商品有值得展示的可见形态、结构或使用关系，需要突出差异。',
  organization:'先让用户看见选择理由，再展开整体、使用和细节；比较、横向轮播或连续大图都可成立。页面不必用分类海报循环。',
  images:'高占比主体、干净对比、近景、手部使用各自说明一个点。相邻图之间变化信息与尺度，不仅换背景。',
  avoid:'不复刻科技品牌页面的虚构参数、剖面、测试图；未知功能不能据照片推断。'},
 {id:'selection',name:'让用户更快选择',modes:['general','digital','apparel','footwear','fragrance','bags','jewelry'],sources:['aesop','ctf'],
  fit:'商品选择多、差异可归纳，首要需求是找到适合自己的方向。',
  organization:'先组织可辨识入口，再按外观、搭配或使用条件分支浏览；短图形引导可以放在中段或收束，不重复铺满每一章。',
  images:'入口图可用实物剪影、局部符号、线描或小场景；商品组的尺度与朝向方便比较，重点图片保留明确焦点。',
  avoid:'入口只能来自已知商品；不为了凑四/五格捏造分类，不虚构推荐算法或问卷功能。'},
];
function designResearch(mode){
 const related={watches:['collection','focus','editorial','selection'],beauty:['occasion','focus','selection'],food:['occasion','collection','selection'],home:['occasion','editorial','selection']};
 const categorySources={watches:['rolex'],beauty:['aesopSkin','aesop'],food:['bonne','dole'],home:['mujiHome','ikea']};
 const choices=methods.filter(m=>m.modes.includes(mode)||related[mode]?.includes(m.id)).map(({modes,...m})=>({...m,...(categorySources[mode]?{sources:categorySources[mode]}:{})}));
 const ids=[...new Set(choices.flatMap(m=>m.sources))];
 return {version:2,checkedAt:'2026-10-21',scope:'官方网页内容与结构观察；不是这些网站的完整视觉审计，也不是本店商品证据。',
  sources:Object.fromEntries(ids.map(id=>[id,sources[id]])),methods:choices,
  decision:'先在reason/narrative中说明本店顾客要如何选择、采用或组合哪些方法及原因。也可不采用，提出更适合的原创组织方式。再设计modules，不以方法名机械套顺序。'};
}
module.exports={designResearch,sources,methods};
