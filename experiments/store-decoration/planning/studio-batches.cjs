// Sheet order is independent of storefront order. Prefer regular grids of the
// same aspect; mixing a square, a banner and a signboard invites format drift.
function studioBatches(assets, ratios, maxBatches=6) {
  const hero=assets.find(a=>a.id==='overview');
  const groups=new Map();
  for(const a of hero?[hero,...assets.filter(a=>a!==hero)]:assets){if(!groups.has(a.aspect))groups.set(a.aspect,[]);groups.get(a.aspect).push(a);}
  const ordered=[...groups.values()].flat();
  const rowsFor=part=>{
    const groups=new Map();
    for(const a of part){if(!groups.has(a.aspect))groups.set(a.aspect,[]);groups.get(a.aspect).push(a.id);}
    const choices=[];
    for(const columns of [2,3,1]){
      const rows=[];
      for(const [aspect,ids] of groups){const n=aspect==='3:1'?1:columns;for(let i=0;i<ids.length;i+=n)rows.push(ids.slice(i,i+n));}
      const lookup=new Map(part.map(a=>[a.id,a.aspect]));
      const shape=rows.reduce((s,row)=>s+1/(row.length*ratios[lookup.get(row[0])]),0);
      if(rows.length<=4&&shape>=.45&&shape<=2.8)choices.push({rows,score:(new Set(rows.map(r=>r.length)).size-1)*50+Math.abs(Math.log(shape))});
    }
    return choices.sort((a,b)=>a.score-b.score)[0]||null;
  };
  const memo=new Map();
  function solve(offset,left){
    if(offset===ordered.length)return {rows:[],score:0};
    if(!left||ordered.length-offset>left*6)return null;
    const key=offset+':'+left;if(memo.has(key))return memo.get(key);
    let best=null;
    for(const size of [4,3,5,6,2,1]){
      if(offset+size>ordered.length)continue;
      const part=ordered.slice(offset,offset+size),layout=rowsFor(part);if(!layout)continue;
      const tail=solve(offset+size,left-1);
      if(tail){
        const score=tail.score+(new Set(part.map(a=>a.aspect)).size-1)*1000+layout.score+10+(size-4)**2;
        if(!best||score<best.score)best={rows:[layout.rows,...tail.rows],score};
      }
    }
    memo.set(key,best);return best;
  }
  const result=solve(0,maxBatches);
  if(!result)throw Error('当前素材比例无法可靠分批，请在设计修订中调整比例或减少重复画面。');
  return result.rows.map((rows,i)=>({id:`structure-${i+1}`,rows}));
}
module.exports={studioBatches};
