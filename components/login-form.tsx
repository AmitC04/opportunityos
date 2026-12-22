'use client';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowRight, LockKeyhole, Radar } from 'lucide-react';
export default function LoginForm(){
 const [password,setPassword]=useState('');const [error,setError]=useState('');const [busy,setBusy]=useState(false);
 async function submit(e:FormEvent){e.preventDefault();setBusy(true);setError('');try{const r=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password})});const data=await r.json();if(!r.ok)throw new Error(data.error||'Unable to sign in');window.location.href='/';}catch(err){setError(err instanceof Error?err.message:'Sign in failed');}finally{setBusy(false);}}
 return <main className="login-shell"><div className="login-card"><div className="brand-mark"><Radar size={26}/></div><div className="eyebrow">PERSONAL COMMAND CENTRE</div><h1>Opportunity<span>OS</span></h1><p className="muted">Your next opportunity, never missed.</p><form onSubmit={submit} className="login-form"><label htmlFor="password">Private access password</label><div className="password-field"><LockKeyhole size={17}/><input id="password" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Enter your password" required/></div>{error&&<div className="form-error">{error}</div>}<button className="primary-btn" disabled={busy}>{busy?'Signing in…':'Open my dashboard'}<ArrowRight size={17}/></button></form><div className="login-foot">Private workspace · Only your configured account</div></div></main>;
}
