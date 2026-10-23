const fs=require('fs'),path=require('path'),sharp=require('sharp');
const {imageSettings,MODEL}=require('./ark-image-provider.cjs');
const {writeJson,recoverSheet}=require('./qwen-provider.cjs');
const {costFen,pricing,sizeFor}=require('./image-budget.cjs');
const {prepareProductReferences}=require('./product-references.cjs');
const {signboardPresentation}=require('./signboard-presentation.cjs');

async function inputsFor(run,asset){
  const current=path.join(run.folder,'assets',asset.id+'.png');
  const bytes=await sharp(fs.readFileSync(current)).resize({width:2400,height:2400,fit:'inside',withoutEnlargement:true}).png().toBuffer();
  const original=await prepareProductReferences(run.folder,{studio:run.state.plan.studio,productReferences:asset.productReferences||[]},1);
  return {images:['data:image/png;base64,'+bytes.toString('base64'),...original.images],records:original.records};
}
function quoteImage(plan,asset){
  const count=1+(plan.studio?.options.preserveProducts?new Set((asset.productReferences||[]).map(r=>r.imageIndex)).size:0);
  const size=sizeFor(plan,{rows:[[asset.id]]},2048*2048);
  return {size,inputImageCount:count,reservedFen:costFen(size,count),pricingVersion:pricing.version};
}
async function editImage(run,folder,change,{fetcher=fetch,onRequest=()=>{}}={}){
  const asset=run.state.plan.assets.find(a=>a.id===change.assetId),batch={id:asset.id};
  const recovered=await recoverSheet(folder,batch,1,{fetcher});
  if(recovered)return recovered;
  const stage=asset.id+'-attempt-1',audit=stage+'-call.json';
  if(fs.existsSync(path.join(folder,audit)))throw Error('这张图已有一次请求记录但未取得可恢复结果；为避免重复收费，没有重新调用。请重新发送调整要求。');
  const c=imageSettings();if(c.model!==MODEL||!c.key)throw Error('请检查火山 Seedream 5 Pro 配置，未发起图片修改。');
  const {images,records}=await inputsFor(run,asset),quote=quoteImage(run.state.plan,asset);
  const presentation=signboardPresentation(run.state.plan.modules.find(m=>m.props.assetIds.includes(asset.id))?.type);
  const prompt=[
    '编辑附件1这一张现有店铺素材，只输出修改后的单张完整画面。保持原画幅比例，不生成总图、分格、分隔线、预览界面或说明文字。',
    '遵循本次修改要求，未提及的商品、构图与文字尽量保留；文字修改必须在图内清晰排版，避免遮住商品。',
    '本次修改：'+change.prompt,
    presentation?'【招牌的实际展示方式，覆盖旧描述中的平台留白要求】'+presentation.instruction+'输出完整的 '+presentation.background.width+'×'+presentation.background.height+' 比例背景，比例有微小偏差时组件会等比铺满，不通过加边填色凑尺寸。':'',
    change.copy?'修改后的图中文字：标题“'+change.copy.heading+'”；正文“'+change.copy.body+'”。对应标题与正文按此替换；其他未涉及的内容保持原样。':'',
    records.length?'其余附件是用户原商品身份依据；只使用指定商品，保持外观、材质、颜色和结构，不继承截图UI。'+records.map(r=>`附件${r.attachment}：${r.products.map(p=>p.description).join('；')}`).join('\n'):'以附件1中的商品和本次要求为依据。',
  ].join('\n');
  const request={model:c.model,prompt,size:quote.size,image:images.length===1?images[0]:images,stream:false,response_format:'b64_json',watermark:false};
  fs.writeFileSync(path.join(folder,stage+'-prompt.txt'),prompt);
  writeJson(folder,stage+'-settings.json',{provider:'volcengine',model:c.model,...quote,productReferences:records});
  const record={provider:'volcengine',stage,...quote,startedAt:new Date().toISOString(),requestAttempts:1,automaticRetries:0,status:'started'};
  writeJson(folder,audit,record);onRequest(quote);
  let response,data;const start=Date.now();
  try{response=await fetcher(c.endpoint,{method:'POST',headers:{Authorization:`Bearer ${c.key}`,'Content-Type':'application/json'},body:JSON.stringify(request),signal:AbortSignal.timeout(600000)});record.httpStatus=response.status;data=await response.json();}
  catch{record.status='transport-unknown';record.durationMs=Date.now()-start;writeJson(folder,audit,record);throw Error('图片修改连接中断或响应未完整取得，结果与费用待确认；原图保留，没有自动重试。');}
  record.durationMs=Date.now()-start;
  if(!response.ok||data?.error||data?.data?.[0]?.error){const detail=data?.error||data?.data?.[0]?.error||data;record.status='failed';record.code=String(detail?.code||'').slice(0,100);writeJson(folder,audit,record);const error=require('./image-failure.cjs').responseError(response.status,record.code);error.message=error.imageFailure.category==='policy'?'图片修改未通过服务内容审核，原图保持不变。请检查修改要求与素材，没有自动重试。':error.message+' 原图保持不变。';throw error;}
  const part=data?.data?.[0];
  if(!part?.b64_json&&!part?.url){record.status='invalid-response';writeJson(folder,audit,record);throw Error('图片服务未返回可用图片；原图保留，没有自动重试。');}
  writeJson(folder,stage+'-image.json',{provider:'volcengine',url:part.b64_json?'data:image/png;base64,'+part.b64_json:part.url,receivedAt:new Date().toISOString()});
  record.status='completed';record.usage=data.usage||null;writeJson(folder,audit,record);
  return recoverSheet(folder,batch,1,{fetcher});
}
module.exports={quoteImage,editImage};
