const { entries } = require('./catalog.cjs');
const { measureStudioModules } = require('./studio-layout.cjs');
const { pageLengthPolicy } = require('./studio-page-length.cjs');

const types = Object.keys(entries).filter(type => type !== 'signboard.fullscreen');
function imageCounts(type) {
  const entry = entries[type];
  return Array.from({ length: entry.max - entry.min + 1 }, (_, i) => entry.min + i)
    .filter(count => type !== 'showcase.three' || count % 3 === 0);
}
function moduleTypeIssue(actual) {
  const family = typeof actual === 'string' ? actual.split('.')[0] : null;
  const related = types.filter(type => type.split('.')[0] === family);
  const choices = related.length ? related : types;
  const reason = actual === 'signboard.fullscreen' ? '当前不支持全屏招牌'
    : actual === undefined ? '缺少模块type'
    : `不存在模块类型${JSON.stringify(actual)}`;
  return { reason: reason + '；' + (related.length
    ? '本类可用：' + choices.map(type => `${type}（${imageCounts(type).join('/')}张图）`).join('、')
    : '必须从提供的真实组件目录选择')
    + '。同时调整visuals图数和内容，不能仅改名称或补空图。',
    alternatives: choices.map(type => ({ type, imageCounts: imageCounts(type) })) };
}

// Schema failures used to hide both the actual unsupported name and every
// other delivery constraint. This is diagnostic input, never a patched plan.
function moduleSchemaFeedback(content, studio, evidence = []) {
  if (!studio || !Array.isArray(content?.modules)) return null;
  const unknownModules = [], unmeasured = [], referenceIssues = [], slotIssues = [];
  const evidenceIds = new Set(evidence.map(item => item.id));
  const designIds = new Set((Array.isArray(content.collection) ? content.collection : []).map(item => item?.id));
  let knownHeight = 0, images = 0, imageCountComplete = true;
  const modules = content.modules.map((module, index) => {
    const type = module?.type, count = Array.isArray(module?.visuals) ? module.visuals.length : null;
    if (count === null) imageCountComplete = false; else images += count;
    if (!types.includes(type)) unknownModules.push({ path: `content.modules.${index}.type`, actual: type, ...moduleTypeIssue(type) });
    else if (count !== null && !imageCounts(type).includes(count)) slotIssues.push({ path: `content.modules.${index}.visuals`,
      reason: `${type}只能容纳${imageCounts(type).join('/')}张图，当前${count}张；同步修改组件和独立画面数量。` });
    for (const [j, visual] of (Array.isArray(module?.visuals) ? module.visuals : []).entries()) {
      for (const [field, ids, allowed] of [['evidenceIds',visual?.evidenceIds,evidenceIds],['visualPlan.designIds',visual?.visualPlan?.designIds,designIds]]) {
        if (!Array.isArray(ids)) continue;
        const unknown = ids.filter(id => !allowed.has(id));
        if (unknown.length) referenceIssues.push({ path: `content.modules.${index}.visuals.${j}.${field}`,
          reason: `引用了未提供的编号${JSON.stringify(unknown)}；必须按此画面的真实商品选择已给编号，不按数字猜测对应关系。` });
      }
    }
    let height = null;
    if (types.includes(type) && count !== null && imageCounts(type).includes(count)) {
      try { height = measureStudioModules([module]).height; } catch {}
    }
    if (height === null) unmeasured.push(index); else knownHeight += height;
    return { index, type, images: count, height };
  });
  const summary = [...unknownModules.map(item => item.path + '：' + item.reason),
    ...slotIssues.map(item => item.path + '：' + item.reason), ...referenceIssues.map(item => item.path + '：' + item.reason)];
  if (modules.length < studio.minModules) summary.push(`只有${modules.length}个模块，须有${studio.minModules}至${studio.maxModules}个有内容的模块。`);
  const lengthPolicy = pageLengthPolicy(studio);
  if (!lengthPolicy.advisory && knownHeight < studio.minPageHeight) summary.push(unmeasured.length
    ? `已能测量的部分仅${Math.round(knownHeight)}px，另有${unmeasured.length}个模块无法测量；完整方案必须达到${studio.minPageHeight}px，不能只修类型或字段。`
    : `完整方案仅${Math.round(knownHeight)}px，还需${Math.ceil(studio.minPageHeight-knownHeight)}px实际内容；轮播多帧不增加纵向高度。`);
  if (images > studio.maxAssets) summary.push(`图片合计${images}张，超过最多${studio.maxAssets}张。`);
  for (const family of studio.options.modules) if (!modules.some(m => types.includes(m.type) && m.type.startsWith(family + '.')))
    summary.push(`必须包含有效的${family}模块；不存在的组件不满足此要求。`);
  return { summary, unknownModules, slotIssues, referenceIssues, availableEvidence: evidence.map(({id,category})=>({id,category})), moduleCounts: modules,
    layoutReview: { knownHeight, heightComplete: unmeasured.length === 0, unmeasuredModules: unmeasured,
      ...lengthPolicy, minimumFinalHeight: lengthPolicy.advisory ? null : studio.minPageHeight, actualModules: modules.length,
      minModules: studio.minModules, maxModules: studio.maxModules, knownImages: images, imageCountComplete,
      maxImages: studio.maxAssets, requiredFamilies: studio.options.modules,
      instruction: 'knownHeight仅统计规格有效的模块；未测量模块不能当作0高度或已经满足长度。修正类型及真实图数后重新核算整页，连同模块数量、必含类别和图片预算一起完成；不能只改type就结束。' + (lengthPolicy.advisory ? 'v3长度为建议，不能因为接近建议区间但少几十像素就填充无用内容或判为格式错误。' : '') } };
}
module.exports = { moduleTypeIssue, moduleSchemaFeedback };
