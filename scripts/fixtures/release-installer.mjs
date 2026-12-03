import {installRelease} from '../production-release.mjs';
const [custody,encoded,crash]=process.argv.slice(2);
console.log(JSON.stringify(installRelease(custody,Buffer.from(encoded,'base64'),{boundary:name=>{if(name===crash)process.exit(73);}})));
