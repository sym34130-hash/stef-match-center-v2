import test from 'node:test';import assert from'node:assert/strict';import {applyHistoricalReception}from '../../server/ah/reception.mjs';import {normalizeTimeRange}from '../../server/match-engine.mjs';
test('Lot12 reception uses the same dated selection as the historical UI, not new physical trip cycles',()=>{
 const rows=[];for(const[date,count]of[['2026-11-10',20],['2026-11-11',30]])for(let i=0;i<count;i++)rows.push({sourceRow:rows.length+2,serial:(Date.parse(date+'T13:00:00Z')-Date.UTC(1899,11,30))/86400000+i/1440,operator:'A',position:date+'-'+i,travelCode:'SAME-CODE',agencySegment:'058',segmentType:'EX',operationType:'DECHG'});
 const s={loadingQuality:{targeted:1,offTarget:0},candidate:{observedIndicators:{},availability:{}},operationalScore:{indicators:{}}};
 applyHistoricalReception(s,rows,normalizeTimeRange('13:00','22:30'),{zonageMinutes:30,loadingSeconds:165,unloadingSeconds:60},{clients:[{code:'not-known-in-source'}]});
 assert.equal(s.unloadingHourlyAnalysis.night.startDate,'2026-11-11');assert.equal(s.unloadingQuality.eligibleTrips,1);
 assert.equal(s.unloadingDuelQuality.duels[0].positions,30);assert.equal(s.receptionScope.clientColumnPresent,false);
 assert.equal(s.unloadingHourlyAnalysis.items.reduce((n,x)=>n+x.travelCount,0),1);
});
