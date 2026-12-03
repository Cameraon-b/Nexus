import {installReceipt} from '../production-build-receipt.mjs';
const [custody,value,boundary]=process.argv.slice(2);
const receipt=installReceipt(custody,JSON.parse(value),{boundary:name=>{if(name===boundary)process.exit(73);}});
process.stdout.write(JSON.stringify(receipt));
