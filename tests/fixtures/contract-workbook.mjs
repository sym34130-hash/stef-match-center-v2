import fs from 'node:fs';import * as XLSX from 'xlsx';
export const meta={sourceName:'synthetic-AH.xlsx',importedAt:'2026-11-10T23:00:00.000Z',agencyName:'Test local'};
const config=JSON.parse(fs.readFileSync(new URL('../../config/operational-profiles.json',import.meta.url))).qfc058;
export const contract=()=>({version:1,revision:1,actor:'synthetic-test',evidence:'fixture',effectiveFrom:'2026-11-10',effectiveTo:'2026-11-11',
 config:{...structuredClone(config),dzPivotScope:'retained-import',operatorMinimumOperations:1,operatorMinimumDurationSeconds:1},targets:{loadingTargetSeconds:165,unloadingTargetSeconds:60,zonageMinutes:30},
 dzValidation:{status:'validated-local',scope:'retained-import',evidence:'synthetic scope fixture',window:config.analysisWindow},clientExclusions:{state:'confirmed-none',actor:'synthetic',evidence:'fixture'}});
export const refs=()=>({version:1,agencyCode:'058',revision:1,actor:'synthetic',evidence:'fixture',assignments:[],destinations:[],attributedCards:[]});
export const line=(time,type,position,travel='A',date='2026-11-10')=>['OP',(Date.parse(`${date}T${time}Z`)-Date.UTC(1899,11,30))/86400000,type,position,travel,'058','EX',''];
export const workbook=rows=>{const b=XLSX.utils.book_new();XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([['Opérateur',"Date/Heure de début d'opération","Type d'opération",'N° Position','Code Voyage','Agence Segment','Type Segment','Température saisie'],...rows]),'Données');return XLSX.write(b,{type:'buffer',bookType:'xlsx'});};
export const trip=(code,time='13',date='2026-11-10')=>Array.from({length:15},(_,i)=>line(`${time}:${String(i).padStart(2,'0')}:00`,'DECHG',`${code}-${i}`,code,date));
export const source=()=>workbook([...trip('A'),...Array.from({length:15},(_,i)=>line(`13:${String(15+i).padStart(2,'0')}:00`,'ZONAGE',`A-${i}`)),...Array.from({length:15},(_,i)=>line(`14:${String(i).padStart(2,'0')}:00`,'CHG',`L-${i}`,'L'))]);
export function approved(c){c.decisions=Object.fromEntries(['passNumerics','operatorQualification','dzScope','possession'].map(k=>[k,{status:'approved-local',configurationId:c.config.configurationId,revision:c.revision,agencyCode:c.config.agencyCode,actor:'synthetic-only',evidence:'fixture decision, not a real business approval'}]));return c;}
