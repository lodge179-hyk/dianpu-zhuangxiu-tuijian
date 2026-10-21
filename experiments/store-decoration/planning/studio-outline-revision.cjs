// Recover meaning from an outline without presenting its broken object tree as
// an output example. These notes are input only; the model still authors every
// module, image and product choice, and the complete result is validated normally.
function outlineRevisionInput(revision, profile) {
  if (!(profile?.studio?.version >= 2)
    || !revision?.reviewContext?.requiredChanges?.structureIssues?.length
    || !revision.reviewContext.requiredChanges.schemaIssues?.length) return null;
  const creative = revision.creative;
  if (!Array.isArray(creative?.content?.modules)) return null;
  const chapterNotes = [];
  const noteFields = ['chapter', 'title', 'message', 'description', 'transition', 'text'];
  const isModule = value => value && typeof value === 'object' && typeof value.type === 'string';
  function visit(modules) {
    for (const module of modules) {
      if (!isModule(module)) continue;
      const observations = noteFields.flatMap(key => typeof module[key] === 'string' && module[key].trim()
        ? [{ originalField: key, text: module[key] }] : []);
      const existingImages = ['visuals', 'display'].flatMap(key => Array.isArray(module[key])
        ? module[key].filter(value => !isModule(value) && value && typeof value === 'object' && !Array.isArray(value)
          && (value.visualPlan || value.subject || value.evidenceIds)).map(value => structuredClone(value)) : []);
      chapterNotes.push({ noteIndex: chapterNotes.length, suggestedComponent: module.type, observations, existingImages });
      for (const key of ['display', 'modules', 'visuals']) if (Array.isArray(module[key])) visit(module[key]);
    }
  }
  visit(creative.content.modules);
  if (!chapterNotes.length) return null;
  const { modules, ...contentContext } = creative.content;
  const { content, ...direction } = creative;
  return {
    reconstruction: 'outline-notes-v1',
    creativeContext: { ...structuredClone(direction), content: structuredClone(contentContext) },
    chapterNotes,
    requiredChanges: {
      instruction: '原稿只有章节意图，原有嵌套结构已从输入中移除。creativeContext保留最新主题、风格及款式资料；chapterNotes只是按读取顺序列出的内容资料，不是输出模块，也不固定数量、组件或顺序。由你据此重新构建完整平级content.modules，为每个真实图片槽位创作独立visual和visualPlan。保留有价值的内容，修正错误商品关联、虚构卖点和缺少的导购入口；需要时可新增款式、调整组件和章节以满足用户必含模块、真实纵向高度与预算。不要只返回大纲或修改说明。',
      output: '返回完整{concept,reason,style,anchors,content,revisionSummary?}。content必须含narrative,reason,reference,pageDesign,collection,modules。每个模块都用type,chapter,message,transition,text?,visuals；visuals每项都用evidenceIds,subject,caption,imageForm,copy,visualPlan；visualPlan含picture,designIds,camera,treatment,visualReference?。只使用这些真实层级，不能输出chapterNotes、observations、display、suggestedComponent等资料字段。文字模块及极简招牌的visuals为空；图片模块按目录实际槽位数逐图填写，不能把整个章节画成一张代替多个槽位。',
    },
  };
}
module.exports = { outlineRevisionInput };
