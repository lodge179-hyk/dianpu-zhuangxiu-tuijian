const fs = require('fs'), path = require('path');
const runtime = fs.readFileSync(path.join(__dirname,'preview-runtime.js'),'utf8');
const componentCss = fs.readFileSync(path.join(__dirname,'../a9-component-library/lib/share-icon.css'),'utf8');
const css = fs.readFileSync(path.join(__dirname,'preview-runtime.css'),'utf8') + componentCss;
function previewState(state) {
  return { id:state.id, assets:(state.plan?.assets||[]).map(a=>a.id), filledAssets:state.filledAssets||[],
    active:['planning','generating'].includes(state.status), failed:!!state.generationError,
    revision:JSON.stringify([state.generatedSheets||{},state.importedBatches||[]]),
    versions:{...Object.fromEntries((state.batches||[]).flatMap(b=>b.rows.flat().map(id=>[id,state.assetRevisions?.[id]||state.generatedSheets?.[b.id]||1]))),...state.assetRevisions} };
}
function enhancePreview(html,state) {
  if(!state.plan)return html;
  const data=JSON.stringify(previewState(state)).replace(/</g,'\\u003c');
  return html.replace(/<!--studio-preview-->[\s\S]*?<!--\/studio-preview-->/g,'')
    .replace('</body>',`<!--studio-preview--><style>${css}</style><script>window.__storefrontPreview=${data};</script><script>${runtime}</script><!--/studio-preview--></body>`);
}
module.exports={enhancePreview,previewState,componentCss};
