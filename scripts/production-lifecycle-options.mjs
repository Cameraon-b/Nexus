import {isAbsolute,resolve} from 'node:path';
// Lifecycle options are a closed command-specific schema, not an argv search.
export function parseLifecycleOptions(command,args){
 const commands=['validate','build','migrate','start','status','stop','destroy','recover-operation-lock'];
 const refuse=()=>{throw Error('Invalid lifecycle options');};
 if(!commands.includes(command))refuse();
 const allowed=new Map([['--project','project'],['--config-file','env']]);
 if(command==='destroy')allowed.set('--confirm-destroy','confirmation');
 if(command==='recover-operation-lock')allowed.set('--confirm-recover-lock','confirmation');
 if(command==='build'){allowed.set('--release','releasePath');allowed.set('--receipt-custody','receiptCustody');}
 if(['migrate','start'].includes(command))allowed.set('--receipt','receiptPath');
 const result={};
 for(let i=0;i<args.length;i++){
  const key=allowed.get(args[i]);if(!key||Object.hasOwn(result,key))refuse();
  const value=args[++i];if(!value||value.startsWith('-'))refuse();result[key]=value;
 }
 const projectPattern=command==='recover-operation-lock'?/^(?:nexus_(?:prod|s8|s10_restore)_[a-z0-9_]+|nexus-application-images-v1)$/:/^nexus_(prod|s8)_[a-z0-9_]+$/;
 if(!projectPattern.test(result.project??'')||!result.env)refuse();
 if(command==='build'&&(!result.releasePath||!isAbsolute(result.releasePath)||resolve(result.releasePath)!==result.releasePath))refuse();
 for(const key of command==='build'?['receiptCustody']:['migrate','start'].includes(command)?['receiptPath']:[])if(!result[key]||!isAbsolute(result[key])||resolve(result[key])!==result[key])refuse();
 if(['destroy','recover-operation-lock'].includes(command)&&result.confirmation!==result.project)refuse();
 return result;
}
