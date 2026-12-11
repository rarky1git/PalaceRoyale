import { useState, type FormEvent } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../components/ui/dialog';
import { auth, legacySource, localSnapshot, message } from './client';
import { usePalaceAccount } from './context';
import type { PlayerStats } from '../game-engine';

export const btn = 'rounded-lg px-3 py-2 text-sm font-semibold border border-white/20 bg-white/10 hover:bg-white/20 disabled:opacity-50';
export const primary = btn+' bg-green-700 hover:bg-green-600';
export const input = 'block w-full rounded-lg border border-white/25 bg-black/30 py-2 px-3 text-white placeholder:text-green-100/60';
const panel = 'border border-green-300/20 bg-green-950/55 rounded-xl p-3 text-green-50 space-y-3';

export function StatLine({stats}:{stats:PlayerStats}) {
  return <dl className="grid grid-cols-5 gap-1 text-center text-xs" aria-label="Player stats">
    {([['Games',stats.gamesPlayed],['Gold',stats.gold],['Silver',stats.silver],['Bronze',stats.bronze],['Last',stats.losses]] as const).map(([k,v])=><div key={k}><dt>{k}</dt><dd className="font-bold text-base">{v}</dd></div>)}
  </dl>;
}
export function HomeSignIn() {
  const {refresh}=usePalaceAccount();
  const [open,setOpen]=useState(false);
  const [mode,setMode]=useState<'sign-in'|'sign-up'|'verify'>('sign-in');
  const [email,setEmail]=useState('');
  const [info,setInfo]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const switchTo=(next:typeof mode)=>{setMode(next);setError('');setInfo('');};
  async function run(job:()=>Promise<void>){
    if(!auth || busy) return; setBusy(true);setError('');setInfo('');
    try { await job(); } catch(e){setError(message(e));} finally {setBusy(false);}
  }
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values=new FormData(e.currentTarget);
    const address=email.trim().toLowerCase();
    if(!auth) return;
    const client=auth;
    // Read the session straight from the server, never from the client's short-lived cache.
    const fresh=()=>client.getSession({fetchOptions:{headers:{'X-Force-Fetch':'1'}}});
    const lostSession='You signed in, but this browser didn’t keep the session. Allow cookies for Palace Royale, then sign in again.';
    await run(async()=>{
      if(mode==='verify') {
        const result=await client.emailOtp.verifyEmail({email:address,otp:String(values.get('otp')).trim()});
        if(result.error) throw Error(result.error.message || 'The code did not work.');
        const {data}=await fresh();
        if(data?.session?.token && data.user?.emailVerified) { await refresh();setOpen(false);return; }
        switchTo('sign-in'); setInfo('Email verified. Sign in to finish setting up your account.');
        return;
      }
      const password=String(values.get('password'));
      if(mode==='sign-up') {
        const result=await client.signUp.email({email:address,password,name:String(values.get('name')).trim(),callbackURL:new URL('/',location.origin).href});
        if(result.error) throw Error(result.error.message || 'Could not create the account.');
        const {data}=await fresh();
        if(data?.user?.emailVerified && data?.session?.token) {
          await refresh();setOpen(false);return;
        }
        switchTo('verify');setInfo('Verify your email first. Use the link or code Neon sent, or request a new code below.');
        return;
      }
      // Neon reports an unverified email either as a returned error or a thrown one,
      // and renames Better Auth's EMAIL_NOT_VERIFIED to email_not_confirmed.
      const unverified=(e:unknown)=>{
        const {code,message:text}=(e??{}) as {code?:unknown;message?:unknown};
        return code==='EMAIL_NOT_VERIFIED'||code==='email_not_confirmed'
          ||/not verified|not confirmed|verification required/i.test(typeof text==='string'?text:'');
      };
      const toVerify=()=>{switchTo('verify');setInfo('Verify your email before signing in. Tap Send a code if you need a new one.');};
      let result:Awaited<ReturnType<typeof client.signIn.email>>;
      try { result=await client.signIn.email({email:address,password}); }
      catch(e) { if(unverified(e)) {toVerify();return;} throw e; }
      if(result.error && unverified(result.error)) { toVerify();return; }
      if(result.error) throw Error(result.error.message || 'Sign-in failed.');
      // The password was accepted. A missing session now means the browser dropped the
      // cookie, not that the email is unverified, so say that instead of asking for a code.
      const {data}=await fresh();
      if(!data?.session?.token || !data.user) throw Error(lostSession);
      if(!data.user.emailVerified) { switchTo('verify');setInfo('Verify your email before signing in.');return; }
      await refresh();setOpen(false);
    });
  }
  return <>
    <button className={btn+' min-h-11 shrink-0'} onClick={()=>{switchTo('sign-in');setOpen(true);}}>Sign in</button>
    <Dialog open={open} onOpenChange={v=>{if(!busy)setOpen(v);}}>
      <DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-sm bg-green-950 text-white border-green-300/25">
        <DialogTitle>{mode==='sign-up'?'Create your Palace Royale account':mode==='verify'?'Verify your email':'Sign in to Palace Royale'}</DialogTitle>
        <DialogDescription className="text-green-100">Accounts are optional. You can keep playing as a guest.</DialogDescription>
        <form className="space-y-3" onSubmit={submit}>
          {mode==='sign-up' && <label className="block text-sm">Name<input name="name" autoComplete="name" required maxLength={48} className={input}/></label>}
          <label className="block text-sm">Email<input name="email" type="email" autoComplete="email" required value={email} onChange={e=>setEmail(e.target.value)} className={input}/></label>
          {mode==='verify'
            ? <label key="otp" className="block text-sm">Verification code<input name="otp" inputMode="numeric" autoComplete="one-time-code" required maxLength={12} className={input}/></label>
            : <label key="password" className="block text-sm">Password<input name="password" type="password" autoComplete={mode==='sign-up'?'new-password':'current-password'} minLength={mode==='sign-up'?8:undefined} maxLength={128} required className={input}/></label>}
          {info&&<p role="status" className="text-sm text-green-200">{info}</p>}
          {error&&<p role="alert" className="text-sm text-red-200">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button className={primary} disabled={busy}>{busy?'Please wait…':mode==='sign-up'?'Create account':mode==='verify'?'Verify email':'Sign in'}</button>
            {mode==='verify' && <button type="button" className={btn} disabled={busy||!email.trim()} onClick={()=>void run(async()=>{
              const result=await auth?.emailOtp.sendVerificationOtp({email:email.trim().toLowerCase(),type:'email-verification'});
              if(result?.error) throw Error(result.error.message || 'Could not send a code.');
              setInfo('Check your inbox for a verification code.');
            })}>Send a code</button>}
            <button type="button" className={btn} disabled={busy} onClick={()=>switchTo(mode==='sign-in'?'sign-up':'sign-in')}>{mode==='sign-in'?'Create an account':'Back to sign in'}</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  </>;
}

export function Migration() {
  const {identity,profile,importStats}=usePalaceAccount();
  const [stats,setStats]=useState(localSnapshot);
  const skipKey = 'palace-skip-import:' + identity?.id;
  const [step,setStep]=useState<'review'|'saving'|'done'|'later'>(() => {
    try { return sessionStorage.getItem(skipKey) ? 'later' : 'review'; } catch { return 'review'; }
  });
  const defer = () => {
    try { sessionStorage.setItem(skipKey,'1'); } catch { /* the choice still applies on this visit */ }
    setStep('later');
  };
  const [error,setError]=useState('');
  const [result,setResult]=useState<PlayerStats|null>(null);
  if(!identity||!profile?.username||!stats||(profile.imported&&(step==='review'||step==='later'))) return null;
  if(step==='later') return <button className={btn} onClick={()=>{setStats(localSnapshot());setStep('review');}}>Transfer browser stats</button>;
  async function transfer() {
    if(!stats || step!=='review') return;
    setStep('saving');setError('');
    try {
      const source=await legacySource();
      const next=await importStats(source,stats);
      setResult(next.stats);setStep('done');
    } catch(e){setError(message(e));setStep('review');}
  }
  return <Dialog open onOpenChange={value=>{if(!value&&step!=='saving')defer();}}>
    <DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-sm bg-green-950 text-white border-green-300/25"
      onEscapeKeyDown={e=>{if(step==='saving')e.preventDefault();}} onInteractOutside={e=>e.preventDefault()}>
      <DialogTitle>{step==='done'?'Stats added to your account':'Transfer this browser’s stats?'}</DialogTitle>
      <DialogDescription className="text-green-100">
        {step==='done'?<>These are the totals saved to <strong>@{profile.username}</strong>. The browser copy is unchanged.</>
          :<>Add the stats below to <strong>@{profile.username}</strong>. Nothing is deleted from this browser.</>}
      </DialogDescription>
      <StatLine stats={result??stats}/>
      <ol className="text-xs space-y-1" aria-label="Transfer progress">
        <li>✓ Stats found in this browser</li>
        <li>{step==='done'?'✓':step==='saving'?'→':'○'} Save to @{profile.username}</li>
        <li>{step==='done'?'✓':'○'} Confirm account totals</li>
      </ol>
      {step==='saving'&&<p role="status">Saving stats to your account…</p>}
      {error&&<p className="text-sm text-red-200" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {step==='done'?<button className={primary} onClick={defer}>Done</button>:<>
          <button className={primary} disabled={step==='saving'} onClick={()=>void transfer()}>{step==='saving'?'Transferring…':'Confirm transfer'}</button>
          <button className={btn} disabled={step==='saving'} onClick={defer}>Not now</button>
          {error&&<button className={btn} onClick={()=>setStats(localSnapshot())}>Refresh browser stats</button>}
        </>}
      </div>
    </DialogContent>
  </Dialog>;
}
