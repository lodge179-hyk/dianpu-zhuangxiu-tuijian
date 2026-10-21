const test=require('node:test'),assert=require('node:assert/strict'),sharp=require('sharp');
const {inspectSheet}=require('./sheet-recovery.cjs');
const {outlinedRegions}=require('./sheet-boundaries.cjs');
const {locateAssets}=require('./sheet-localization.cjs');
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
