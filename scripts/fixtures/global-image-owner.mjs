import {writeFileSync} from 'node:fs';
import {acquireImageOperationLocks,operationLockRoot} from '../production-operations.mjs';
import {processIdentity} from '../production-process-identity.mjs';
const [options,ready]=process.argv.slice(2);
const o=JSON.parse(options);
const lock=await acquireImageOperationLocks(o.project,o.config,operationLockRoot(o.config,o.candidate,{custodyRoot:o.custody}),undefined,o.globalOptions);
writeFileSync(ready,JSON.stringify({owner:processIdentity(),helpers:lock.helperPids.map(pid=>processIdentity(pid))}),{flag:'wx',mode:0o600});
setInterval(()=>lock.check(),100);
