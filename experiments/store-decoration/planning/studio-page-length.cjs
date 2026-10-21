const { measureStudioModules } = require('./studio-layout.cjs');

function pageLengthPolicy(studio) {
  const preferredMin = studio.pageLength?.preferredMin || studio.minPageHeight || 4800;
  const preferredMax = Math.max(preferredMin, studio.pageLength?.preferredMax || 7200);
  const advisory = studio.version >= 3;
  // A 10% margin decides whether a useful enrichment is worth attempting. It
  // is not another pass/fail boundary: length never invalidates a v3 page.
  return { advisory, preferredMin, preferredMax, enrichmentBelow: advisory ? preferredMin * 0.9 : preferredMin };
}

function assessPageLength(modules, studio) {
  const policy = pageLengthPolicy(studio), measured = measureStudioModules(modules);
  return { ...policy, width: measured.width, currentHeight: measured.height, modules: measured.modules,
    status: measured.height < policy.enrichmentBelow ? 'short'
      : measured.height < policy.preferredMin ? 'near-range'
      : measured.height <= policy.preferredMax ? 'within-range' : 'above-range',
    shouldEnrich: measured.height < policy.enrichmentBelow,
    instruction: policy.advisory
      ? '长度是内容设计建议，不是格式错误。接近建议区间即可自然收束；明显偏短时优先调整有价值的章节与纵向组合。不要为几像素补图、复写整页、堆文字或拉伸；模块、图片额度及商品引用仍须满足。'
      : '按原任务的最低原生高度补齐真实内容。',
  };
}

module.exports = { pageLengthPolicy, assessPageLength };
