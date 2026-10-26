const test=require('node:test'),assert=require('node:assert/strict'),sharp=require('sharp');
const {inspectSheet}=require('./sheet-recovery.cjs');
const {outlinedRegions}=require('./sheet-boundaries.cjs');
const {locateAssets}=require('./sheet-localization.cjs');
test('adjacent normalized edges share one pixel boundary, but real overlaps remain blocked',()=>{
 const sheet={width:1584,height:2624,regions:[]},value={complete:true,assets:[{assetId:'a',boxes:[{left:46,top:316,right:670,bottom:972}]},{assetId:'b',boxes:[{left:670,top:630,right:953,bottom:730}]}]};
 const result=locateAssets(value,sheet,['a','b']);assert.equal(result.regions[0].rect.left+result.regions[0].rect.width,result.regions[1].rect.left);
 value.assets[1].boxes[0].left=660;assert.throws(()=>locateAssets(value,sheet,['a','b']),/重叠/);
});
test('a response cannot select internal candidates that were not shown to the model',()=>{
 const {mappingResponse}=require('./sheet-recovery-response.cjs'),value={complete:true,assets:[{assetId:'a',regionIds:[1]}]};
 assert.deepEqual(mappingResponse(value,['a'],{regionIds:[1]}),value);
 for(const regionIds of [[],[2]])assert.throws(()=>mappingResponse(value,['a'],{regionIds}),error=>error.code==='MODEL_OUTPUT_INVALID_MAPPING');
});
test('partial magenta hints do not hide other panels with closed visible edges',async()=>{
 const bytes=await sharp(Buffer.from('<svg width="640" height="700" xmlns="http://www.w3.org/2000/svg"><rect width="640" height="700" fill="white"/><rect x="12" y="12" width="616" height="320" fill="#ff00ff"/><rect x="22" y="22" width="596" height="300" fill="#225577"/><rect x="12" y="352" width="616" height="332" fill="#555"/><rect x="22" y="362" width="596" height="312" fill="#aabbcc"/></svg>')).png().toBuffer();
 const result=await inspectSheet(bytes);assert.equal(result.regions.length,2);assert.equal(result.boundaryMethod,'closed-outline');
});
test('confirmed artwork bounds are never pulled toward a nearby stronger separator or candidate frame',async()=>{
 const bytes=await sharp(Buffer.from('<svg width="600" height="800" xmlns="http://www.w3.org/2000/svg"><rect width="600" height="800" fill="white"/><rect x="20" y="120" width="560" height="12" fill="#ff00ff"/><rect x="20" y="150" width="560" height="630" fill="#d8d8d8"/><rect x="80" y="155" width="20" height="20" fill="#113355"/><rect x="80" y="750" width="100" height="20" fill="#cc3311"/></svg>')).png().toBuffer();
 const sheet=await inspectSheet(bytes,{optionalHints:true});
 const expected={left:20,top:150,width:560,height:630},box={left:20/600*1000,top:150/800*1000,right:580/600*1000,bottom:780/800*1000};
 for(const hints of [[],[{id:1,rect:{left:20,top:120,width:560,height:660}}]]){
  const found=locateAssets({complete:true,assets:[{assetId:'lens',boxes:[box]}]},{...sheet,regions:hints},['lens']);assert.deepEqual(found.regions[0].rect,expected);
  const actual=await sharp(bytes).extract(found.regions[0].rect).raw().toBuffer(),wanted=await sharp(bytes).extract(expected).raw().toBuffer();assert.deepEqual(actual,wanted);
 }
});
test('long observed dividers preserve open outer panels and their bottom captions without assuming equal rows',async()=>{
 const source='<svg width="640" height="640" xmlns="http://www.w3.org/2000/svg"><rect width="640" height="640" fill="#eeeeee"/><path d="M630 12V628M0 188H635M0 354H635" stroke="#ff00ff" stroke-width="6"/><path d="M10 12V628" stroke="#f59fd7" stroke-width="6"/><rect x="20" y="20" width="600" height="147" fill="#224466"/><rect x="20" y="205" width="600" height="132" fill="#446622"/><rect x="20" y="372" width="600" height="243" fill="#662244"/><rect x="200" y="600" width="100" height="10" fill="#cc3311"/></svg>';
 const bytes=await sharp(Buffer.from(source)).png().toBuffer(),sheet=await inspectSheet(bytes,{optionalHints:true});
 assert.equal(sheet.boundaryMethod,'edge-supported');assert.equal(sheet.regions.length,3);
 for(const [i,[top,bottom]]of [[20,167],[205,337],[372,615]].entries()){const r=sheet.regions[i].rect;assert.ok(r.top<=top&&r.top+r.height>=bottom);assert.ok(r.left<=20&&r.left+r.width>=620);}
 assert.ok(sheet.regions[2].rect.height>sheet.regions[1].rect.height+80);
 const mapped=locateAssets({complete:true,assets:sheet.regions.map((r,i)=>({assetId:'a'+i,regionIds:[r.id]}))},sheet,['a0','a1','a2']);
 const pixels=await sharp(sheet.normalized).extract(mapped.regions[2].rect).removeAlpha().raw().toBuffer();let caption=0;for(let i=0;i<pixels.length;i+=3)if(pixels[i]===204&&pixels[i+1]===51&&pixels[i+2]===17)caption++;assert.equal(caption,1000);
});
test('pixel coordinates require the exact attachment size; invalid legacy coordinates are never clamped',()=>{
 const sheet={width:1200,height:2400,visionSize:{width:600,height:1200},regions:[],pixel:()=>[0,0,0]};
 const value={complete:true,coordinateSpace:'pixels',imageSize:{width:600,height:1200},assets:[{assetId:'a',boxes:[{left:20,top:800,right:580,bottom:1180}]}]};
 assert.deepEqual(locateAssets(value,sheet,['a']).regions[0].rect,{left:40,top:1600,width:1120,height:760});
 assert.throws(()=>locateAssets({...value,imageSize:{width:600,height:1000}},sheet,['a']),/尺寸/);
 const legacy={complete:true,assets:value.assets};assert.throws(()=>locateAssets(legacy,sheet,['a']),/坐标无效/);
});
test('protected cover keeps required content, uses only source pixels, and refuses an unsafe format',async()=>{
 const {fitArtwork}=require('./artwork-fit.cjs');
 const source=Buffer.alloc(120*180*3);for(let y=0;y<180;y++)for(let x=0;x<120;x++){const i=(y*120+x)*3;source[i]=x;source[i+1]=y;source[i+2]=20;}
 const bytes=await sharp(source,{raw:{width:120,height:180,channels:3}}).png().toBuffer();
 await assert.rejects(fitArtwork(bytes,1),/保护区域/);
 const fitted=await fitArtwork(bytes,1,{protectedBox:{left:0,top:400,right:1000,bottom:1000}});
 const {info}=await sharp(fitted.buffer).raw().toBuffer({resolveWithObject:true});assert.equal(info.width,120);assert.equal(info.height,120);
 const expected=await sharp(bytes).extract({left:0,top:60,width:120,height:120}).png().toBuffer();assert.deepEqual(fitted.buffer,expected);
 await assert.rejects(fitArtwork(bytes,1,{protectedBox:{left:0,top:0,right:1000,bottom:1000}}),/无法保留/);
});
test('paired artwork keeps both focal details instead of cropping the middle of the combined strip',async()=>{
 const {fitParts,protectionBox}=require('./artwork-fit.cjs');
 const parts=await Promise.all(['#cc3311','#1155cc'].map(color=>sharp(Buffer.from(`<svg width="300" height="260" xmlns="http://www.w3.org/2000/svg"><rect width="300" height="260" fill="#222"/><rect x="80" y="80" width="140" height="100" fill="${color}"/></svg>`)).png().toBuffer()));
 const boxes=[{left:250,top:300,right:750,bottom:700},{data:{mode:'detail',left:100,top:100,right:900,bottom:900}}];
 const fit=await fitParts(parts,1,'vertical',boxes),{data,info}=await sharp(fit.buffer).removeAlpha().raw().toBuffer({resolveWithObject:true});assert.equal(info.width,300);assert.equal(info.height,300);let red=0,blue=0;
 for(let i=0;i<data.length;i+=3){if(data[i]===204&&data[i+1]===51&&data[i+2]===17)red++;if(data[i]===17&&data[i+1]===85&&data[i+2]===204)blue++;}
 assert.equal(red,14000);assert.equal(blue,14000);assert.equal(fit.partFits.length,2);
 assert.deepEqual(protectionBox({protectedBox:{data:boxes[0]}}),boxes[0]);await assert.rejects(fitParts(parts,1,'vertical',[boxes[0]]),/partProtectedBoxes/);
});
for(const color of ['#b9a26b','#323232','#436bac'])test(`closed outlines recover panels independently of separator hue (${color})`,async()=>{
 const frames=[[20,20],[330,20],[20,330],[330,330]].map(([x,y])=>`<rect x="${x}" y="${y}" width="290" height="290" fill="${color}"/><rect x="${x+8}" y="${y+8}" width="274" height="274" fill="#f4f0e7"/><circle cx="${x+140}" cy="${y+120}" r="50" fill="${color}"/><rect x="${x+40}" y="${y+240}" width="170" height="10" fill="#222"/>`).join('');
 const bytes=await sharp(Buffer.from(`<svg width="640" height="640" xmlns="http://www.w3.org/2000/svg"><rect width="640" height="640" fill="white"/>${frames}</svg>`)).png().toBuffer();
 const result=await inspectSheet(bytes);assert.equal(result.boundaryMethod,'closed-outline');assert.equal(result.regions.length,4);
 for(const [i,{rect:r}] of result.regions.entries()){
  const [x,y]=[[20,20],[330,20],[20,330],[330,330]][i];
  assert.ok(r.left>=x+8&&r.top>=y+8&&r.left+r.width<=x+282&&r.top+r.height<=y+282);
  assert.ok(r.top+r.height>y+250,'keep caption pixels');assert.ok(r.width>=260&&r.height>=260);
 }
});
test('open dividers and small decorative rectangles do not authorize guessed panel crops',async()=>{
 for(const shapes of ['<path d="M320 0V640M0 320H640" stroke="#999" stroke-width="8"/>','<rect x="240" y="240" width="160" height="160" fill="none" stroke="#333" stroke-width="8"/>','']){
  const bytes=await sharp(Buffer.from(`<svg width="640" height="640" xmlns="http://www.w3.org/2000/svg"><rect width="640" height="640" fill="#eee"/>${shapes}</svg>`)).png().toBuffer();
  assert.equal(await outlinedRegions(bytes),null);
 }
});

test('overlap diagnostics identify every conflicting asset and part across boxes and region IDs',()=>{
 const sheet={width:1000,height:1000,regions:[{id:1,rect:{left:20,top:20,width:400,height:400}},{id:2,rect:{left:500,top:20,width:400,height:400}}]};
 const value={complete:true,assets:[{assetId:'a',regionIds:[1]},{assetId:'b',boxes:[{left:20,top:20,right:420,bottom:420},{left:500,top:20,right:900,bottom:420}]},{assetId:'c',regionIds:[2]}]};
 const before=structuredClone(value);
 assert.throws(()=>locateAssets(value,sheet,['a','b','c']),error=>{
  assert.equal(error.code,'SHEET_LOCALIZATION_OVERLAP');
  assert.deepEqual(error.conflicts,[
   {assets:[{assetId:'a',partIndex:0},{assetId:'b',partIndex:0}],overlapBox:{left:20,top:20,right:420,bottom:420}},
   {assets:[{assetId:'b',partIndex:1},{assetId:'c',partIndex:0}],overlapBox:{left:500,top:20,right:900,bottom:420}},
  ]);
  return true;
 });
 assert.deepEqual(value,before,'conflicts do not authorize moving or reassigning boxes');
});

test('AI bounds locate artwork without complete pixel hints and reject overlap, missing or invalid bounds',async()=>{
 const bytes=await sharp(Buffer.from('<svg width="640" height="700" xmlns="http://www.w3.org/2000/svg"><rect width="640" height="700" fill="white"/><rect x="10" y="10" width="620" height="310" fill="#ff00ff"/><rect x="20" y="20" width="600" height="290" fill="#225577"/><rect x="20" y="340" width="620" height="360" fill="#996633"/></svg>')).png().toBuffer();
 const sheet=await inspectSheet(bytes,{optionalHints:true});assert.equal(sheet.regions.length,1,'pixel hints miss the open lower frame');
 const value={complete:true,assets:[{assetId:'a',regionIds:[1]},{assetId:'b',boxes:[{left:31.25,top:485.714,right:1000,bottom:1000}]}]};
 const located=locateAssets(value,sheet,['a','b']);assert.equal(located.regions.length,2);const r=located.regions[1].rect;assert.ok(Math.abs(r.left-20)<=5&&Math.abs(r.top-340)<=5);assert.equal(r.left+r.width,640);assert.equal(r.top+r.height,700);
 assert.throws(()=>locateAssets({...value,assets:value.assets.slice(0,1)},sheet,['a','b']),/遗漏/);
 assert.throws(()=>locateAssets({...value,assets:[value.assets[0],{assetId:'b',regionIds:[1]}]},sheet,['a','b']),/重叠/);
 for(const box of [{left:-1,top:0,right:1000,bottom:1000},{left:900,top:0,right:50,bottom:1000},{left:NaN,top:0,right:1000,bottom:1000}])assert.throws(()=>locateAssets({complete:true,assets:[{assetId:'a',boxes:[box]}]},sheet,['a']),/坐标无效/);
 const noHints={...sheet,regions:[]};assert.equal(locateAssets({complete:true,assets:[value.assets[1]]},noHints,['b']).regions.length,1);
});
