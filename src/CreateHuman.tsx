import {FormEvent,KeyboardEvent,useEffect,useRef,useState} from 'react';
import {ApiError,WorkspaceApi} from './live-api';
type Fields={displayName:string;email:string;password:string};
const keys=['displayName','email','password'] as const;
const labels={displayName:'Display name',email:'Email',password:'Initial password'};
function validate(key:keyof Fields,value:string){
 if(key==='displayName'&&(!value.trim()||value.trim().length>100))return 'Display name must be between 1 and 100 characters.';
 if(key==='email'&&(value.trim().length>254||! /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())))return 'A valid email address is required.';
 if(key==='password'&&(value.length<12||value.length>128))return 'Password must be between 12 and 128 characters.';
 return '';
}
export default function CreateHuman({api,onClose,onSuccess,onExpired}:{api:WorkspaceApi;onClose:()=>void;onSuccess:()=>void;onExpired:()=>void}){
 const [fields,setFields]=useState<Fields>({displayName:'',email:'',password:''}),[errors,setErrors]=useState<Partial<Fields>>({}),[error,setError]=useState(''),[pending,setPending]=useState(false);
 const dialog=useRef<HTMLFormElement>(null),lock=useRef(false);
 useEffect(()=>{dialog.current?.querySelector('input')?.focus();},[]);
 useEffect(()=>{if(pending)dialog.current?.focus();},[pending]);
 function close(){if(!lock.current){setFields({displayName:'',email:'',password:''});onClose();}}
 function keyboard(e:KeyboardEvent){
  if(e.key==='Escape'){e.preventDefault();close();return;}if(e.key!=='Tab')return;
  const items=[...dialog.current!.querySelectorAll<HTMLElement>('input:not([disabled]),button:not([disabled])')],first=items[0],last=items.at(-1);
  if(!first||!last){e.preventDefault();dialog.current?.focus();return;}
  if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
 }
 async function submit(e:FormEvent){
  e.preventDefault();if(lock.current)return;const invalid:Partial<Fields>={};for(const key of keys){const message=validate(key,fields[key]);if(message)invalid[key]=message;}setErrors(invalid);
  const first=keys.find(key=>invalid[key]);if(first){document.getElementById(`human-${first}`)?.focus();return;}
  lock.current=true;setPending(true);setError('');
  try{await api.post('/admin/humans',fields);setFields({displayName:'',email:'',password:''});onSuccess();}
  catch(e){setFields(previous=>({...previous,password:''}));if(e instanceof ApiError&&e.status===401){onExpired();return;}
   const invalid:Partial<Fields>={};if(e instanceof ApiError){for(const key of keys){if(e.fields[key]?.length)invalid[key]=e.fields[key].join(' ');}if(!Object.keys(invalid).length){const key=e.status===409?'email':keys.find(key=>e.message.toLowerCase().includes(key==='displayName'?'display name':key));if(key)invalid[key]=e.message;}}
   setErrors(invalid);setError(Object.keys(invalid).length?'':e instanceof ApiError?e.message:'Cannot reach the local server. Please retry.');
  }finally{lock.current=false;setPending(false);}
 }
 return <div className="topic-dialog-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)close();}}><form className="topic-dialog" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="human-title" aria-busy={pending} noValidate onKeyDown={keyboard} onSubmit={e=>void submit(e)}>
 <h2 id="human-title">Create human account</h2><p>Share the initial credentials securely. The password cannot be recovered. There is no forced password change or password reset workflow.</p>
 {keys.map(key=><div className="live-field" key={key}><label htmlFor={`human-${key}`}>{labels[key]}</label><input id={`human-${key}`} type={key==='password'?'password':key==='email'?'email':'text'} autoComplete={key==='password'?'new-password':'off'} required disabled={pending} value={fields[key]} aria-invalid={errors[key]?true:undefined} aria-describedby={errors[key]?`human-${key}-error`:undefined} onChange={e=>{const value=e.target.value;setFields(previous=>({...previous,[key]:value}));setErrors(previous=>{if(!previous[key])return previous;const next={...previous},message=validate(key,value);if(message)next[key]=message;else delete next[key];return next;});}}/>{errors[key]&&<p className="live-error" role="alert" id={`human-${key}-error`}>{errors[key]}</p>}</div>)}
 {error&&<p role="alert" className="live-error">{error}</p>}<div className="topic-dialog-actions"><button type="button" className="button" disabled={pending} onClick={close}>Cancel</button><button className="button primary" disabled={pending}>{pending?'Creating…':'Create account'}</button></div></form></div>;
}
