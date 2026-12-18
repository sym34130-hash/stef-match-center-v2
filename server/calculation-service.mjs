import {MatchExportError} from './match-export-model.mjs';
import {Worker} from 'node:worker_threads';
// One calculation at a time across agencies. Waiting uploads are bounded too.
const maxWaiting=3,maxQueuedBytes=24*1024*1024;
let worker=null,current=null,sequence=0;
const queue=[];
const unavailable=message=>Object.assign(new Error(message),{status:503,code:"CALCULATION_UNAVAILABLE"});
function fail(error){
  const pending=[...(current?[current]:[]),...queue];current=null;queue.length=0;
  const old=worker;worker=null;old?.terminate();
  for(const job of pending)job.reject(error);
}
function start(){
  if(worker)return;
  worker=new Worker(new URL('./calculation-worker.mjs',import.meta.url));
  const instance=worker;
  worker.on('message',message=>{
    if(worker!==instance||message.id!==current?.id)return;
    const job=current;let value,failure;
    if(message.error)failure=message.error.status ? new MatchExportError(message.error.status,message.error.message) : new Error(message.error.message);
    else try{value=typeof message.serialized==='string'?JSON.parse(message.serialized):message.result;}catch(error){failure=error;}
    // Give pending HTTP I/O a turn between decoding and the caller's work.
    setImmediate(()=>{
      if(worker!==instance||current!==job)return;
      current=null;if(failure)job.reject(failure);else job.resolve(value);
      next();
    });
  });
  worker.on('error',error=>{if(worker===instance)fail(error);});
  worker.on('exit',code=>{if(worker===instance)fail(unavailable('Calcul indisponible (worker arrêté, '+code+'). Réessaie.'));});
  worker.unref();
}
function next(){
  if(current)return;
  if(!queue.length){worker?.unref();return;}
  start();current=queue.shift();worker.ref();
  worker.postMessage({id:current.id,operation:current.operation,args:current.args});
}
export function calculate(operation,...args){
  const bytes=args.reduce((n,value)=>n+(value instanceof Uint8Array?value.byteLength:0),0);
  const queuedBytes=queue.reduce((n,job)=>n+job.bytes,0);
  if(current&&(queue.length>=maxWaiting||queuedBytes+bytes>maxQueuedBytes))
    return Promise.reject(unavailable('Calculs en cours. Réessaie après la fin des imports.'));
  return new Promise((resolve,reject)=>{queue.push({id:++sequence,operation,args,bytes,resolve,reject});next();});
}
export const buildSnapshotFromWorkbook=(...args)=>calculate('buildSnapshotFromWorkbook',...args);
export const buildCompositionViewFromWorkbook=(...args)=>calculate('buildCompositionViewFromWorkbook',...args);
export const refreshYellowCards=(...args)=>calculate('refreshYellowCards',...args);
export async function closeCalculationService(){
  const old=worker;worker=null;
  if(current||queue.length)fail(unavailable('Service de calcul arrêté.'));
  await old?.terminate();
}

export const renderMatchPdf=(model)=>calculate('renderMatchPdf',model).then(bytes=>Buffer.from(bytes));
