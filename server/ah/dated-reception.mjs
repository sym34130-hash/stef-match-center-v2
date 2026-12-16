// The same dated voyage list feeds the global reception KPI and its hour slots.
export function datedReception(raw, config, clientPolicy, instant) {
  const day = value => new Date(Date.UTC(1899,11,30)+value*86400000).toISOString().slice(0,10);
  const facts = new Map((clientPolicy.facts??[]).map(f=>[`${f.operationalDate}\0${f.travelCode}`,f]));
  const excluded = new Set(clientPolicy.excludedClients??[]);
  const audited = raw.reception.travels.map(t=>{const fact=facts.get(`${day(t.operationalDate)}\0${t.travelCode}`);
    return {...t,clientId:fact?.clientId??null,excludedByClient:clientPolicy.state==='configured'&&Boolean(fact&&excluded.has(fact.clientId)),clientKnown:['confirmed-none','not-applicable'].includes(clientPolicy.state)||Boolean(fact)};});
  const missing = audited.filter(t=>t.eligible&&!t.clientKnown);
  const available=clientPolicy.state!=='unknown'&&missing.length===0;
  const travels=audited.filter(t=>t.eligible&&!t.excludedByClient).map(t=>({...t,
    start:instant(t.first).toISOString(),end:instant(t.last).toISOString(),
    operationRows:t.positionRows,timePerPositionSeconds:t.secondsPerPosition,offTarget:!t.withinTarget}));
  const pct=(n,d)=>d?Math.round(n/d*1000)/10:null;
  const offTarget=travels.filter(t=>t.offTarget).length;
  const sourceRows=new Map(raw.base.qualified.map(r=>[r.sourceRow,r]));
  const items=[...Map.groupBy(travels,t=>{
    const m=Math.floor(Math.round(t.first%1*86400)/60);return `${day(t.operationalDate)}\0${Math.floor(m/60)}`;
  })].map(([,ts])=>{
    const first=ts[0],local=new Date(Date.UTC(1899,11,30)+Math.round(first.first*86400)*1000),hour=local.getUTCHours();
    const startSerial=Math.floor(first.first)+hour/24;
    return {start:instant(startSerial).toISOString(),end:instant(startSerial+1/24).toISOString(),endInclusiveMinute:false,label:`${String(hour).padStart(2,'0')}h`,
      state:available?'disponible':'indisponible',travelCount:ts.length,operationRows:ts.reduce((n,t)=>n+t.operationRows,0),
      distinctPositions:new Set(ts.flatMap(t=>t.sourceRows.map(id=>sourceRows.get(id)?.position).filter(Boolean))).size,
      meanSecondsPerPosition:available?Math.round(ts.reduce((n,t)=>n+t.timePerPositionSeconds,0)/ts.length):null,
      offTargetTravels:ts.filter(t=>t.offTarget).length,offTargetPercent:available?pct(ts.filter(t=>t.offTarget).length,ts.length):null,
      targetSeconds:config.unloadingTargetSeconds,travelCodes:ts.map(t=>t.travelCode)};
  }).sort((a,b)=>a.start.localeCompare(b.start));
  return {available,missing:missing.map(t=>t.group),audited,travels,won:travels.length-offTarget,lost:offTarget,
    percent:available?pct(travels.length-offTarget,travels.length):null,
    hourly:{state:available&&travels.length?'disponible':'indisponible',reason:available?null:clientPolicy.state==='unknown'?'client-scope-unknown':'missing-client-facts',
      night:null,targetSeconds:config.unloadingTargetSeconds,grouping:'heure_du_premier_DECHG_de_la_periode',eligibleTravels:travels.length,
      excludedZeroDurationTravels:audited.filter(t=>t.durationSeconds<=0).length,excludedSmallTravels:audited.filter(t=>t.positionRows<15).length,
      excludedQuayRows:raw.reception.excludedQuayRows,unidentifiedTravelRows:raw.base.qualified.filter(r=>r.retained&&r.operationType==='DECHG'&&!r.travelCode).length,
      meanSecondsPerPosition:available&&travels.length?Math.round(travels.reduce((n,t)=>n+t.timePerPositionSeconds,0)/travels.length):null,
      offTargetTravels:offTarget,offTargetPercent:available?pct(offTarget,travels.length):null,items,travels}};
}
