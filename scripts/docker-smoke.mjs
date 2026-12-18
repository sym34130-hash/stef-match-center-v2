import {execFileSync} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {pilotWorkbook} from '../tests/fixtures/pilot-workbook.mjs';

const docker = (...args) => execFileSync('docker',args,{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
try { docker('info','--format','{{.ServerVersion}}'); }
catch { console.error('DOCKER NON VALIDÉ : moteur Docker local indisponible.'); process.exit(2); }
const image=process.env.V2_DOCKER_IMAGE ?? 'stef-match-center-v2:validation';
if(process.argv.includes('--build'))docker('build','--platform','linux/amd64','-t',image,'.');
const volume='stef-v2-test-'+randomUUID(),credential=randomBytes(32).toString('hex');
const agencies=JSON.stringify([{code:'TST',name:'Agence synthétique Docker',accessCode:credential,canImport:true}]);
let id;
const launch=()=>docker('run','-d','--memory=512m','--memory-swap=512m','--cpus=0.1','--publish','127.0.0.1::4174','--mount',`type=volume,source=${volume},target=/tmp/stef-match-center-v2`,'--env',`STEF_AGENCIES_JSON=${agencies}`,image);
try {
  docker('volume','create',volume);
  id=launch();
  const host=docker('port',id,'4174/tcp').split('\n')[0];
  assert.match(host,/^127\.0\.0\.1:\d+$/);let base='http://'+host;
  async function ready(){
    for(let i=0;i<100;i++){
      assert.equal(docker('inspect','--format','{{.State.Running}}',id),'true');
      try{if((await fetch(base+'/api/health')).ok)return;}catch{/* startup */}
      await new Promise(resolve=>setTimeout(resolve,300));
    }
    console.error(docker('logs',id));
    console.error('Container state:',docker('inspect','--format','{{json .State}}',id));
    console.error('Current mapped port:',docker('port',id,'4174/tcp'));
    throw Error('Container did not become healthy at '+base);
  }
  await ready();
  const health=await(await fetch(base+'/api/health')).json();assert.equal(health.ok,true);assert.equal(health.variant,'v2-pilot');
  const html=await(await fetch(base+'/')).text();assert.match(html,/STEF Match Center 2/);
  for(const [,asset]of html.matchAll(/(?:src|href)="(\/assets\/[^" ]+)"/g))assert.equal((await fetch(base+asset)).status,200);
  assert.equal(docker('exec',id,'id','-u'),'1000');
  const headers={'x-access-code':credential},form=new FormData();
  form.set('file',new Blob([pilotWorkbook('TST')]),'synthetic-AH.xlsx');
  const uploaded=await fetch(base+'/api/agencies/TST/import',{method:'POST',headers,body:form});assert.equal(uploaded.status,200,await uploaded.clone().text());
  const before=(await uploaded.json()).snapshot;assert.equal(before.yellowCards.length,2);
  const saved=await fetch(base+'/api/agencies/TST/causerie',{method:'POST',headers:{...headers,'content-type':'application/json'},
    body:JSON.stringify({matchDate:before.match.date,expectedRevision:null,plan:{briefLayoutVersion:2,team:'EQUIPE SYNTHETIQUE',attack:['SAV conservé'],midfield:['Expédition conservée'],defense:['SST conservé']}})});
  assert.equal(saved.status,200,await saved.clone().text());
  docker('restart',id);const restartBase='http://'+docker('port',id,'4174/tcp').split('\n')[0];console.log('Dynamic port changed after restart:',restartBase!==base);base=restartBase;await ready();
  const after=(await(await fetch(base+'/api/agencies/TST/snapshot',{headers})).json()).snapshot;
  assert.deepEqual(after.summary,before.summary);assert.equal(after.importedAt,before.importedAt);assert.deepEqual(after.yellowCards,before.yellowCards);
  const brief=await(await fetch(base+'/api/agencies/TST/causerie?matchDate='+before.match.date,{headers})).json();assert.equal(brief.plan.team,'EQUIPE SYNTHETIQUE');
  docker('rm','-f',id);id=launch();base='http://'+docker('port',id,'4174/tcp').split('\n')[0];await ready();
  const recreated=(await(await fetch(base+'/api/agencies/TST/snapshot',{headers})).json()).snapshot;assert.deepEqual(recreated.summary,before.summary);assert.equal(recreated.importedAt,before.importedAt);
  const retained=await(await fetch(base+'/api/agencies/TST/causerie?matchDate='+before.match.date,{headers})).json();assert.equal(retained.plan.team,'EQUIPE SYNTHETIQUE');
  assert.doesNotMatch(docker('logs',id),/UnhandledPromiseRejection|uncaughtException/);
  console.log(JSON.stringify({container:true,architecture:'linux/amd64',memoryLimit:'512MiB',cpus:0.1,health:health.variant,persistentRestart:true,persistentRecreation:true,nonRoot:true,assets:true,source:'synthetic only'}));
} finally {
  if(id)docker('rm','-f',id);
  docker('volume','rm',volume);
}
