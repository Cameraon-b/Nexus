// Deterministic ustar only. The caller supplies already verified in-memory bytes.
import {validReleaseFilePath,releaseLimits} from './production-release.mjs';
export const requiredReleaseInputs=Object.freeze([
 'deployment/api.Dockerfile','deployment/frontend.Dockerfile','deployment/frontend.conf.template',
 'backend/Nexus.Api/Nexus.Api.csproj','backend/Nexus.Api/Program.cs',
 'backend/Nexus.Application/Nexus.Application.csproj','backend/Nexus.Domain/Nexus.Domain.csproj',
 'backend/Nexus.Infrastructure/Nexus.Infrastructure.csproj',
 'backend/Nexus.Infrastructure/Migrations/20261202023326_HumanConversationReadCursors.cs',
 'package.json','package-lock.json','index.html','tsconfig.json','vite.config.ts','src/main.tsx',
]);
const refuse=()=>{throw Error('Release build context refused; required public inputs or tar representation invalid.');};
function header(path,mode,size,directory){
 const h=Buffer.alloc(512);let name=path,prefix='';
 if(Buffer.byteLength(name)>100){
  let split=path.lastIndexOf('/',path.length-2);
  for(;split>0;split=path.lastIndexOf('/',split-1))if(Buffer.byteLength(path.slice(0,split))<=155&&Buffer.byteLength(path.slice(split+1))<=100)break;
  if(split<=0)refuse();prefix=path.slice(0,split);name=path.slice(split+1);
 }
 const text=(s,offset,width)=>{if(Buffer.byteLength(s)>width)refuse();h.write(s,offset,width,'ascii');};
 const oct=(n,offset,width)=>{const s=n.toString(8);if(s.length>width-1)refuse();text(s.padStart(width-1,'0')+'\0',offset,width);};
 text(name,0,100);oct(mode,100,8);oct(0,108,8);oct(0,116,8);oct(size,124,12);oct(0,136,12);
 h.fill(32,148,156);text(directory?'5':'0',156,1);text('ustar\0',257,6);text('00',263,2);text(prefix,345,155);
 const checksum=h.reduce((a,b)=>a+b,0);text(checksum.toString(8).padStart(6,'0')+'\0 ',148,8);return h;
}
export function releaseTar(release){
 if(!Array.isArray(release.files)||release.files.length>releaseLimits.count)refuse();
 const entries=new Map();let total=0;
 for(const file of release.files){
  validReleaseFilePath(file.path);if(!['100644','100755'].includes(file.mode)||!Buffer.isBuffer(file.bytes)||file.bytes.length>releaseLimits.file||entries.has(file.path))refuse();
  total+=file.bytes.length;if(total>releaseLimits.total)refuse();entries.set(file.path,file);
 }
 for(const path of requiredReleaseInputs)if(!entries.has(path))refuse();
 const directories=new Set();
 for(const path of entries.keys()){const parts=path.split('/');for(let i=1;i<parts.length;i++){const p=parts.slice(0,i).join('/');if(entries.has(p))refuse();directories.add(p+'/');if(directories.size>releaseLimits.directories)refuse();}}
 const paths=[...entries.keys(),...directories].sort((a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b))),chunks=[];
 for(const path of paths){
  const f=entries.get(path);chunks.push(header(path,f?(f.mode==='100755'?0o755:0o644):0o755,f?f.bytes.length:0,!f));
  if(f){chunks.push(f.bytes);const padding=(512-f.bytes.length%512)%512;if(padding)chunks.push(Buffer.alloc(padding));}
 }
 chunks.push(Buffer.alloc(1024));return Buffer.concat(chunks);
}
