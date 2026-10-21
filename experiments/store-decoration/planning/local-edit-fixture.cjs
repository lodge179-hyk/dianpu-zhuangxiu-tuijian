// Deterministic local fixtures: no model and no generated visual quality assessment.
const fs=require('fs'),path=require('path'),sharp=require('sharp');
const {compose}=require('./compose.cjs');
async function makeFixture(folder,id='11111111-2222-4333-8444-555555555555'){
 const props=(assetIds=[],text='')=>({assetIds,text,labels:[],titles:[]});
 const plan={version:1,shop:{name:'测试店铺',category:'服饰',observations:[],uncertainties:[]},summary:'本地交互测试',style:{palette:['#eef2ed','#315c48'],background:'浅色背景',lighting:'自然柔光',photography:'清晰展示'},
  modules:[{id:'identity',type:'signboard.minimal',purpose:'店铺招牌',props:props()},{id:'hero',type:'carousel.small',purpose:'主题轮播',props:props(['first','second'])},{id:'poster',type:'poster.single',purpose:'系列海报',props:props(['third'])},{id:'copy',type:'text.multiline',purpose:'文字介绍',props:props([],'原来的文字介绍')}],
  assets:[['first','3:1'],['second','3:1'],['third','3:4']].map(([id,aspect])=>({id,aspect,subject:'商品展示',composition:'主体清晰展示'})),batches:[{id:'batch-a',rows:[['first'],['second'],['third']]}]};
 const compiled=compose(folder,plan);fs.writeFileSync(path.join(folder,'plan.json'),JSON.stringify(plan));
 for(const [i,a]of plan.assets.entries())await sharp({create:{width:a.aspect==='3:1'?600:300,height:a.aspect==='3:1'?200:400,channels:3,background:['#779e87','#d6c3ab','#879faf'][i]}}).png().toFile(path.join(folder,'assets',a.id+'.png'));
 const state={id,...compiled,status:'ready',createdAt:new Date().toISOString(),filledAssets:plan.assets.map(a=>a.id),preview:`/runs/${id}/shop.html`,generationMode:'general',workflow:{stage:'complete'},imageGenerationCallsByThisTool:0};
 const save=(folder,state)=>require('./qwen-provider.cjs').writeJson(folder,'state.json',state);save(folder,state);return {id,folder,state,save};
}
module.exports={makeFixture};
