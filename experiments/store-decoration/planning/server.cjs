const http = require('http');
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { compose } = require('./compose.cjs');
const { cropBatch } = require('./crop.cjs');
const { validatePlan } = require('./plan.cjs');
const { createExample } = require('./example.cjs');
const { navigationExamplePlan } = require('./navigation-example.cjs');
const { assetFile, publicNavigationLibrary } = require('./navigation-library.cjs');
const { materialsZip, shopPng, attachmentHeader } = require('./download.cjs');
const { plannerPrompt, publicCatalog } = require('./planner.cjs');
const { limits, recognitionPrompt, productWorkflow, generateRemaining, cachedResearch, resumeResearch } = require('./product-workflow.cjs');
const { publicSettings, redact, writeJson } = require('./qwen-provider.cjs');
const { createVisualProfile, visualProfileFor } = require('./visual-profile.cjs');
const { publicStudio } = require('./studio-config.cjs');
const localEdits = require('./local-edits.cjs');
const { validateBrief, manualBrief, exampleBrief, briefFromPlan, recommendPlan } = require('./structure.cjs');
const { fillStructureExample } = require('./structure-example.cjs');
let port = Number(process.env.PLANNER_PORT || 5182);
const root = path.resolve(process.env.PLANNER_OUTPUT_DIR || path.join(__dirname, 'output/runs'));
const credentials = require('./credentials.cjs').createVault(path.join(root, '.credentials'));
const { withCredentials } = require('./credential-context.cjs');
const host = process.env.PLANNER_HOST || '127.0.0.1';
const localAddresses = Object.values(require('node:os').networkInterfaces()).flat().filter(n => n.family === 'IPv4' && !n.internal).map(n => n.address);
fs.mkdirSync(root, { recursive: true });
const locks = new Set(); let planning = false;
const json = (res, code, value) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(value)); };
const folderFor = id => { if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('任务编号无效'); return path.join(root, id); };
const save = (folder, state) => writeJson(folder, 'state.json', state);
const load = id => JSON.parse(fs.readFileSync(path.join(folderFor(id), 'state.json'), 'utf8'));
function makeRun(source, visualProfile) {
  const id = randomUUID(), folder = folderFor(id); fs.mkdirSync(folder);
  const state = { id, source, status: 'planning', createdAt: new Date().toISOString(), filledAssets: [], importedBatches: [], imageGenerationCallsByThisTool: 0, planningRequestAttempts: 0 };
  if (source === 'product-screenshots') {
    state.generationMode = visualProfile ? visualProfile.id : 'general';
    if (visualProfile) state.visualProfile = visualProfile;
  }
  save(folder, state); return { id, folder, state };
}
function finish(run, compiled) {
  const auditPath = path.join(run.folder, 'planner-call.json');
  if (fs.existsSync(auditPath)) run.state.planningRequestAttempts = JSON.parse(fs.readFileSync(auditPath, 'utf8')).requestAttempts;
  run.state.filledAssets = [...new Set([...run.state.filledAssets, ...(compiled.libraryAssetIds || [])])];
  Object.assign(run.state, compiled, { status: 'ready', preview: `/runs/${run.id}/shop.html` });
  fs.writeFileSync(path.join(run.folder, 'plan.json'), JSON.stringify(compiled.plan, null, 2));
  save(run.folder, run.state); return run.state;
}
function finishRecommendation(run, brief, exampleId) {
  const { plan, recommendation } = recommendPlan(brief);
  run.state.recommendation = recommendation;
  const reused = fillStructureExample(run.folder, { exampleId }, plan);
  run.state.filledAssets = reused; run.state.reusedExampleAssets = reused;
  return finish(run, compose(run.folder, plan));
}
async function body(req, max) {
  if (Number(req.headers['content-length']) > max) { req.resume(); throw new Error(`上传内容超过${Math.round(max / 1024 / 1024)}MB限制`); }
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > max) throw new Error('上传文件过大'); chunks.push(chunk); }
  if (!size) throw new Error('上传内容为空'); return Buffer.concat(chunks);
}
function imageType(req) { if (!/^image\/(png|jpeg|webp)(?:;|$)/i.test(req.headers['content-type'] || '')) throw new Error('仅支持PNG、JPG或WebP图片'); }
function safeError(error) {
  return redact(error instanceof Error ? error.message : '操作未完成').slice(0, 600);
}
// A stopped planning request is never presented as still running after a restart.
for (const id of fs.readdirSync(root)) {
  if (!/^[a-f0-9-]{36}$/.test(id)) continue;
  try { localEdits.recoverInterrupted({id,folder:folderFor(id),state:load(id)},save); } catch(error) { console.error('局部修改恢复未完成：'+id+' '+safeError(error)); }
  try { const state = load(id); if (['planning', 'generating'].includes(state.status)) { const message = '上次任务被服务停止中断，结果与计费未确认；没有自动重新调用。'; state.status = state.plan ? 'ready' : 'failed'; if (state.plan) state.generationError = message; else state.error = message; if (state.workflow) state.workflow = { ...state.workflow, stage: 'interrupted', label: message }; save(folderFor(id), state); } } catch {}
}
async function handle(req, res) {
  try {
    const allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`, ...(host === '0.0.0.0' ? localAddresses.map(ip => `${ip}:${port}`) : [])];
    if (!allowedHosts.includes(req.headers.host)) return json(res, 403, { error: '访问地址不允许' });
    if (req.method !== 'GET' && req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return json(res, 403, { error: '来源不允许' });
    if (req.method !== 'GET' && req.headers['sec-fetch-site'] === 'cross-site') return json(res, 403, { error: '来源不允许' });
    const url = new URL(req.url, `http://127.0.0.1:${port}`), pathname = decodeURIComponent(url.pathname);
    if (req.method === 'GET' && pathname === '/api/health') return json(res, 200, { application: 'chengjing', version: 1, active: planning || locks.size > 0 });
    if (req.method === 'POST' && pathname === '/api/credentials/local-connect') {
      const request=JSON.parse((await body(req,2048)).toString('utf8'));
      const token=require('./local-connection.cjs').redeem(root,request.ticket,req.socket.remoteAddress);
      res.setHeader('Set-Cookie',`chengjing_credentials=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`);
      return json(res,200,credentials.status(token));
    }
    if (req.method === 'POST' && pathname === '/api/credentials/reveal') {
      const request = JSON.parse((await body(req, 2048)).toString('utf8'));
      return json(res, 200, credentials.reveal(credentials.ensure(req, res), request.provider));
    }
    if (pathname === '/api/credentials') {
      const token = credentials.ensure(req, res);
      if (req.method === 'GET') return json(res, 200, credentials.status(token));
      if (req.method === 'POST' || req.method === 'DELETE') {
        const request = JSON.parse((await body(req, 2048)).toString('utf8'));
        const result = req.method === 'DELETE' ? credentials.remove(token, request.provider) : await credentials.checkAndSave(token, request.provider, request.key);
        return json(res, 200, result);
      }
    }
    if (req.method === 'GET' && pathname === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(fs.readFileSync(path.join(__dirname, 'index.html'))); }
    if(req.method==='GET' && ['/studio.css','/studio-copy.js','/studio.js','/studio-edits.js','/studio-timing.js','/studio-credentials.js'].includes(pathname)){
      res.writeHead(200,{'Content-Type':pathname.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      return res.end(fs.readFileSync(path.join(__dirname,pathname.slice(1))));
    }
    if(req.method==='GET' && pathname==='/api/runs'){
      const runs=[];
      for(const id of fs.readdirSync(root)){if(!/^[a-f0-9-]{36}$/.test(id))continue;try{const state=load(id);runs.push({id,createdAt:state.createdAt,name:state.plan?.shop.name||state.visualProfile?.studio?.options.shopName||'未完成方案',status:state.status,complete:state.status==='ready'&&!state.generationError&&!!state.plan?.assets.length&&state.plan.assets.every(a=>state.filledAssets?.includes(a.id))});}catch{}}
      return json(res,200,runs.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))).slice(0,20));
    }
    if (req.method === 'GET' && pathname === '/api/config') { credentials.ensure(req, res); return json(res, 200, { ...publicSettings(), ...limits, maxGenerationBatches: 10, studio:publicStudio(), timing:require('./generation-timing.cjs').timingProfile(root) }); }
    if (req.method === 'GET' && pathname === '/api/catalog') return json(res, 200, publicCatalog());
    if (req.method === 'GET' && pathname === '/api/navigation-library') return json(res, 200, publicNavigationLibrary());
    const libraryFile = pathname.match(/^\/navigation-assets\/([a-z0-9-]+)\.png$/);
    if (req.method === 'GET' && libraryFile) {
      const file = assetFile(libraryFile[1]);
      if (!file || !fs.existsSync(file)) return json(res, 404, { error: '导航素材不存在' });
      res.writeHead(200, { 'Content-Type': 'image/png', 'X-Content-Type-Options': 'nosniff' });
      return fs.createReadStream(file).pipe(res);
    }
    if (req.method === 'GET' && pathname === '/api/planner-prompt') return json(res, 200, { prompt: plannerPrompt() });
    if (req.method === 'GET' && pathname === '/api/structure-prompt') return json(res, 200, { prompt: recognitionPrompt() });
    if (req.method === 'POST' && ['/api/recommendation', '/api/recommendation-example'].includes(pathname)) {
      const request = JSON.parse((await body(req, 64 * 1024)).toString('utf8'));
      const sample = pathname === '/api/recommendation-example';
      const brief = sample ? exampleBrief(request.example) : request.brief ? validateBrief(request.brief) : manualBrief(request);
      const run = makeRun(sample ? 'recommendation-example' : 'recommendation-brief');
      return json(res, 201, finishRecommendation(run, brief, sample ? request.example : undefined));
    }
    const restructureMatch = pathname.match(/^\/api\/runs\/([a-f0-9-]{36})\/recommendation$/);
    if (req.method === 'POST' && restructureMatch) {
      const original = load(restructureMatch[1]);
      if (!original.plan && !original.structure) throw Error('请先完成店铺资料分析');
      const brief = original.recommendation?.brief || original.structure?.brief || briefFromPlan(original.plan);
      const run = makeRun('recommendation-from-run'); run.state.sourceRunId = original.id;
      return json(res, 201, finishRecommendation(run, brief));
    }
    if (req.method === 'POST' && pathname === '/api/navigation-example') {
      const request = JSON.parse((await body(req, 4096)).toString('utf8'));
      const plan = navigationExamplePlan(request.style);
      const run = makeRun('navigation-example');
      return json(res, 201, finish(run, compose(run.folder, plan)));
    }
    if (req.method === 'POST' && pathname === '/api/example') {
      const run = makeRun('saved-example'), compiled = createExample(run.folder);
      run.state.filledAssets = compiled.plan.assets.map(a => a.id);
      return json(res, 201, finish(run, compiled));
    }
    if (req.method === 'POST' && pathname === '/api/import-plan') {
      const input = JSON.parse((await body(req, 512 * 1024)).toString('utf8'));
      const { plan } = validatePlan(input.imageMode ? input : { ...input, navigationLibrary: input.navigationLibrary || { style: 'auto' } });
      const run = makeRun('external-ai-plan');
      return json(res, 201, finish(run, compose(run.folder, plan)));
    }
    if (req.method === 'POST' && pathname === '/api/legacy-plan') return json(res, 410, { error: '旧版截图规划入口已停用，请使用商品截图新流程。' });
    if (req.method === 'POST' && pathname === '/api/plan') {
      if (planning) return json(res, 409, { error: '已有一个截图正在规划，请等待完成，避免重复调用。' });
      if (!publicSettings().configured) return json(res, 503, { error: '请先在“我的密钥”中连接你自己的百炼与火山方舟账户。未发起调用。' });
      planning = true;
      let images, visualProfile;
      try {
        if (/^application\/json/.test(req.headers['content-type'] || '')) {
          const request = JSON.parse((await body(req, 42 * 1024 * 1024)).toString('utf8'));
          images = request.images; visualProfile = createVisualProfile(request.generationMode || 'general', request.options);
        }
        else { imageType(req); visualProfile = createVisualProfile('general'); images = [{ name: '商品图片', data: `data:${req.headers['content-type'].split(';')[0]};base64,${(await body(req, 10 * 1024 * 1024)).toString('base64')}` }]; }
        if (!Array.isArray(images) || !images.length || images.length > limits.maxImages) throw Error('请上传 1 至 6 张商品照片或列表截图。');
      } catch (error) { planning = false; throw error; }
      let run; try { run = makeRun('product-screenshots', visualProfile); } catch (error) { planning = false; throw error; } locks.add(run.id);
      json(res, 202, run.state);
      void productWorkflow(run, images, save).catch(error => { run.state.status = 'failed'; run.state.error = safeError(error); save(run.folder, run.state); }).finally(() => { planning = false; locks.delete(run.id); });
      return;
    }
    const resumeMatch = pathname.match(/^\/api\/runs\/([a-f0-9-]{36})\/(?:resume|resume-research)$/);
    if (req.method === 'POST' && resumeMatch) {
      const id = resumeMatch[1];
      if (planning || locks.has(id)) return json(res, 409, { error: '已有任务正在执行，请等待完成。' });
      if (!publicSettings().configured) return json(res, 503, { error: '请检查百炼规划与火山生图配置，未发起调用。' });
      const run = { id, folder: folderFor(id), state: load(id) };
      if (!cachedResearch(run)) throw Error('本任务没有可复用的输入，无法继续。');
      planning = true; locks.add(id);
      const completion = resumeResearch(run, save);
      json(res, 202, run.state);
      void completion.catch(error => { run.state.status = 'failed'; run.state.error = safeError(error); save(run.folder, run.state); }).finally(() => { planning = false; locks.delete(id); });
      return;
    }
    const recoveryMatch=pathname.match(/^\/api\/runs\/([a-f0-9-]{36})\/recover-images$/);
    if(req.method==='POST'&&recoveryMatch){
      const id=recoveryMatch[1];
      if(planning||locks.has(id))return json(res,409,{error:'已有任务正在执行，请等待完成。'});
      if(!publicSettings().plannerConfigured)return json(res,503,{error:'请先在“我的密钥”中连接百炼，再恢复图片。'});
      const state=load(id);
      if(state.status!=='ready'||state.generationFailure?.kind!=='crop')throw Error('当前没有待恢复的裁剪批次。');
      locks.add(id);planning=true;
      const completion=require('./product-workflow.cjs').recoverSavedBatch({id,folder:folderFor(id),state},save);
      json(res,202,state);
      void completion.catch(error=>{state.status='ready';state.generationError=safeError(error);save(folderFor(id),state);}).finally(()=>{locks.delete(id);planning=false;});
      return;
    }
    const generateMatch = pathname.match(/^\/api\/runs\/([a-f0-9-]{36})\/generate$/);
    if (req.method === 'POST' && generateMatch) {
      const id = generateMatch[1];
      if (planning || locks.has(id)) return json(res, 409, { error: '已有任务正在执行，请等待完成。' });
      if (!publicSettings().configured) return json(res, 503, { error: '请先在“我的密钥”中连接百炼与火山方舟，再继续生成。未发起调用。' });
      const state = load(id);
      if (state.status !== 'ready' || state.plan?.imageMode !== 'category-inspired') throw Error('只有新商品截图流程的已规划任务可以继续生图。');
      if (!state.generationError&&state.plan.assets.every(a => state.filledAssets.includes(a.id))) return json(res, 200, state);
      const request = /^application\/json/.test(req.headers['content-type'] || '') ? JSON.parse((await body(req, 4096)).toString('utf8')) : {};
      if (request.regenerate !== undefined && typeof request.regenerate !== 'boolean') throw Error('重新生图选项无效');
      if (request.acknowledgeUncertain !== undefined && typeof request.acknowledgeUncertain !== 'boolean') throw Error('重新请求选项无效');
      if (request.continueOthers !== undefined && typeof request.continueOthers !== 'boolean') throw Error('继续生成选项无效');
      if (request.batchId !== undefined && (typeof request.batchId !== 'string'||!state.batches.some(b=>b.id===request.batchId))) throw Error('要处理的图片批次不存在');
      try{require('./image-failure.cjs').assertContinuation(folderFor(id),state,request);}catch(error){return json(res,409,{error:safeError(error)});}
      locks.add(id); planning = true; state.status = 'generating'; save(folderFor(id), state);
      json(res, 202, state);
      void generateRemaining({ id, folder: folderFor(id), state }, save, { regenerate: request.regenerate === true, acknowledgeUncertain:request.acknowledgeUncertain===true, continueOthers:request.continueOthers===true, batchId:request.batchId }).catch(error => { state.status = 'ready'; state.generationError = safeError(error); save(folderFor(id), state); }).finally(() => { locks.delete(id); planning = false; });
      return;
    }
    const editMatch=pathname.match(/^\/api\/runs\/([a-f0-9-]{36})\/edits(?:\/([a-f0-9-]{36})\/(apply|restore))?$/);
    if(req.method==='POST'&&editMatch){
      const [,id,editId,action]=editMatch;
      const request=JSON.parse((await body(req,32*1024)).toString('utf8'));
      if(planning||locks.has(id))return json(res,409,{error:'当前有操作正在执行，请等待完成；没有重复调用。'});
      const run={id,folder:folderFor(id),state:load(id)};
      if(run.state.status!=='ready')throw Error('请等当前创作完成后再调整。');
      if(!action){
        if(!publicSettings().plannerConfigured)return json(res,503,{error:'理解修改需要配置百炼服务，未发起调用。'});
        const {edit,existing}=localEdits.startEdit(run,request,save);if(existing)return json(res,200,run.state);
        planning=true;locks.add(id);const completion=localEdits.planEdit(run,edit,save);json(res,202,run.state);
        void completion.finally(()=>{planning=false;locks.delete(id);}).catch(error=>console.error(safeError(error)));
      }else{
        const edit=localEdits.loadEdit(run,editId);
        if(action==='apply'){
          if(edit.status==='applied')return json(res,200,run.state);
          localEdits.assertApplicable(run,edit);
          if(edit.changes.images.length&&!publicSettings().imageConfigured)return json(res,503,{error:'请检查图片服务配置，原作品保留。'});
          planning=true;locks.add(id);const completion=localEdits.applyEdit(run,edit,save);json(res,202,run.state);
          void completion.finally(()=>{planning=false;locks.delete(id);}).catch(error=>console.error(safeError(error)));
        }else{
          locks.add(id);try{localEdits.restoreEdit(run,edit,save);json(res,200,run.state);}finally{locks.delete(id);}
        }
      }
      return;
    }
    const runMatch = pathname.match(/^\/api\/runs\/([a-f0-9-]{36})$/);
    if (req.method === 'GET' && runMatch) {
      const id = runMatch[1], state = load(id);
      const failures=require('./image-failure.cjs'),folder=folderFor(id);
      return json(res, 200, { ...state, imageBudget:require('./image-budget.cjs').readBudget(folder),
        remainingIndependent:state.status==='ready'?failures.remainingIndependent(folder,state).length:0,
        imageRecovery:state.status==='ready'?failures.recoveryInfo(folder,state):null,
        recoverableBatches:state.status==='ready'?failures.recoverableBatches(folder,state):[],
        generationIssueDetails:state.status==='ready'?failures.issueDetails(folder,state):[],
        canResumeResearch: !!cachedResearch({ id, folder, state }) });
    }
    const downloadMatch = pathname.match(/^\/api\/runs\/([a-f0-9-]{36})\/download\/(shop\.png|materials\.zip)$/);
    if (['GET', 'POST'].includes(req.method) && downloadMatch) {
      const [, id, filename] = downloadMatch;
      if (locks.has(id)) return json(res, 409, { error: '当前方案正在填入素材或准备下载，请稍后再试。' });
      if (!fs.existsSync(path.join(folderFor(id), 'state.json'))) return json(res, 404, { error: '装修方案不存在' });
      locks.add(id);
      try {
        const state = load(id), png = filename === 'shop.png';
        const bytes = await (png ? shopPng(folderFor(id), state) : materialsZip(folderFor(id), state, { includePreview: url.searchParams.get('includePreview') === '1' }));
        if (req.method === 'POST') {
          const exportFolder = path.join(folderFor(id), 'downloads');
          fs.mkdirSync(exportFolder, { recursive: true });
          // Only two current exports per run; each click rebuilds from the current materials.
          fs.writeFileSync(path.join(exportFolder, filename), bytes);
          return json(res, 200, { url: `/runs/${id}/downloads/${filename}?v=${randomUUID()}`, bytes: bytes.length });
        }
        res.writeHead(200, { 'Content-Type': png ? 'image/png' : 'application/zip', 'Content-Disposition': attachmentHeader(state, png ? 'png' : 'zip'), 'Content-Length': bytes.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        return res.end(bytes);
      } finally { locks.delete(id); }
    }
    const preparedDownload = pathname.match(/^\/runs\/([a-f0-9-]{36})\/downloads\/(shop\.png|materials\.zip)$/);
    if (req.method === 'GET' && preparedDownload) {
      const [, id, filename] = preparedDownload, file = path.join(folderFor(id), 'downloads', filename);
      if (!fs.existsSync(file)) return json(res, 404, { error: '下载文件不存在，请重新点击下载。' });
      const bytes = fs.readFileSync(file), png = filename === 'shop.png';
      res.writeHead(200, { 'Content-Type': png ? 'image/png' : 'application/zip', 'Content-Disposition': attachmentHeader(load(id), png ? 'png' : 'zip'), 'Content-Length': bytes.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end(bytes);
    }
    const uploadMatch = pathname.match(/^\/api\/runs\/([a-f0-9-]{36})\/batches\/([a-z][a-z0-9_-]{0,39})$/);
    if (req.method === 'POST' && uploadMatch) {
      const [, id, batchId] = uploadMatch;
      if (locks.has(id)) return json(res, 409, { error: '当前方案正在填入素材或准备下载，请稍后再试。' });
      imageType(req); locks.add(id);
      try {
        const state = load(id); if (state.status !== 'ready') throw new Error('请先完成装修方案');
        const compiledBatch = state.batches.find(batch => batch.id === batchId);
        if (!compiledBatch) throw new Error('此批次无需生图或不存在，请使用当前方案显示的批次');
        const bytes = await body(req, 30 * 1024 * 1024), folder = folderFor(id);
        const report = await cropBatch(bytes, state.plan, batchId, folder, compiledBatch);
        state.filledAssets = [...new Set([...state.filledAssets, ...report.crops.map(c => c.assetId)])];
        state.importedBatches = [...new Set([...state.importedBatches, batchId])];
        state.cropReports = { ...(state.cropReports || {}), [batchId]: report };
        state.assetRevisions={...state.assetRevisions,...Object.fromEntries(report.crops.map(c=>[c.assetId,Date.now()]))};
        const compiled=compose(folder, state.plan, { visualProfile: visualProfileFor(state) });
        state.generationIssues=(state.generationIssues||(state.generationFailure?[{...state.generationFailure,message:state.generationError}]:[])).filter(i=>i.batchId!==batchId);
        finish({ id, folder, state }, compiled);
        return json(res, 200, require('./product-workflow.cjs').finishGeneration({id,folder,state},save));
      } finally { locks.delete(id); }
    }
    const fileMatch = pathname.match(/^\/runs\/([a-f0-9-]{36})\/(shop\.html|input\.jpg|input-[1-6]\.jpg|plan\.json|recognition\.json|style-research\.json|search-sources\.json|generation-batches\.json|[a-z][a-z0-9_-]*-(?:prompt\.txt|source\.png|crop-report\.json)|assets\/[a-z][a-z0-9_-]*\.png)$/);
    if (req.method === 'GET' && fileMatch) {
      const file = path.join(folderFor(fileMatch[1]), fileMatch[2]);
      if (!fs.existsSync(file)) return json(res, 404, { error: '文件不存在' });
      const type = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8' }[path.extname(file)];
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; connect-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'self'" });
      if(fileMatch[2]==='shop.html')return res.end(require('./preview.cjs').enhancePreview(fs.readFileSync(file,'utf8'),load(fileMatch[1])));
      // Editable assets must release their file handle before sending bytes.
      // A slow preview response must not keep the old image open while an edit
      // atomically replaces it on Windows.
      if(fileMatch[2].startsWith('assets/'))return res.end(fs.readFileSync(file));
      return fs.createReadStream(file).pipe(res);
    }
    return json(res, 404, { error: '入口不存在' });
  } catch (error) { if (!res.headersSent) json(res, 400, { error: safeError(error) }); else res.end(); }
}
const server = http.createServer((req, res) => withCredentials(credentials.envFor(req), () => handle(req, res)));
server.listen(port, host, () => { port = server.address().port; console.log(`装修规划实验：http://127.0.0.1:${port}`); });
server.on('error', error => { console.error(error.code === 'EADDRINUSE' ? '端口已被占用，请用PLANNER_PORT指定其他端口。' : '服务启动失败：' + error.code); process.exitCode = 1; });
