// Test-only structural validator driven by the actual TypeScript Snapshot.
import ts from 'typescript';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const file=fileURLToPath(new URL('../../../src/types.ts',import.meta.url));
const program=ts.createProgram([file],{strict:true,target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext,skipLibCheck:true});
const checker=program.getTypeChecker(),source=program.getSourceFile(file);
const node=source.statements.find(n=>ts.isTypeAliasDeclaration(n)&&n.name.text==='Snapshot');
const snapshotType=checker.getTypeAtLocation(node);
export function snapshotContractErrors(value){
 function check(v,type,at){
  if(type.isUnion()){const alternatives=type.types.map(t=>check(v,t,at));return alternatives.some(a=>a.length===0)?[]:[`${at}: expected ${checker.typeToString(type)}`];}
  if(type.flags&ts.TypeFlags.Null)return v===null?[]:[`${at}: expected null`];
  if(type.flags&ts.TypeFlags.Undefined)return v===undefined?[]:[`${at}: expected undefined`];
  if(type.flags&ts.TypeFlags.StringLike)return typeof v==='string'&&(!type.isStringLiteral()||v===type.value)?[]:[`${at}: string/literal mismatch`];
  if(type.flags&ts.TypeFlags.NumberLike)return typeof v==='number'&&Number.isFinite(v)?[]:[`${at}: expected finite number`];
  if(type.flags&ts.TypeFlags.BooleanLike)return typeof v==='boolean'&&(!(type.flags&ts.TypeFlags.BooleanLiteral)||String(v)===type.intrinsicName)?[]:[`${at}: expected boolean`];
  if(checker.isArrayType(type)){if(!Array.isArray(v))return [`${at}: expected array`];const element=checker.getTypeArguments(type)[0];return v.flatMap((x,i)=>check(x,element,`${at}[${i}]`));}
  if(type.flags&ts.TypeFlags.Object){
   if(v===null||typeof v!=='object'||Array.isArray(v))return [`${at}: expected object`];
   const errors=[];
   for(const prop of checker.getPropertiesOfType(type)){
    const name=prop.getName();if(!Object.hasOwn(v,name)&&(prop.flags&ts.SymbolFlags.Optional))continue;
    const pt=checker.getTypeOfSymbolAtLocation(prop,prop.valueDeclaration??prop.declarations?.[0]??node);errors.push(...check(v[name],pt,at+'.'+name));
   }
   const indexed=type.getStringIndexType();if(indexed)for(const [k,x]of Object.entries(v))errors.push(...check(x,indexed,at+'.'+k));
   return errors;
  }
  return [`${at}: unsupported contract type ${checker.typeToString(type)}`];
 }
 return check(value,snapshotType,'Snapshot');
}
export function snapshotPropertyNames(){return checker.getPropertiesOfType(snapshotType).map(p=>p.name);}
export const contractSource=path.basename(file);
