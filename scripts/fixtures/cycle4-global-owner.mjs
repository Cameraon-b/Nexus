import {writeFileSync} from 'node:fs';
import {acquireGlobalImageLock} from '../production-global-image-lock.mjs';
const lock=await acquireGlobalImageLock(JSON.parse(process.argv[2]));
lock.check();writeFileSync(process.argv[3],JSON.stringify({nativeNamespace:lock.nativeNamespace}));
setInterval(()=>lock.check(),1000);
