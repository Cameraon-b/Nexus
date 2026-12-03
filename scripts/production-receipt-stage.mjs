// Explicit reviewed retirement; no env/config/global-root override.
import {pathToFileURL} from 'node:url';
import {resolve,isAbsolute} from 'node:path';
import {acquireGlobalImageLock} from './production-global-image-lock.mjs';
import {retireReceiptStage} from './production-build-receipt.mjs';
import {finishOperation,operationFailureLines} from './production-operation-outcome.mjs';
export async function retireStageCommand(args,{acquire=acquireGlobalImageLock,retire=retireReceiptStage}={}){
 const allowed=new Set(['--receipt-custody','--stage','--confirm-stage']),o={};
 for(let i=0;i<args.length;i++){const key=args[i],value=args[++i];if(!allowed.has(key)||Object.hasOwn(o,key)||!value||value.startsWith('-'))throw Error('Receipt stage retirement refused');o[key]=value;}
 if(Object.keys(o).length!==3)throw Error('Receipt stage retirement refused');
 for(const key of ['--receipt-custody','--stage'])if(!isAbsolute(o[key])||resolve(o[key])!==o[key])throw Error('Receipt stage retirement refused');
 const lock=await acquire();let primary;
 try{
  lock.check();
  try{retire(o['--receipt-custody'],o['--stage'],o['--confirm-stage']);}catch(error){error.code??='NEXUS_RECEIPT_RETIREMENT';throw error;}
  lock.check();
 }catch(error){primary=error;}
 await finishOperation(primary,lock);
}
export async function receiptStageMain(args,deps,output=console){
 try{await retireStageCommand(args,deps);output.log('Receipt stage retirement verified.');return 0;}
 catch(error){for(const line of operationFailureLines(error))output.error(line);output.error('Receipt stage retirement refused; evidence retained where possible.');return 1;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)process.exitCode=await receiptStageMain(process.argv.slice(2));
