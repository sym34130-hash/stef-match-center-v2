// Recommended and parity strategies remain explicitly separate.
const second = serial => Math.round(serial * 86400);
const minute = serial => Math.floor(Math.round(serial % 1 * 86400) / 60);
export function compareZonage(reception, zonage, thresholdMinutes, { granularity = 'minute', arithmetic = 'seconds-inclusive' } = {}) {
  if (![reception, zonage, thresholdMinutes].every(Number.isFinite) || thresholdMinutes <= 0) return { seconds: null, won: false, reason: 'missing-or-invalid' };
  if (!['minute','second'].includes(granularity) || !['seconds-inclusive','excel-fraction-parity'].includes(arithmetic)) throw new Error('Unknown explicit zonage strategy');
  // Excel serials include the calendar day. Only the time-window filters use a clock alone.
  const days = Math.floor(zonage) - Math.floor(reception);
  const delta = granularity === 'minute'
    ? (days * 1440 + minute(zonage) - minute(reception)) * 60
    : second(zonage) - second(reception);
  if (delta < 0) return { seconds: null, won: false, reason: 'zonage-before-reception' };
  if (arithmetic === 'excel-fraction-parity' && granularity !== 'minute') throw new Error('Excel Heure 2 parity requires minute granularity');
  return { seconds: delta, won: arithmetic === 'excel-fraction-parity'
    ? days + minute(zonage)/1440-minute(reception)/1440 <= thresholdMinutes/1440
    : delta <= thresholdMinutes*60, reason: null };
}

export function comparePositionZonage(operations, thresholdMinutes, strategy) {
  // Order qualified events by full timestamp before applying the configured precision.
  let reception = Infinity, zonage = Infinity;
  for (const row of operations) {
    if (row.operationType === 'DECHG') reception = Math.min(reception, row.serial);
    if (row.operationType === 'ZONAGE') zonage = Math.min(zonage, row.serial);
  }
  if (reception === Infinity || zonage === Infinity) return {seconds: null, won: false, reason: 'missing-event'};
  return compareZonage(reception, zonage, thresholdMinutes, strategy);
}

export function qualificationTrace(base, config) {
  const parse=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
  const window=config.operatorReferenceWindow;
  const within=r=>{if(window.kind==='all-import')return true;const m=minute(r.serial),a=parse(window.start),b=parse(window.endExclusive);return a<b?m>=a&&m<b:m>=a||m<b;};
  const key=r=>config.operatorAggregationScope==='operational-day'?`${Math.floor(r.serial-parse(config.operationalDayStart)/1440)}\0${r.operator}`:r.operator;
  const grouped=Map.groupBy(base.qualified.filter(row => row.reason !== "travel-exclusion" && within(row)),key);
  const groups=new Map([...grouped].map(([k,rs])=>[k,{count:rs.length,duration:(Math.max(...rs.map(r=>r.serial))-Math.min(...rs.map(r=>r.serial)))*86400}]));
  return base.qualified.map(r=>{
    const reference=groups.get(key(r)),duration=reference?.duration??null;
    return {sourceRow:r.sourceRow,operator:r.operator,travelCode:r.travelCode,position:r.position,serial:r.serial,operationType:r.operationType,retained:r.retained,reason:r.reason,
      referenceWindow:window,scope:config.operatorAggregationScope,referenceRows:reference?.count??null,referenceDurationSeconds:duration,
      thresholds:{minimumOperations:config.operatorMinimumOperations,minimumDurationSeconds:config.operatorMinimumDurationSeconds},
      interpretation:r.reason==='travel-exclusion'?'travel-exclusion':!reference?'absent-from-reference-window':r.reason==='operator-threshold'?'below-explicit-thresholds'
        :r.reason==='reception-not-first-minute'?'not-first-DECHG-minute':'retained'};
  });
}
export function applyPassRecommendation(raw,config,threshold,mode='seconds-inclusive-minute'){
 const modes={'seconds-inclusive-minute':{granularity:'minute',arithmetic:'seconds-inclusive'},'excel-fraction-minute':{granularity:'minute',arithmetic:'excel-fraction-parity'},'seconds-inclusive-second':{granularity:'second',arithmetic:'seconds-inclusive'}};
 if(!modes[mode])throw new Error('Unsupported explicit pass recommendation');
 const minuteOf=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
 const inWindow=(serial,w)=>{if(w.kind==='all-import')return true;const m=minute(serial),a=minuteOf(w.start),b=minuteOf(w.endExclusive);return a<b?m>=a&&m<b:m>=a||m<b;};
 const selected=new Set(raw.base.selected.sourceRows);
 const source=raw.base.qualified.filter(r=>r.position&&inWindow(r.serial,config.dzReferenceWindow)&&(config.dzPivotScope==='selected-period'?selected.has(r.sourceRow):r.retained));
 const byPosition=Map.groupBy(source,r=>r.position);
 const decisions=new Map([...byPosition].map(([position,ops])=>
  [position,comparePositionZonage(ops,threshold,modes[mode])]));
 const rows=raw.passes.rows.map(r=>{const decision=decisions.get(r.position)??{seconds:null,won:false};return {...r,dzSeconds:decision.seconds,won:decision.won};});
 const series=values=>[...Map.groupBy(values,r=>r.hour)].map(([hour,items])=>({hour,won:items.filter(r=>r.won).length,total:items.length,rate:Math.round(items.filter(r=>r.won).length/items.length*1000)/10})).sort((a,b)=>a.hour-b.hour);
 return {...raw.passes,won:rows.filter(r=>r.won).length,total:rows.length,percent:rows.length?Math.round(rows.filter(r=>r.won).length/rows.length*1000)/10:null,
  rows,hourly:series(rows),hourlyDechg:series(rows.filter(r=>r.operationType==='DECHG')),strategy:mode};
}
