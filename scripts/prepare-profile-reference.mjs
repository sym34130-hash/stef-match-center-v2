// Instrument only a disposable archive of the frozen reference. No formulas change.
import fs from 'node:fs';import path from 'node:path';
const root=path.resolve(process.argv[2]??'');
if(root===process.cwd()||!root.includes('reference-profile'))throw Error('Dedicated reference-profile directory required');
fs.copyFileSync('server/ah/performance.mjs',path.join(root,'server/ah/performance.mjs'));
function edit(file,from,to){const p=path.join(root,file),s=fs.readFileSync(p,'utf8');if(!s.includes(from))throw Error(file+': reference seam changed');fs.writeFileSync(p,s.replace(from,to));}
function wrap(file,name,label){
 const p=path.join(root,file);let s=fs.readFileSync(p,'utf8');
 s="import {measurePhase} from './performance.mjs';\n"+s.replace('export function '+name+'(','function '+name+'Internal(');
 s+='\nexport function '+name+'(...args){return measurePhase(\''+label+'\',()=>'+name+'Internal(...args));}\n';fs.writeFileSync(p,s);
}
wrap('server/ah/source-engine.mjs','buildConfiguredAh','qualify-and-loading');
wrap('server/ah/metrics.mjs','buildCandidatesFromConfiguredBase','KPI-core');
wrap('server/ah/snapshot-builder.mjs','buildCandidateSnapshot','snapshot-base');
wrap('server/ah/snapshot-contract.mjs','buildLot11Snapshot','snapshot-pipeline');
wrap('server/ah/application.mjs','buildSnapshotFromWorkbook','native-calculation');
edit('server/ah/application.mjs','const book=XLSX.read(buffer,{type:\'buffer\',sheets:\'Données\',cellFormula:false});',"const book=measurePhase('excel-decode',()=>XLSX.read(buffer,{type:'buffer',sheets:'Données',cellFormula:false}));");
edit('server/ah/application.mjs','identify(buffer,agency,params),criteria=',"measurePhase('identify-profile',()=>identify(buffer,agency,params)),criteria=");
edit('server/ah/source-engine.mjs','XLSX.read(buffer, { type: "buffer", bookSheets: true })',"measurePhase('excel-directory',()=>XLSX.read(buffer, { type: 'buffer', bookSheets: true }))");
edit('server/ah/source-engine.mjs','XLSX.read(buffer, { type: "buffer", cellDates: false, cellFormula: false, sheets: name })',"measurePhase('excel-decode',()=>XLSX.read(buffer, { type: 'buffer', cellDates: false, cellFormula: false, sheets: name }))");
edit('server/ah/source-engine.mjs','parseConfiguredAh(buffer, config);',"measurePhase('parse-validate-AH',()=>parseConfiguredAh(buffer, config));");
