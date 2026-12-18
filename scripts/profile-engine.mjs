import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {benchmarkWorkbook} from '../tests/fixtures/benchmark-workbook.mjs';
const root=process.argv[2]??process.cwd();
const {profileCalculation}=await import(pathToFileURL(path.join(root,'server/ah/performance.mjs')));
const {buildSnapshotFromWorkbook}=await import(pathToFileURL(path.join(root,'server/ah/application.mjs')));
// Generate outside the measured region. The same 5,600 fictional source rows.
const buffer=benchmarkWorkbook(40);
const {result,phases}=profileCalculation(()=>buildSnapshotFromWorkbook(buffer,'synthetic-profile.xlsx','058'));
if(!result.ok)throw Error(JSON.stringify(result.error));
const start=performance.now(),serialized=JSON.stringify(result.snapshot,null,2);
console.log('V2_ENGINE_PHASE_PROFILE '+JSON.stringify({reference:root!==process.cwd(),phases,serializationMs:performance.now()-start,bytes:Buffer.byteLength(serialized),kpi:result.snapshot.operationalScore.indicators}));
