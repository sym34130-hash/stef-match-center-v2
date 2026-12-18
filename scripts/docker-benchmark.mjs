import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {operationBenchmarkWorkbook,benchmarkWorkbook,benchmarkSizes} from '../tests/fixtures/benchmark-workbook.mjs';
import {small106jPdf} from '../tests/fixtures/report106j.mjs';

const option = (key, fallback) => process.argv.find(arg=>arg.startsWith('--'+key+'='))?.split('=')[1] ?? fallback;
const memory=Number(option('memory','512')),cpus=Number(option('cpus','0.1')),repetitions=Number(option('repetitions','3'));
assert.ok([512,1024,2048].includes(memory));assert.ok(cpus>0&&cpus<=2);assert.ok(repetitions>=1&&repetitions<=5);
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
try{docker('info','--format','{{.ServerVersion}}');}catch{console.error('DOCKER NON VALIDÉ : aucune mesure Linux/cgroup disponible.');process.exit(2);}
const image=process.env.V2_DOCKER_IMAGE??'stef-match-center-v2:validation';
const imageId=docker('image','inspect','--format','{{.Id}}',image),all=[];
const exactExpected=JSON.parse(fs.readFileSync(new URL('../tests/fixtures/benchmark-expected.json',import.meta.url)));
const expected={passRate:50,loadingPercent:100,unloadingPercent:66.7,possessionPercent:66.7};
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
for(let repetition=1;repetition<=repetitions;repetition++){
  const writer=randomBytes(24).toString('hex'),reader=randomBytes(24).toString('hex'),other=randomBytes(24).toString('hex');
  const clients = Array.from({length:6}, (_, i) => ({
    code: String(60+i).padStart(3, '0'), name: 'Agence fictive '+i, accessCode: randomBytes(24).toString('hex'), canImport: true,
  }));
  const agencies=JSON.stringify([...clients,{code:'058',name:'Agence fictive A',accessCode:writer,canImport:true},{code:'058',name:'Agence fictive A',accessCode:reader,canImport:false},{code:'059',name:'Agence fictive B',accessCode:other,canImport:true}]);
  const result={memoryMiB:memory,cpus,repetition:Number(process.env.V2_BENCHMARK_CAMPAIGN??repetition),imageId,commit:process.env.GITHUB_SHA??null,stages:[],ephemeralStorage:true};let id,url;
  const state=()=>JSON.parse(docker('inspect','--format','{{json .State}}',id));
  function resources(){
    const text=docker('exec',id,'sh','-c','for f in memory.current memory.peak memory.max memory.events cpu.stat; do echo "$f"; cat /sys/fs/cgroup/"$f"; done');
    const sections={};let key;
    for(const line of text.split('\n')){if(['memory.current','memory.peak','memory.max','memory.events','cpu.stat'].includes(line))sections[key=line]=[];else sections[key]?.push(line);}
    const pairs=lines=>Object.fromEntries((lines??[]).map(line=>{const[k,v]=line.split(/\s+/);return[k,Number(v)];}));
    return {currentBytes:Number(sections['memory.current']?.[0]),cumulativePeakBytes:Number(sections['memory.peak']?.[0]),limitBytes:Number(sections['memory.max']?.[0]),events:pairs(sections['memory.events']),cpu:pairs(sections['cpu.stat'])};
  }
  const headers=(key=writer)=>({'x-access-code':key});
  async function response(route,init={}){return fetch(url+route,{...init,headers:{connection:'close',...init.headers},signal:AbortSignal.timeout(240000)});}
  async function api(route,body,{agency='058',method='POST',key=writer}={}){
    const r=await response('/api/agencies/'+agency+route,{method:body===undefined?'GET':method,headers:{...headers(key),...(body===undefined?{}:{'content-type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
    assert.equal(r.status,200,'HTTP '+r.status+' '+route);return r.json();
  }
  async function upload(bytes,{agency='058',key=writer,pdf=false}={}){
    const form=new FormData();form.set('file',new Blob([bytes]),pdf?'synthetic-106J.pdf':'synthetic-AH.xlsx');
    const r=await response('/api/agencies/'+agency+'/import',{method:'POST',headers:headers(key),body:form});assert.equal(r.status,200,'Import HTTP '+r.status);return (await r.json()).snapshot;
  }
  async function measure(name,action){result.activeStage=name;const before=resources(),started=performance.now(),value=await action(),elapsedMs=Math.round(performance.now()-started);const after=resources();result.stages.push({name,elapsedMs,before,after});assert.equal(after.events.oom_kill??0,0,'OOM cgroup');result.activeStage=null;return value;}
  async function ready(){
    const started=performance.now();
    while(performance.now()-started<180000){assert.equal(state().Running,true,'Container exited at startup');try{const r=await response('/api/health');if(r.ok){const h=await r.json();assert.equal(h.variant,'v2-pilot');return Math.round(performance.now()-started);}}catch{/* genuine cold start */}await pause(250);}
    throw Error('Cold startup exceeded 180s');
  }
  try{
    id=docker('run','-d','--memory',memory+'m','--memory-swap',memory+'m','--cpus',String(cpus),'--publish','127.0.0.1::4174','--env','STEF_PERFORMANCE_PROFILE=1','--env','STEF_AGENCIES_JSON='+agencies,image);
    url='http://'+docker('port',id,'4174/tcp').split('\n')[0];result.coldStartMs=await ready();result.startup=resources();
    assert.equal(docker('exec',id,'id','-u'),'1000');result.nodeVersion=docker('exec',id,'node','--version');
    assert.equal((await response('/api/agencies/058/snapshot')).status,401);
    const session=await response('/api/session',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({agencyCode:'058',accessCode:writer})});assert.equal(session.status,200);
    await pause(1000);result.idle=resources();
    for(const[name,groups]of Object.entries({...benchmarkSizes,rows3000:3000/140,rows6000:6000/140,rows10000:10000/140,rows20000:20000/140})){
      const count=Math.round(groups*140),bytes=name.startsWith('rows')?operationBenchmarkWorkbook(count):benchmarkWorkbook(groups);let concurrentHealthMs;const healthSamples=[];let finished=false;
      const snap=await measure('import-'+name,async()=>{
        const [imported]=await Promise.all([upload(bytes).finally(()=>{finished=true;}),(async()=>{await pause(100);do {const t=performance.now();const r=await response('/api/health');assert.equal(r.status,200);healthSamples.push(Math.round(performance.now()-t));await pause(100);} while(!finished);concurrentHealthMs=Math.max(...healthSamples);})()]);return imported;
      });
      if(name.startsWith('rows')){const e=exactExpected[count];assert.deepEqual(snap.operationalScore.indicators,e.kpi);assert.equal(snap.summary.operations,e.operations);assert.equal(snap.summary.sourceRows,e.sourceRows);assert.equal(snap.positions.length,e.positions);assert.equal(snap.yellowCards.length,e.yellowCards);}
      else {assert.deepEqual(snap.operationalScore.indicators,expected);assert.equal(snap.summary.operations,groups*140);assert.equal(snap.positions.length,groups*100);assert.equal(snap.yellowCards.length,groups*2);}
      Object.assign(result.stages.at(-1),{rows:groups*140,xlsxBytes:bytes.length,healthDuringImportMs:concurrentHealthMs,healthSamplesMs:healthSamples,kpiChecks:true});
    }
    const typical=benchmarkWorkbook(benchmarkSizes.daily),different=benchmarkWorkbook(benchmarkSizes.daily,'058','2026-11-11');
    for(let n=0;n<10;n++)await measure('successive-import-'+(n+1),()=>upload(n%2?different:typical));
    await measure('AG-compatible',async()=>{
      const {pilotRows,rawWorkbook}=await import('../tests/fixtures/pilot-workbook.mjs');const s=await upload(rawWorkbook(pilotRows(),{temperature:false}));assert.equal(s.yellowCardAudit.byReason.temperature,0);assert.equal(s.yellowCardAudit.temperatureSourceAvailable,false);assert.equal(s.yellowCardAudit.temperatureStatus,'source-unavailable');
    });
    await measure('restore-AH',()=>upload(typical));
    const form=new FormData();form.set('file',new Blob([typical]),'synthetic.xlsx');assert.equal((await response('/api/agencies/058/import',{method:'POST',headers:headers(reader),body:form})).status,403);
    assert.equal((await response('/api/agencies/059/snapshot',{headers:headers(writer)})).status,401);
    const foreign=await response('/api/agencies/059/snapshot',{headers:headers(other)});assert.equal(foreign.status,404);
    await measure('two-agencies-concurrent-imports',()=>Promise.all([upload(typical),upload(benchmarkWorkbook(benchmarkSizes.daily,'059'),{agency:'059',key:other})]));
    await measure('two-readers-same-agency',()=>Promise.all([api('/snapshot'),api('/snapshot',undefined,{key:reader})]));
    for(let n=0;n<3;n++){
      await measure('recalculate-'+n,()=>api('/time-range',{start:'13:00',end:n%2?'15:00':'22:30',criteria:{zonageMinutes:n%2?27:30,loadingSeconds:n%2?142:165,unloadingSeconds:n%2?52:60,scoreTargetPercent:50}}));
      await measure('pdf-import-'+n,()=>upload(small106jPdf('17 septembre 2026'),{pdf:true}));
    }
    const rangeSnapshot=(await api('/snapshot')).snapshot;
    const beforeRepeatedRange=await api('/sync-state');
    for(let n=0;n<3;n++)await measure('unchanged-period-'+n,async()=>{
      const s=(await api('/time-range',{start:rangeSnapshot.match.periodStart,end:rangeSnapshot.match.periodEnd,criteria:rangeSnapshot.performanceCriteria})).snapshot;
      assert.equal(s.importedAt,rangeSnapshot.importedAt);
      assert.deepEqual(s.operationalScore,rangeSnapshot.operationalScore);
    });
    assert.equal((await api('/sync-state')).snapshotRevision,beforeRepeatedRange.snapshotRevision);
    await measure('navigation-and-export-during-import',async()=>{
      const s=(await api('/snapshot',undefined,{agency:'059',key:other})).snapshot,c=s.performanceCriteria;
      const rules=await api('/score-rules?leagueId=argent',undefined,{agency:'059',key:other});
      const q=new URLSearchParams({leagueId:'argent',matchDate:s.match.date,importedAt:s.importedAt,zonageMinutes:String(c.zonageMinutes),loadingSeconds:String(c.loadingSeconds),unloadingSeconds:String(c.unloadingSeconds),scoreTargetPercent:String(c.scoreTargetPercent),causerieRevision:'',scoreRulesRevision:rules.scoreRulesRevision??'',pdfProfileRevision:''});
      const fresh=benchmarkWorkbook(40,'058','2026-11-12'),latencies={};
      await Promise.all([upload(fresh),(async()=>{await pause(200);const t=performance.now();await api('/snapshot',undefined,{agency:'059',key:other});latencies.snapshotMs=Math.round(performance.now()-t);})(),(async()=>{await pause(300);const t=performance.now();const r=await response('/api/agencies/059/export/match.pdf?'+q,{headers:headers(other)});assert.equal(r.status,200);assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0,4).toString(),'%PDF');latencies.pdfMs=Math.round(performance.now()-t);})()]);
      result.concurrentNavigation=latencies;
    });
    const current=(await api('/snapshot')).snapshot;
    const configs=await api('/league-configs');await measure('league-config-save',()=>api('/league-configs',{configs:configs.configs,expectedRevision:configs.leagueConfigRevision},{method:'PUT'}));
    const brief=await measure('brief-save',()=>api('/causerie',{matchDate:current.match.date,expectedRevision:null,plan:{briefLayoutVersion:2,team:'EQUIPE FICTIVE',attack:['SAV'],midfield:['EXPEDITION'],defense:['SST']}}));
    const exclusion=current.unloadingDuelQuality.duels[0].travelCode;
    await measure('exclusion-add',()=>api('/travel-exclusions',{travelCode:exclusion,excluded:true}));await measure('exclusion-remove',()=>api('/travel-exclusions',{travelCode:exclusion,excluded:false}));
    for(let n=0;n<3;n++)await measure('pdf-export-'+n,async()=>{
      const s=(await api('/snapshot')).snapshot,c=s.performanceCriteria;const rules=await api('/score-rules?leagueId=argent');
      const q=new URLSearchParams({leagueId:'argent',matchDate:s.match.date,importedAt:s.importedAt,zonageMinutes:String(c.zonageMinutes),loadingSeconds:String(c.loadingSeconds),unloadingSeconds:String(c.unloadingSeconds),scoreTargetPercent:String(c.scoreTargetPercent),causerieRevision:brief.causerieRevision??'',scoreRulesRevision:rules.scoreRulesRevision??'',pdfProfileRevision:''});
      const r=await response('/api/agencies/058/export/match.pdf?'+q,{headers:headers()});assert.equal(r.status,200);assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0,4).toString(),'%PDF');
    });
    for(let n=0;n<6;n++)await measure('alternating-read-'+n,()=>api('/snapshot'));
    if (memory === 512) {
      // Separate agencies are necessary to exercise admission before the per-site lock.
      const attempts = clients.map(({code,accessCode}) => {
        const bytes = operationBenchmarkWorkbook(3000,code);
        const scope = '/api/agencies/'+code;
        const send = async () => {
          const body = new FormData();
          body.set('file', new Blob([bytes]), 'synthetic.xlsx');
          const r = await response(scope+'/import', {method:'POST',body,
            headers:{...headers(accessCode),'x-expected-snapshot-revision':'empty'}});
          const data = await r.json();
          if (r.status===503) {
            assert.equal(r.headers.get('retry-after'),'5');
            assert.ok(data.message && data.action);
          } else {
            assert.equal(r.status,200);
            assert.equal(data.snapshot.agency.code,code);
            assert.equal(data.snapshot.summary.sourceRows,3000);
          }
          return r.status;
        };
        return {send, read:()=>response(scope+'/snapshot',{headers:headers(accessCode)})};
      });
      const statuses = await measure('six-imports',()=>Promise.all(attempts.map(t=>t.send())));
      assert.equal(statuses.filter(s=>s===503).length,3);
      result.saturation = {statuses,retried:0,verified:0};
      await measure('controlled-retries',async()=>{
        for (const [i,t] of attempts.entries()) {
          if (statuses[i]===503) {
            const absent=await t.read();
            assert.equal(absent.status,404);
            await absent.arrayBuffer();
            assert.equal(await t.send(),200);
            result.saturation.retried++;
          }
          const snapshot=(await (await t.read()).json()).snapshot;
          assert.equal(snapshot.agency.code,clients[i].code);
          assert.equal(snapshot.summary.sourceRows,3000);
          result.saturation.verified++;
        }
        assert.equal((await api('/snapshot')).snapshot.agency.code,'058');
      });
    }
    await pause(2000);const collectedLogs=docker('logs',id);result.eventLoopProfiles=collectedLogs.split('\n').filter(line=>line.startsWith('V2_EVENT_LOOP_PROFILE ')).map(line=>JSON.parse(line.slice('V2_EVENT_LOOP_PROFILE '.length)));result.storageProfiles=collectedLogs.split('\n').filter(line=>line.startsWith('V2_STORAGE_PROFILE ')).map(line=>JSON.parse(line.slice('V2_STORAGE_PROFILE '.length)));result.calculationProfiles=collectedLogs.split('\n').filter(line=>line.startsWith('V2_CALCULATION_PROFILE ')).map(line=>JSON.parse(line.slice('V2_CALCULATION_PROFILE '.length)));result.returnToIdle=resources();assert.equal(state().OOMKilled,false);result.restartCount=Number(docker('inspect','--format','{{.RestartCount}}',id));assert.equal(result.restartCount,0);result.performanceTargets={import5600Under10s:result.stages.find(s=>s.name==='import-daily').elapsedMs<10000,healthDuringImportsUnder1s:result.stages.filter(s=>s.healthDuringImportMs!==undefined).every(s=>s.healthDuringImportMs<1000)};result.functionalPass=true;
    // Recreating without a volume models accepted ephemeral loss, not Render's full sleep platform.
    docker('rm','-f',id);id=docker('run','-d','--memory',memory+'m','--memory-swap',memory+'m','--cpus',String(cpus),'--publish','127.0.0.1::4174','--env','STEF_PERFORMANCE_PROFILE=1','--env','STEF_AGENCIES_JSON='+agencies,image);url='http://'+docker('port',id,'4174/tcp').split('\n')[0];result.recreatedColdStartMs=await ready();assert.equal((await response('/api/agencies/058/snapshot',{headers:headers()})).status,404);result.acceptedEphemeralLossVerified=true;
  }catch(error){result.functionalPass=false;result.failure=error.message;result.failureCause=error.cause?.message??null;if(id)try{const s=state();result.containerState={running:s.Running,oomKilled:s.OOMKilled,exitCode:s.ExitCode,error:s.Error};}catch{/* container unavailable */}}
  finally{if(id)try{docker('rm','-f',id);}catch(error){result.cleanupFailure=error.message;result.functionalPass=false;}all.push(result);console.log('V2_BENCHMARK_RESULT '+JSON.stringify(result));}
}
if(all.some(r=>!r.functionalPass))process.exitCode=1;
