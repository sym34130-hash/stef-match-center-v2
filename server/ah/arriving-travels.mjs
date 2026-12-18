// Arrival annotation only. Reconstruct the historical blank "Poz non zonées"
// filter from ZONAGE presence in raw data; never read that calculated column.
const epoch=Date.UTC(1899,11,30);
const wallMillis=serial=>new Date(epoch+serial*86400000).getTime();
const minute=serial=>{const d=new Date(wallMillis(serial));return d.getUTCHours()*60+d.getUTCMinutes();};
export function historicalArrivalAnnotations(items,rows,period) {
  const zoned=new Set(rows.filter(r=>r.operationType==='ZONAGE'&&r.position&&r.reason!=='travel-exclusion').map(r=>r.position));
  const first=new Map();
  for(const row of rows) {
    if(!row.retained||row.operationType!=='DECHG'||!row.travelCode||!zoned.has(row.position)||!Number.isFinite(row.serial))continue;
    const previous=first.get(row.travelCode);
    if(!previous||wallMillis(row.serial)<wallMillis(previous.serial))first.set(row.travelCode,row);
  }
  const codesByHour=new Map();
  for(const row of [...first.values()].sort((a,b)=>wallMillis(a.serial)-wallMillis(b.serial)||a.travelCode.localeCompare(b.travelCode,'fr'))) {
    const m=minute(row.serial),inside=period.isOvernight||period.endMinutes<period.startMinutes
      ?m>=period.startMinutes||m<=period.endMinutes:m>=period.startMinutes&&m<=period.endMinutes;
    if(!inside)continue;
    const hour=Math.floor(m/60),codes=codesByHour.get(hour)??[];codes.push(row.travelCode);codesByHour.set(hour,codes);
  }
  const annotated=items.map(item=>({...item,arrivingTravels:(codesByHour.get(item.hour)??[]).length,arrivingTravelCodes:codesByHour.get(item.hour)??[]}));
  // Keep the historical chronological axis across midnight, rather than 00h first.
  if(period.isOvernight||period.endMinutes<period.startMinutes){
    const firstHour=Math.floor(period.startMinutes/60);
    annotated.sort((a,b)=>(a.hour-firstHour+24)%24-(b.hour-firstHour+24)%24);
  }
  return annotated;
}
