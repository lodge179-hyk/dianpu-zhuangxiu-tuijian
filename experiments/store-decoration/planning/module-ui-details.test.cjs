require('./test-network-guard.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),sharp=require('sharp');
const {chromium}=require('playwright-core');
const {renderModule,renderPage}=require('../a9-component-library/lib/index.cjs');

test('notice height follows actual text, ignores blank lines, grows beyond the captured sample and scales without clipping',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:550,height:950}});
  const notice=(id,text)=>({id,type:'text.multiline',content:{text},options:{}});
  const long='通勤时刻，选择简约翻盖单肩包，干练利落；周末休闲，丹宁托特包更能增添轻松氛围。'.repeat(5);
  const modules=[notice('empty',' \n　\n'),notice('short','\n 一行公告 \n\n'),notice('two','第一行\n\n \n第二行\n'),notice('long',long)];
  await page.setContent(renderPage({modules}).html);await page.evaluate(()=>window.experimentReady);
  const measured=await page.locator('.module').evaluateAll(ms=>ms.map(m=>({id:m.id,height:m.getBoundingClientRect().height,top:m.getBoundingClientRect().top,text:m.querySelector('.notice-copy')?.textContent,copyHeight:m.querySelector('.notice-copy')?.getBoundingClientRect().height,overflow:m.querySelector('.notice-copy')?.scrollHeight>m.querySelector('.notice-copy')?.clientHeight})));
  assert.equal(measured[0].height,0);assert.equal(measured[1].text,'一行公告');assert.equal(measured[2].text,'第一行\n第二行');
  assert(Math.abs(measured[1].height-58.4)<1);assert(Math.abs(measured[2].height-80.8)<1);assert(measured[3].height>147.96);assert.equal(measured[3].text,long);assert(measured.every(m=>!m.overflow));
  for(let i=1;i<measured.length;i++)assert(Math.abs(measured[i].top-measured[i-1].top-measured[i-1].height)<1);
  const nativeHeight=measured[2].height;
  await page.setContent(renderPage({width:320,modules:[modules[2]]}).html);await page.evaluate(()=>window.experimentReady);assert(Math.abs(await page.locator('#two').evaluate(e=>e.getBoundingClientRect().height)-nativeHeight*320/483)<1);
  assert.equal(renderModule({id:'blank-single',type:'text.single',content:{text:' \n '},options:{}}).height,0);
 }finally{await browser.close();}
});

test('static and exported component markup includes lower-right pagination and box-arrow share artwork',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:483,height:1000}});
  const image='data:image/png;base64,'+(await sharp({create:{width:300,height:200,channels:3,background:'#789b91'}}).png().toBuffer()).toString('base64');
  const modules=[{id:'hero',type:'carousel.small',content:{images:[image,image,image]},options:{}},{id:'one',type:'carousel.small',content:{images:[image]},options:{}},...['single','two','three','sliding'].map((type,i)=>({id:'products-'+i,type:'showcase.'+type,content:{items:Array.from({length:type==='three'?3:type==='single'?1:2},()=>({image,title:'商品名称',price:'99',currency:'¥'}))},options:{}})),{id:'notice',type:'text.multiline',content:{text:'通勤时刻，选择简约翻盖单肩包；周末休闲，选择丹宁托特包。'},options:{}}];
  await page.setContent(renderPage({modules}).html);await page.evaluate(()=>window.experimentReady);
  assert.equal(await page.locator('#hero .carousel-dot').count(),3);assert.equal(await page.locator('#hero .carousel-dot.is-active').count(),1);assert.equal(await page.locator('#one .carousel-pagination').count(),0);
  const dotPosition=await page.locator('#hero .carousel-pagination').evaluate(p=>{const r=p.getBoundingClientRect(),m=p.parentElement.getBoundingClientRect();return {right:m.right-r.right,bottom:m.bottom-r.bottom};});assert.deepEqual(dotPosition,{right:30,bottom:30});
  assert.equal(await page.locator('.preview-carousel-controls,button').count(),0);
  assert.equal(await page.locator('.share').count(),8);assert.equal(await page.locator('.share svg circle').count(),0);assert.equal(await page.locator('.share svg path').count(),8);
  const icon=await page.locator('.share svg').first().evaluate(n=>({width:n.getBoundingClientRect().width,stroke:getComputedStyle(n.querySelector('g')).stroke}));assert.equal(icon.width,24);assert.equal(icon.stroke,'rgb(255, 255, 255)');
  const proof=path.join(__dirname,'output/module-ui-details-proof');fs.mkdirSync(proof,{recursive:true});await page.screenshot({path:path.join(proof,'components.png'),fullPage:true});
  // Reopening an older saved page must receive the same native overlay without changing its photos.
  const backgrounds=await Promise.all(['#fff','#f0e9e1','#17251e'].map(async background=>'data:image/png;base64,'+(await sharp({create:{width:200,height:200,channels:3,background}}).png().toBuffer()).toString('base64')));
  const comparison={id:'contrast',type:'showcase.three',content:{items:backgrounds.map(image=>({image,title:'商品预览',price:'99',currency:'¥'}))},options:{}};
  const oldHtml=renderPage({width:346,modules:[comparison]}).html.replace(require('./preview.cjs').componentCss,'');
  await page.setContent(require('./preview.cjs').enhancePreview(oldHtml,{id:'offline',plan:{assets:[]}}));await page.evaluate(()=>window.experimentReady);
  const icons=await page.locator('.share svg').evaluateAll(ns=>ns.map(n=>n.getBoundingClientRect().width));assert(icons.every(w=>w>17));
  assert.deepEqual(await page.locator('img.photo').evaluateAll(ns=>ns.map(n=>n.src)),backgrounds);
  await page.locator('#shop').screenshot({path:path.join(proof,'scaled-share-contrast.png')});
 }finally{await browser.close();}
});
