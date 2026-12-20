import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import net from 'node:net';import {once}from 'node:events';import {spawn}from 'node:child_process';import {fileURLToPath}from'node:url';
import{pilotRows,rawWorkbook}from'../tests/fixtures/pilot-workbook.mjs';
import{small106jPdf}from'../tests/fixtures/report106j.mjs';
const application=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const credential=agency=>'SYNTHETIC-ONLY-'+agency;
async function port(){const s=net.createServer();s.listen(0,'127.0.0.1');await once(s,'listening');const p=s.address().port;await new Promise(r=>s.close(r));return p;}
test('V2 native server: A:H import, recalculation, manual state, restart, errors and agency isolation',{timeout:180000},async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'stef-v2-native-')),runtime=application,data=path.join(dir,'agencies'),p=await port(),url=`http://127.0.0.1:${p}`;let child,logs='';
 async function start(){child=spawn(process.execPath,['server/index.mjs'],{cwd:runtime,env:{...process.env,NODE_ENV:'production',STEF_BIND_HOST:'127.0.0.1',PORT:String(p),STEF_DATA_DIR:data,STEF_AGENCIES_JSON:JSON.stringify([...['058','01K'].map(code=>({code,name:'Agence synthétique '+code,accessCode:credential(code),canImport:true})),{code:'058',name:'Agence synthétique 058',accessCode:credential('reader'),canImport:false}])},stdio:['ignore','pipe','pipe']});child.stderr.on('data',d=>logs+=d);for(let n=0;n<100;n++){try{if((await fetch(url+'/api/health')).ok)return;}catch{/* startup */}await new Promise(r=>setTimeout(r,100));}throw Error(logs);}
 async function stop(){if(child&&child.exitCode===null){child.kill('SIGTERM');await once(child,'exit');}}
 async function api(route,body,agency='058',method='POST'){const r=await fetch(url+'/api/agencies/'+agency+route,{method:body===undefined?'GET':method,headers:{'x-access-code':credential(agency),...(body===undefined?{}:{'content-type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,...await r.json()};}
 const rows=pilotRows('058');
 rows.find(row=>row[2]==='ZONAGE'&&row[3]==='OK-0')[4]='DECHG-UNKNOWN';
 rows.push(['OPERATEUR SYNTHETIQUE',rows[0][1],'CHG','SYN-REFERENCE','SYN-REFERENCE','058','EX',null]);
 const bytes=rawWorkbook(rows);
 const capture='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
 async function upload(b,name='raw.xlsx'){const form=new FormData();form.set('file',new Blob([b]),name);const r=await fetch(url+'/api/agencies/058/import',{method:'POST',headers:{'x-access-code':credential('058')},body:form});return {status:r.status,...await r.json()};}
 try{
 await start();const health=await fetch(url+'/api/health');assert.equal(health.status,200);assert.equal(health.headers.get('etag'),null);const imported=await upload(bytes);assert.equal(imported.status,200,JSON.stringify(imported));assert.equal(imported.snapshot.operationalScore.status,'available');const date=imported.snapshot.match.date;
 const referenceFiles = await Promise.all(['latest.xlsx','latest.json'].map(f=>fs.readFile(path.join(data,'058',f))));
 for (const invalid of [[...rows, [...rows[0]]], [...rows, ...pilotRows('058',{date:'2026-11-11'})]]) {
   const rejected = await upload(rawWorkbook(invalid));
   assert.equal(rejected.status,400);
   assert.match(rejected.message,/doublon exact|plusieurs services/i);
   assert.deepEqual(await Promise.all(['latest.xlsx','latest.json'].map(f=>fs.readFile(path.join(data,'058',f)))),referenceFiles);
   const reloaded = (await api('/snapshot')).snapshot;
   for (const field of ['summary','operationalScore','hourlyPerformance','overallHourlyPerformance',
     'players','compositionPeriods','yellowCards','yellowCardAudit','positions','candidate','zonageDiagnostic'])
     assert.deepEqual(reloaded[field],imported.snapshot[field],field);
 }
 const firstRevision=(await api('/sync-state')).snapshotRevision;
 const uncertain = new FormData();
 uncertain.append('file', new Blob([bytes]), 'retry.xlsx');
 const retry=await fetch(url+'/api/agencies/058/import',{method:'POST',
    headers:{'x-access-code':credential('058'),'x-expected-snapshot-revision':'empty'},body:uncertain});
 assert.equal(retry.status,409);
 assert.equal((await api('/sync-state')).snapshotRevision,firstRevision);
 const readerHeaders={'x-access-code':credential('reader')};
 assert.equal((await fetch(url+'/api/agencies/058/snapshot',{headers:readerHeaders})).status,200);
 assert.equal((await fetch(url+'/api/agencies/01K/snapshot',{headers:readerHeaders})).status,401);
 const readerFile=new FormData();readerFile.set('file',new Blob([bytes]),'reader.xlsx');
 assert.equal((await fetch(url+'/api/agencies/058/import',{method:'POST',headers:readerHeaders,body:readerFile})).status,403);
 assert.equal((await fetch(url+'/api/agencies/058/time-range',{method:'POST',headers:{...readerHeaders,'content-type':'application/json'},body:JSON.stringify({start:'13:00',end:'16:00'})})).status,403);
 const beforeSameRange=await api('/sync-state');
 const sameRange=await api('/time-range',{start:imported.snapshot.match.periodStart,end:imported.snapshot.match.periodEnd,criteria:imported.snapshot.performanceCriteria});
 assert.equal(sameRange.status,200);assert.equal(sameRange.snapshot.importedAt,imported.snapshot.importedAt);
 assert.deepEqual(sameRange.snapshot.operationalScore,imported.snapshot.operationalScore);
 assert.equal((await api('/sync-state')).snapshotRevision,beforeSameRange.snapshotRevision);

 const saved=await api('/causerie',{matchDate:date,expectedRevision:null,plan:{briefLayoutVersion:2,team:'Equipe locale',attack:['SAV conservé'],midfield:['Expédition conservée'],defense:['SST conservé'],coach:{tactic:'Priorité conservée',priority:'Priorité SST conservée'},redCards:'Contrôle manuel conservé',mercato:'Profil de recette',mercatoProfiles:{'profil de recette':'female'},attachments:{attack:[capture],midfield:[capture,capture],defense:[capture]}}});assert.equal(saved.status,200,JSON.stringify(saved));
 assert.equal((await api('/causerie',{matchDate:date,expectedRevision:null,plan:{team:'stale'}})).status,409);
 const withoutZone=await api('/travel-exclusions',{travelCode:'DECHG-UNKNOWN',excluded:true});
 assert.equal(withoutZone.status,200);
 assert.deepEqual([withoutZone.snapshot.summary.duelWon,withoutZone.snapshot.summary.duelTotal],[38,78]);
 assert.equal(withoutZone.snapshot.summary.possessionPositions.matched,39);
 const reinstated=await api('/travel-exclusions',{travelCode:'DECHG-UNKNOWN',excluded:false});
 assert.equal(reinstated.status,200);
 for(const field of ['summary','hourlyPerformance','overallHourlyPerformance','zonageDiagnostic','operationalScore']){
  assert.deepEqual(reinstated.snapshot[field],imported.snapshot[field],field);
 }
 const code=imported.snapshot.unloadingDuelQuality.duels[0].travelCode;
 const excluded=await api('/travel-exclusions',{travelCode:code,excluded:true});assert.equal(excluded.status,200);assert.equal(excluded.snapshot.excludedTravelCodes.includes(code),true);
 const configs=await api('/league-configs');const changed=await api('/league-configs',{configs:configs.configs.map(x=>({...x,scoreTargetPercent:57,zonageMinutes:27,loadingSeconds:142,unloadingSeconds:52})),expectedRevision:configs.leagueConfigRevision},'058','PUT');assert.equal(changed.status,200,JSON.stringify(changed));
 const range=await api('/time-range',{start:'13:00',end:'15:00',criteria:{zonageMinutes:27,loadingSeconds:142,unloadingSeconds:52,scoreTargetPercent:57}});assert.equal(range.status,200,JSON.stringify(range));assert.equal(range.snapshot.performanceCriteria.zonageMinutes,27);
 const safety=await api('/safety',{lastAccidentDate:'2026-09-01',expectedRevision:null},'058','PUT');assert.equal(safety.status,200);
 const previous=await fs.readFile(path.join(data,'058/latest.json'));const bad=await upload(Buffer.from('not Excel'));assert.equal(bad.status,400);assert.deepEqual(await fs.readFile(path.join(data,'058/latest.json')),previous);
 assert.equal((await api('/snapshot',undefined,'01K')).status,404);
 await stop();await start();const after=await api('/snapshot');assert.equal(after.status,200,JSON.stringify(after));assert.equal(after.snapshot.performanceCriteria.zonageMinutes,27);
 assert.equal((await api('/safety')).lastAccidentDate,'2026-09-01');
 const brief=await api('/causerie?matchDate='+date);assert.equal(brief.plan.team,'Equipe locale');assert.equal(brief.plan.coach.tactic,'Priorité conservée');assert.equal(brief.plan.coach.priority,'Priorité SST conservée');assert.equal(brief.plan.redCards,'Contrôle manuel conservé');assert.deepEqual(brief.plan.attachments,{attack:[capture],midfield:[capture,capture],defense:[capture]});assert.equal(brief.plan.mercatoProfiles['profil de recette'],'female');assert.deepEqual(brief.plan.defense,['SST conservé','','']);assert.equal((await api('/league-configs')).configs[0].zonageMinutes,27);
 const returned=await api('/time-range',{start:'13:00',end:'22:30'});assert.equal(returned.status,200);assert.equal(returned.snapshot.excludedTravelCodes.includes(code),true);
 const reimport=await upload(bytes);assert.equal(reimport.status,200);assert.equal((await api('/causerie?matchDate='+date)).plan.team,'Equipe locale');
 {
  const pdf=await upload(small106jPdf('17 septembre 2026'),'106J.pdf');assert.equal(pdf.status,200,JSON.stringify(pdf));assert.ok(pdf.snapshot.dailyIndicators.punctuality.arrivalPunctuality===81);
  assert.equal((await upload(bytes)).snapshot.dailyIndicators.punctuality.arrivalPunctuality,pdf.snapshot.dailyIndicators.punctuality.arrivalPunctuality);
 }
 const score=await api('/score-rules?leagueId=argent');
 const profile={version:1,indicators:[{id:'passRate',targetPercent:null,goalsFor:1,goalsAgainst:1},{id:'possessionPercent',targetPercent:null,goalsFor:1,goalsAgainst:1}]};
 const scoreSaved=await api('/score-rules',{leagueId:'argent',profile,expectedRevision:score.scoreRulesRevision},'058','PUT');assert.equal(scoreSaved.status,200,JSON.stringify(scoreSaved));
 await stop();await start();
 assert.equal((await api('/score-rules?leagueId=argent')).profile.indicators.length,2);
 assert.equal((await api('/snapshot')).snapshot.dailyIndicators.punctuality.arrivalPunctuality,81);
 const current=await api('/snapshot');const authoritative=await api('/causerie?matchDate='+date);assert.deepEqual(authoritative.plan.attachments,brief.plan.attachments);assert.equal(authoritative.plan.redCards,brief.plan.redCards);assert.equal(authoritative.plan.coach.priority,brief.plan.coach.priority);
 const q=new URLSearchParams({leagueId:'argent',matchDate:current.snapshot.match.date,importedAt:current.snapshot.importedAt,zonageMinutes:'27',loadingSeconds:'142',unloadingSeconds:'52',scoreTargetPercent:'57',causerieRevision:authoritative.causerieRevision??'',scoreRulesRevision:scoreSaved.scoreRulesRevision??'',pdfProfileRevision:''});
 const exportResponse=await fetch(url+'/api/agencies/058/export/match.pdf?'+q,{headers:{'x-access-code':credential('058')}});assert.equal(exportResponse.status,200,exportResponse.status===200?'':await exportResponse.text());assert.equal(Buffer.from(await exportResponse.arrayBuffer()).subarray(0,4).toString(),'%PDF');
 // Simulate an existing v4 import whose stored list still includes the 13:00 card.
 const narrow=await api('/time-range',{start:'13:30',end:'22:30'});
 assert.equal(narrow.status,200);
 assert.deepEqual(narrow.snapshot.yellowCards.map(c=>c.travelCode),['CHG-FAST']);
 const stored=path.join(data,'058','latest.json');
 const old=JSON.stringify({...narrow.snapshot,yellowCards:imported.snapshot.yellowCards,yellowCardAudit:imported.snapshot.yellowCardAudit});
 await fs.writeFile(stored,old);
 const scoped=(await api('/snapshot')).snapshot;
 assert.deepEqual(scoped.yellowCards,narrow.snapshot.yellowCards);
 assert.deepEqual(scoped.yellowCardAudit.byReason,{temperature:0,loading:1,other:0});
 assert.equal(scoped.yellowCardAudit.matrix.temperatureCandidates,0);
 assert.equal(scoped.yellowCardAudit.matrix.loadingCandidates,1);
 assert.deepEqual(scoped.operationalScore,narrow.snapshot.operationalScore);
 assert.equal(await fs.readFile(stored,'utf8'),old);
 assert.equal(logs.includes('TypeError'),false,logs);
 }finally{await stop();await fs.rm(dir,{recursive:true,force:true});}
});
