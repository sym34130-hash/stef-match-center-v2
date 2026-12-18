// Transactional import storage for the independent A:H application.
import fs from 'node:fs/promises';import path from 'node:path';import {randomUUID}from 'node:crypto';
async function exists(p){try{await fs.stat(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
async function atomic(p,data){const tmp=p+'.'+randomUUID()+'.tmp';try{await fs.writeFile(tmp,data);await fs.rename(tmp,p);}finally{await fs.rm(tmp,{force:true});}}
export async function recoverImport(dir){
 const file=path.join(dir,'.v2-import-pending.json');if(!await exists(file))return;
 const journal=JSON.parse(await fs.readFile(file,'utf8'));
 for(const name of ['latest.xlsx','latest.json']){
  const target=path.join(dir,name),backup=path.join(dir,'.v2-before-'+name);
  if(journal[name])await atomic(target,await fs.readFile(backup));else await fs.rm(target,{force:true});
 }
 await fs.rm(file,{force:true});
 for(const name of ['latest.xlsx','latest.json'])await fs.rm(path.join(dir,'.v2-before-'+name),{force:true});
}
export async function recoverImports(data){
 await fs.mkdir(data,{recursive:true});for(const item of await fs.readdir(data,{withFileTypes:true}))if(item.isDirectory())await recoverImport(path.join(data,item.name));
}
export async function commitImport(dir,originalName,buffer,snapshot){
 const serializeStart=performance.now(),serialized=JSON.stringify(snapshot,null,2),serializationMs=performance.now()-serializeStart,storageStart=performance.now();
 await fs.mkdir(path.join(dir,'uploads'),{recursive:true});await recoverImport(dir);
 const journal={};
 for(const name of ['latest.xlsx','latest.json']){const p=path.join(dir,name);journal[name]=await exists(p);if(journal[name])await atomic(path.join(dir,'.v2-before-'+name),await fs.readFile(p));}
 const pending=path.join(dir,'.v2-import-pending.json');await atomic(pending,JSON.stringify(journal));
 try{
  const safe=originalName.replace(/[^a-zA-Z0-9._-]/g,'_').slice(-100);
  await atomic(path.join(dir,'uploads',randomUUID()+'-'+safe),buffer);
  await atomic(path.join(dir,'latest.xlsx'),buffer);
  await atomic(path.join(dir,'latest.json'),serialized);
  await fs.rm(pending,{force:true});
  if(process.env.STEF_PERFORMANCE_PROFILE==='1')console.log('V2_STORAGE_PROFILE '+JSON.stringify({serializationMs,storageMs:performance.now()-storageStart,bytes:Buffer.byteLength(serialized)}));
  for(const name of ['latest.xlsx','latest.json'])await fs.rm(path.join(dir,'.v2-before-'+name),{force:true});
 }catch(error){await recoverImport(dir);throw error;}
}
