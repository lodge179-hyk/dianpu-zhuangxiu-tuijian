require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),sharp=require('sharp');
const {chromium}=require('playwright-core');
const {renderPage}=require('../a9-component-library/lib/index.cjs');
const {signboardPresentation}=require('./signboard-presentation.cjs');

test('both image signboards fill the component with varied image ratios and place identity above the background',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:600,height:400}});await page.route('**/*',r=>r.abort());
  for(const type of ['signboard.default','signboard.classic'])for(const [width,height]of [[1200,400],[300,600],[483,signboardPresentation(type).background.height]]){
   const png=await sharp({create:{width,height,channels:3,background:'#3579b2'}}).png().toBuffer(),image='data:image/png;base64,'+png.toString('base64');
   const rendered=renderPage({width:483,modules:[{id:'identity',type,content:{background:image,shop:{name:'完整店铺名称',avatar:image,newCount:'—',totalCount:'—'}},options:{}}]});
   await page.setContent(rendered.html);await page.evaluate(()=>window.experimentReady);
   const measured=await page.locator('#identity').evaluate(module=>{
    const image=module.querySelector('[data-role="photo"]'),info=module.querySelector('[data-component$="SignboardInfo_name.1"]'),r=info.getBoundingClientRect();
    return {height:module.clientHeight,imageHeight:image.clientHeight,fit:getComputedStyle(image).objectFit,identityAbove:document.elementFromPoint(r.x+3,r.y+3)===info};
   });
   assert.equal(measured.imageHeight,measured.height);assert.equal(measured.fit,'cover');assert.equal(measured.identityAbove,true);
   const shot=await page.locator('#identity').screenshot(),{data,info}=await sharp(shot).removeAlpha().raw().toBuffer({resolveWithObject:true});
   // Outside the classic inset identity card; inside default's translucent
   // shade. In both cases the blue background must reach the bottom edge.
   const p=((info.height-4)*info.width+info.width-4)*info.channels;
   assert(data[p+2]>data[p]+60,`${type} ${width}:${height} must not expose a white/palette bottom band`);
  }
 }finally{await browser.close();}
});
