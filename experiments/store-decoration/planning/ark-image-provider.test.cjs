require('./test-network-guard.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { generateSheet, MODEL, publicImageSettings } = require('./ark-image-provider.cjs');
const { publicSettings, imageBytes } = require('./qwen-provider.cjs');
function setup(t) {
  const root = path.resolve(__dirname, 'output'); fs.mkdirSync(root, { recursive: true });
  const folder = fs.mkdtempSync(path.join(root, 'ark-test-'));
  t.after(() => { if (!path.resolve(folder).startsWith(root + path.sep)) throw Error('Unsafe cleanup'); fs.rmSync(folder, { recursive: true, force: true }); });
  for (const [key, value] of Object.entries({ ARK_API_KEY: 'ark-test-key-never-real', ARK_IMAGE_MODEL: MODEL })) {
    const old = process.env[key]; process.env[key] = value;
    t.after(() => old === undefined ? delete process.env[key] : process.env[key] = old);
  }
  const plan = { assets: [{ id: 'overview', aspect: '4:3' }] }, batch = { id: 'structure-1', rows: [['overview']], prompt: '模拟提示词，不进行真实生图', referenceBatchId: null };
  return { folder, plan, batch };
}
test('Ark request uses the exact original model and single-sheet contract; audit excludes credentials', async t => {
  const { folder, plan, batch } = setup(t), bytes = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#112233' } }).png().toBuffer();
  let calls = 0;
  const result = await generateSheet(folder, plan, batch, 1, { fetcher: async (url, init) => {
    calls++; const b = JSON.parse(init.body);
    assert.equal(b.model, MODEL); assert.equal(b.prompt, batch.prompt); assert.equal(b.response_format, 'b64_json');
    assert.equal(b.parameters, undefined); assert.equal(b.sequential_image_generation, undefined); assert.equal(b.image, undefined);
    const [w, h] = b.size.split('x').map(Number); assert.ok(w * h >= 921600 && w * h <= 4624220);
    return new Response(JSON.stringify({ data: [{ b64_json: bytes.toString('base64') }] }));
  } });
  assert.equal(calls, 1); assert.ok(result.length);
  assert.equal(JSON.parse(fs.readFileSync(path.join(folder, 'structure-1-attempt-1-call.json'))).model, MODEL);
  assert.ok(!JSON.stringify(publicSettings()).includes(process.env.ARK_API_KEY));
  for (const f of fs.readdirSync(folder).filter(f => f.endsWith('.json'))) assert.ok(!fs.readFileSync(path.join(folder, f), 'utf8').includes(process.env.ARK_API_KEY));
});
test('missing or mismatched Ark configuration never falls back to another model', async t => {
  const f = setup(t); let calls = 0; const fetcher = async () => { calls++; throw Error('must not call'); };
  process.env.ARK_IMAGE_MODEL = 'qwen-image-3.0-pro';
  assert.equal(publicImageSettings().imageConfigured, false);
  await assert.rejects(generateSheet(f.folder, f.plan, f.batch, 1, { fetcher }), /原来的火山/);
  process.env.ARK_IMAGE_MODEL = MODEL; process.env.ARK_API_KEY = '';
  await assert.rejects(generateSheet(f.folder, f.plan, f.batch, 1, { fetcher }), /ARK_API_KEY/);
  assert.equal(calls, 0);
});

test('saved signboard batches receive the current overlay contract at dispatch without changing their layout or adding calls',async t=>{
 const {folder,plan,batch}=setup(t);plan.modules=[{type:'signboard.default',props:{assetIds:['overview']}}];plan.assets[0].aspect='483:258';batch.prompt='旧方案：下方36%留白供平台身份信息使用。';
 const bytes=await sharp({create:{width:80,height:40,channels:3,background:'#112233'}}).png().toBuffer();let calls=0;
 await generateSheet(folder,plan,batch,1,{fetcher:async(_url,init)=>{calls++;const b=JSON.parse(init.body);assert.ok(b.prompt.indexOf('覆盖旧方案中的平台留白要求')>b.prompt.indexOf(batch.prompt));assert.match(b.prompt,/原生信息及其渐变由平台叠加/);assert.match(b.prompt,/包括原生头像、店名和数据后方/);return new Response(JSON.stringify({data:[{b64_json:bytes.toString('base64')}]}));}});
 assert.equal(calls,1);assert.equal(batch.prompt,'旧方案：下方36%留白供平台身份信息使用。');assert.deepEqual(batch.rows,[['overview']]);
});
test('Ark errors and uncertain transport are saved once, without automatic retry', async t => {
  const f = setup(t); let calls = 0;
  await assert.rejects(generateSheet(f.folder, f.plan, f.batch, 1, { fetcher: async () => { calls++; return new Response(JSON.stringify({ error: { code: 'AccountOverdueError', message: process.env.ARK_API_KEY } }), { status: 403 }); } }), /余额.*没有自动重试/);
  const audit = fs.readFileSync(path.join(f.folder, 'structure-1-attempt-1-call.json'), 'utf8'); assert.ok(!audit.includes(process.env.ARK_API_KEY));
  await assert.rejects(generateSheet(f.folder, f.plan, f.batch, 2, { fetcher: async () => { calls++; throw Error('timeout'); } }), /计费未确认/);
  assert.equal(calls, 2);
});
test('saved carousel requests exclude painted mattes without altering ratios, products, other modules or request count',async t=>{
 const {folder,plan,batch}=setup(t);
 plan.modules=[{type:'carousel.medium',props:{assetIds:['overview','other-slide']}},{type:'poster.single',props:{assetIds:['poster']}}];
 plan.assets.push({id:'poster',aspect:'4:3'});batch.rows.push(['poster']);batch.prompt='旧方案：照片置于米色卡纸内部，提手跨过内框。';
 const original=structuredClone({plan,batch}),bytes=await sharp({create:{width:80,height:120,channels:3,background:'#112233'}}).png().toBuffer();let calls=0;
 await generateSheet(folder,plan,batch,1,{fetcher:async(_url,init)=>{
  calls++;const body=JSON.parse(init.body),rule=body.prompt.slice(body.prompt.indexOf('【轮播图片显示规则'));
  assert.match(rule,/仅适用于 overview，/);assert(!rule.includes('poster'));assert(!rule.includes('other-slide'));
  assert.match(rule,/连续铺满本格目标比例的四边/);assert.match(rule,/不继承/);assert.match(rule,/必要部位完整/);assert.match(rule,/自然场景.*可以保留/);
  assert.equal(body.model,MODEL);assert.equal(body.image,undefined);assert.equal(body.sequential_image_generation,undefined);
  return new Response(JSON.stringify({data:[{b64_json:bytes.toString('base64')}]}));
 }});
 assert.equal(calls,1);assert.deepEqual({plan,batch},original);
 const sent=fs.readFileSync(path.join(folder,'structure-1-attempt-1-prompt.txt'),'utf8');assert.equal(require('./carousel-presentation.cjs').withCarouselGuidance(sent,plan,batch),sent);
});
test('image recovery keeps provider-specific URL rules; tests block any accidental external request', async () => {
  let calls = 0;
  await assert.rejects(imageBytes('https://untrusted.example/image.png', async () => { calls++; }, 'volcengine'), /未下载/);
  await assert.rejects(imageBytes('https://assets.aliyuncs.com/a.png', async () => { calls++; }, 'volcengine'), /未下载/);
  assert.equal(calls, 0);
  assert.throws(() => fetch('https://ark.cn-beijing.volces.com/api/v3/images/generations'), /Tests forbid external/);
});
test('budget exhaustion and duplicate attempts block before a paid request; uncertain calls keep their reservation',async t=>{
 const f=setup(t);let calls=0;
 for(let i=1;i<=6;i++)fs.writeFileSync(path.join(f.folder,`structure-${i}-attempt-1-call.json`),JSON.stringify({reservedFen:78,status:'transport-unknown'}));
 await assert.rejects(generateSheet(f.folder,f.plan,f.batch,2,{remainingBatches:2,fetcher:async()=>{calls++;}}),/预算上限/);
 assert.equal(calls,0);
 assert.equal(fs.existsSync(path.join(f.folder,'structure-1-attempt-2-call.json')),false);
 await assert.rejects(generateSheet(f.folder,f.plan,f.batch,1,{fetcher:async()=>{calls++;}}),/已有记录/);
 assert.equal(calls,0);
 await assert.rejects(generateSheet(f.folder,f.plan,f.batch,3,{fetcher:async()=>{calls++;throw Error('uncertain');}}),/计费未确认/);
 assert.equal(calls,1);
 assert.equal(require('./image-budget.cjs').readBudget(f.folder).reservedFen,498);
 await assert.rejects(generateSheet(f.folder,f.plan,f.batch,4,{fetcher:async()=>{calls++;}}),/预算上限/);
 assert.equal(calls,1);
});
