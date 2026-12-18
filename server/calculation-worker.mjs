import {renderMatchPdf} from './match-export-pdf.mjs';
import {profileCalculation} from './ah/performance.mjs';
import {parentPort} from 'node:worker_threads';
import {buildSnapshotFromWorkbook,buildCompositionViewFromWorkbook,refreshYellowCards} from './ah-engine.mjs';
const operations={buildSnapshotFromWorkbook,buildCompositionViewFromWorkbook,refreshYellowCards,renderMatchPdf};
parentPort.on('message', ({id,operation,args}) => {
  try {
    // Buffer is received as Uint8Array by structured clone; retain byte ownership.
    const index=operation==='refreshYellowCards'?1:0;
    if(args[index] instanceof Uint8Array)args[index]=Buffer.from(args[index].buffer,args[index].byteOffset,args[index].byteLength);
    const measured=process.env.STEF_PERFORMANCE_PROFILE==='1'?profileCalculation(()=>operations[operation](...args)):{result:operations[operation](...args)};
    const start=performance.now();
    if(Buffer.isBuffer(measured.result))parentPort.postMessage({id,result:measured.result});
    else parentPort.postMessage({id,serialized:JSON.stringify(measured.result)});
    if(measured.phases)console.log('V2_CALCULATION_PROFILE '+JSON.stringify({operation,phases:measured.phases,transferMs:performance.now()-start}));
  } catch(error) {parentPort.postMessage({id,error:{message:error.message,status:error.status,name:error.name}});}
});
