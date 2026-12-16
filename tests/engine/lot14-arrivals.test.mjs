import test from'node:test';import assert from'node:assert/strict';
import {historicalArrivalAnnotations}from'../../server/ah/arriving-travels.mjs';
const at=(t,date='2026-09-10')=>(Date.parse(date+'T'+t+'Z')-Date.UTC(1899,11,30))/86400000;
const r=(code,time,type='DECHG',position=code,retained=true,date)=>({travelCode:code,serial:at(time,date),operationType:type,position,retained});
const period={startMinutes:13*60,endMinutes:22*60+30,isOvernight:false};
const items=Array.from({length:24},(_,hour)=>({hour,won:7,total:10,rate:70}));
const check=rows=>historicalArrivalAnnotations(items,rows,period);
test('arrivals require a zoned position, without changing hourly arithmetic',()=>{
 const result=check([r('NOZONE','13:01:00'),r('LATER','13:05:00','DECHG','P0'),r('LATER','16:01:00','DECHG','P1'),r('OTHER','17:00:00','ZONAGE','P1',false)]);
 assert.deepEqual(result[13].arrivingTravelCodes,[]);assert.deepEqual(result[16].arrivingTravelCodes,['LATER']);
 assert.deepEqual(result.map(({hour,won,total,rate})=>({hour,won,total,rate})),items);
});
test('first eligible arrival is found before filtering time; repeated codes counted once across dates',()=>{
 const result=check([r('EARLY','12:52:00'),r('EARLY','13:05:00'),r('EARLY','14:00:00','ZONAGE'),r('REUSED','13:10:00','DECHG','REUSED',true,'2026-09-09'),r('REUSED','15:00:00'),r('REUSED','16:00:00','ZONAGE')]);
 assert.deepEqual(result[13].arrivingTravelCodes,['REUSED']);assert.equal(result.flatMap(x=>x.arrivingTravelCodes).length,1);
});
test('boundaries, exclusions, empty codes, minute-end inclusion and chronological tie order',()=>{
 const rows=[r('B','13:00:00'),r('A','13:00:00'),r('X','13:20:00','DECHG','X',false),r('','13:10:00'),r('END','22:30:59'),r('OUT','22:31:00'),...['A','B','X','END','OUT',''].map(code=>r(code,'23:00:00','ZONAGE'))];
 const result=check(rows);assert.deepEqual(result[13].arrivingTravelCodes,['A','B']);assert.deepEqual(result[22].arrivingTravelCodes,['END']);
 assert.equal(result.reduce((n,h)=>n+h.arrivingTravels,0),3);
});
test('midnight and sub-second boundaries follow source clock, not rounded seconds',()=>{
 const rows=[r('A','00:59:59.600'),r('B','01:00:00'),r('A','02:00:00','ZONAGE'),r('B','02:01:00','ZONAGE')];
 const result=historicalArrivalAnnotations(items,rows,{startMinutes:22*60,endMinutes:6*60+30,isOvernight:true});
 assert.deepEqual(result.find(x=>x.hour===0).arrivingTravelCodes,['A']);assert.deepEqual(result.find(x=>x.hour===1).arrivingTravelCodes,['B']);
 assert.deepEqual(result.slice(0,4).map(x=>x.hour),[22,23,0,1]);
});
