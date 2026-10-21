const {jsonrepair}=require('jsonrepair');
// Compare data tokens, not punctuation. Never add values, keys, missing strings,
// or closing delimiters at EOF. Semantic validation still follows parsing.
function dataTokens(source) {
  return source.match(/"(?:\\.|[^"\\])*"|[^\s{}\[\],:]+/g) || [];
}
function repairSyntax(source) {
  const fixed=jsonrepair(source);
  let i=0,escapes=0,onlyEscapes=true;
  for(let j=0;j<fixed.length;j++){
    if(fixed[j]===source[i]){i++;continue;}
    if(fixed[j]==='\\'&&fixed[j+1]==='"'&&source[i]==='"'){escapes++;continue;}
    onlyEscapes=false;break;
  }
  if(onlyEscapes&&i===source.length&&escapes)return {value:JSON.parse(fixed),method:'escape-interior-quotes-only',insertedEscapes:escapes};
  if(!/^[{[]/.test(source)||!/[}\]]$/.test(source))throw Error('Incomplete document');
  if(JSON.stringify(dataTokens(source))!==JSON.stringify(dataTokens(fixed)))throw Error('Data changed');
  // A repair may close an interior object before an existing array terminator,
  // but cannot complete a cut-off document by adding final braces.
  const a=source.replace(/\s/g,''),b=fixed.replace(/\s/g,'');
  let x=0,y=0,changes=0;
  while(x<a.length&&y<b.length){
    if(a[x]===b[y]){x++;y++;continue;}
    if(a[x]===','&&/[\]}]/.test(b[y])&&a[x+1]===b[y]){x++;changes++;continue;}
    if(/[{}\[\],:]/.test(b[y])){y++;changes++;continue;}
    throw Error('Unsupported punctuation repair');
  }
  if(x!==a.length||y!==b.length||changes>64)throw Error('Incomplete document');
  return {value:JSON.parse(fixed),method:'interior-punctuation-only',punctuationChanges:changes};
}
module.exports={repairSyntax};
