import test from 'node:test';
import assert from 'node:assert/strict';
import {releaseTar,requiredReleaseInputs} from './production-release-tar.mjs';
function files(){return requiredReleaseInputs.map(path=>({path,mode:path==='src/main.tsx'?'100755':'100644',bytes:Buffer.from(path+'\n')}));}
// Independent tar reader: checksum, type, names, metadata, body and zero trailer.
function parse(tar){
 const entries=[];let offset=0;
 while(tar[offset]){
  const h=tar.subarray(offset,offset+512),str=(start,n)=>h.subarray(start,start+n).toString().split('\0')[0],oct=(start,n)=>parseInt(str(start,n).trim(),8);
  let sum=0;for(let i=0;i<512;i++)sum+=i>=148&&i<156?32:h[i];assert.equal(oct(148,8),sum);assert.equal(str(257,6),'ustar');assert.equal(oct(108,8),0);assert.equal(oct(116,8),0);assert.equal(oct(136,12),0);assert.equal(str(265,32),'');assert.equal(str(297,32),'');
  const size=oct(124,12),prefix=str(345,155),name=(prefix?prefix+'/':'')+str(0,100),type=str(156,1);
  assert.ok(['0','5'].includes(type));entries.push({name,type,mode:oct(100,8),bytes:tar.subarray(offset+512,offset+512+size)});offset+=512+Math.ceil(size/512)*512;
 }
 assert.equal(tar.length-offset,1024);assert.ok(tar.subarray(offset).every(x=>x===0));return entries;
}
test('deterministic tar exact public bytes, modes and directories; no extra entries',()=>{
 const f=files(),a=releaseTar({files:f}),b=releaseTar({files:[...f].reverse()});assert.deepEqual(a,b);
 const entries=parse(a),regular=entries.filter(e=>e.type==='0');assert.equal(regular.length,f.length);
 for(const x of f){const e=regular.find(e=>e.name===x.path);assert.deepEqual(e.bytes,x.bytes);assert.equal(e.mode,x.mode==='100755'?0o755:0o644);}
 const directories=new Set(f.flatMap(f=>f.path.split('/').slice(0,-1).map((_,i)=>f.path.split('/').slice(0,i+1).join('/')+'/')));
 assert.deepEqual(entries.filter(e=>e.type==='5').map(e=>e.name).sort(),[...directories].sort());
});
test('ustar split prefix represents long safe names without truncation',()=>{
 const path='p'.repeat(60)+'/'+'q'.repeat(60)+'/file.txt',bytes=Buffer.from('exact long pathname');const entries=parse(releaseTar({files:[...files(),{path,mode:'100644',bytes}]}));assert.deepEqual(entries.find(e=>e.name===path)?.bytes,bytes);
});
test('tar caps decoded total and required directory entries before allocation',()=>{
 const shared=Buffer.alloc(16*1024*1024),f=files();
 assert.throws(()=>releaseTar({files:[...f,...Array.from({length:9},(_,i)=>({path:'large'+i,mode:'100644',bytes:shared}))]}));
 assert.throws(()=>releaseTar({files:[...f,...Array.from({length:6001},(_,i)=>({path:`d${i}/n${i}/x`,mode:'100644',bytes:Buffer.alloc(0)}))]}));
});
test('tar refuses missing build inputs, long unrepresentable paths, duplicates and private paths',()=>{
 const f=files();assert.throws(()=>releaseTar({files:f.slice(1)}));
 for(const path of ['x'.repeat(101),'../escape','.local/private','/absolute','foo\\bar'])assert.throws(()=>releaseTar({files:[...f,{path,mode:'100644',bytes:Buffer.from('no')}]}));
 assert.throws(()=>releaseTar({files:[...f,f[0]]}));
});
