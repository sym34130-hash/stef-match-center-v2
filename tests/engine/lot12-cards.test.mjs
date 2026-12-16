import test from 'node:test';import assert from 'node:assert/strict';import {calculatedCards}from '../../server/ah/yellow-cards.mjs';
const at=(h,m=0)=>(Date.UTC(2026,10,6,h,m)-Date.UTC(1899,11,30))/86400000;
const row=(op,type,temperature=null,h=14)=>({operator:op,operationType:type,temperature,travelCode:'T',serial:at(h),retained:true});
function engine(rows,travels=[]){return {rows,raw:{base:{qualified:rows,loading:{travels}}}};}
const opts={temperatureAvailable:true,referenceWindow:{kind:'all-import'},operatorGrouping:true};
test('Lot12 cards: approved collective DECHG-only rule; one valid reading protects the group',()=>{
 assert.equal(calculatedCards(engine([row('A','CHG')]),opts).cards.length,0);
 const cards=calculatedCards(engine([row('B','DECHG',3),row('A','DECHG')]),opts).cards;
 assert.equal(cards.length,0); // Cached temperature selection no longer proves personal responsibility.
 assert.equal(calculatedCards(engine([row('A','DECHG',3),row('B','DECHG')]),opts).cards.length,0);
 assert.equal(calculatedCards(engine([row('A','DECHG')]),{...opts,temperatureAvailable:false}).cards.length,0);
});
test('Lot12 cards: source qualification window independent of the visible window',()=>{
 const result=calculatedCards(engine([row('A','DECHG',3,21),row('A','DECHG',null,23)]),{...opts,referenceWindow:{kind:'clock',start:'22:00',endExclusive:'06:00'}});
 assert.equal(result.cards.length,1);assert.equal(result.decisions.length,1);assert.equal(result.decisions[0].reason,'collective-temperature-missing');
});
test('Lot12 cards: an unauditable loading summary cannot create a named card',()=>{
 const t={travelCode:'T',operationalDate:46332,eligible:true,secondsPerPosition:29.9,first:at(14),excludedFromLoading:false};
 const r=calculatedCards(engine([row('A','CHG')],[t]),opts);assert.equal(r.cards.filter(c=>c.reason==='Chargement à quai').length,0);assert.equal(r.unresolved[0].reason,'loading-source-incomplete');
});
