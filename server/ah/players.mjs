const pct=(n,d)=>d?Math.round(n/d*1000)/10:null;
const role={CHG:'Attaquant',ZONAGE:'Milieu',DECHG:'Défenseur'};
export function candidatePlayers(rows,{periodScopedRole=false}={}) {
 const players=[...Map.groupBy(rows,r=>r.operator)].map(([name,ops])=>{
  const byType=Object.fromEntries(['CHG','DECHG','ZONAGE'].map(t=>[t,ops.filter(r=>r.operationType===t).length]));
  const positionsByType=Object.fromEntries(['CHG','DECHG','ZONAGE'].map(t=>[t,new Set(ops.filter(r=>r.operationType===t).map(r=>r.position)).size]));
  const dominant=[...new Set(ops.map(r=>r.operationType))].map(t=>[t,byType[t]]).sort((a,b)=>b[1]-a[1])[0],dominantShare=pct(dominant[1],ops.length);
  const posts=new Set(ops.map(r=>r.post));const assigned=posts.size===1&&ops[0].post!=='Joueur';
  const operationTypes=Object.values(byType).filter(Boolean).length;
  const statusScore=dominantShare>=90?76:Math.max(60+operationTypes*10,50);
  return {name,role:periodScopedRole?role[dominant[0]]:assigned?ops[0].post:'Joueur',assignmentAvailable:assigned,operations:ops.length,
   positions:new Set(ops.map(r=>r.position)).size,travels:new Set(ops.map(r=>r.travelCode).filter(Boolean)).size,byType,positionsByType,
   attackPercent:pct(byType.CHG,ops.length),midfieldPercent:pct(byType.ZONAGE,ops.length),defensePercent:pct(byType.DECHG,ops.length),dominantShare,operationTypes,
   firstOperation:new Date(Math.min(...ops.map(r=>+r.startedAt))).toISOString(),lastOperation:new Date(Math.max(...ops.map(r=>+r.startedAt))).toISOString(),
   status:statusScore>=85?'MAÎTRISÉ':statusScore>=70?'À SURVEILLER':'ACTION NÉCESSAIRE'};
 });
 const tops=Object.fromEntries(['CHG','DECHG','ZONAGE'].map(t=>[t,Math.max(...players.map(p=>p.byType[t]),1)]));
 const top=Math.max(...players.map(p=>p.operations),1),total=players.reduce((s,p)=>s+p.operations,0);
 for(const p of players){p.volumeIndex=Math.round(p.operations/top*100);p.score=p.volumeIndex;p.contributionPercent=pct(p.operations,total);
  p.polyvalence=p.operationTypes<2?0:Math.round(['CHG','ZONAGE','DECHG'].reduce((s,t)=>s+p.byType[t]/tops[t],0)/3*100);}
 return players.sort((a,b)=>b.operations-a.operations||a.name.localeCompare(b.name));
}
export function candidateCompositionPeriods(rows,start,end){
 const parse=t=>Number(t.slice(0,2))*60+Number(t.slice(3)),s=parse(start),e=parse(end),duration=e>=s?e-s:1440-s+e;
 const clock=m=>`${String(Math.floor(m%1440/60)).padStart(2,'0')}:${String(Math.floor(m%60)).padStart(2,'0')}`;
 const segment=(a,b,last=false)=>({label:`${clock(s+a)} - ${clock(s+b)}`,players:candidatePlayers(rows.filter(r=>{
  // Match the historical composition parser's millisecond truncation.
  const wall=new Date(Date.UTC(1899,11,30)+r.serial*86400000);
  const minute=wall.getUTCHours()*60+wall.getUTCMinutes();const offset=minute<s&&s>e?minute+1440-s:minute-s;
  return offset>=a&&(last?offset<=b:offset<b);
 }),{periodScopedRole:true})});
 return {first:segment(0,duration/2),second:segment(duration/2,duration,true),quarters:[0,1,2,3].map(i=>({id:`q${i+1}`,...segment(duration*i/4,duration*(i+1)/4,i===3)}))};
}
