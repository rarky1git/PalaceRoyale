import { useEffect, useState, type FormEvent } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../components/ui/dialog';
import { accountRequest, auth, disablePush, enablePush, legacySource, localSnapshot, message, pushIsOn, supportedPush, type Friend, type Invite } from './client';
import { usePalaceAccount } from './context';
import type { PlayerStats } from '../game-engine';

const btn = 'rounded-lg px-3 py-2 text-sm font-semibold border border-white/20 bg-white/10 hover:bg-white/20 disabled:opacity-50';
const primary = btn+' bg-green-700 hover:bg-green-600';
const input = 'block w-full rounded-lg border border-white/25 bg-black/30 py-2 px-3 text-white placeholder:text-green-100/60';
const panel = 'border border-green-300/20 bg-green-950/55 rounded-xl p-3 text-green-50 space-y-3';

function StatLine({stats}:{stats:PlayerStats}) {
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

function Migration() {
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

type Lobby = { code: string; playerId: string; username: string; playerCount: number; inviteNotice: string };
export function FriendsPanel({onHost,onJoin,onSignOut,inviteId}:{onHost:(lobby:Lobby)=>void;onJoin:(inviteId:string,username:string)=>void;onSignOut:()=>void;inviteId?:string}) {
  const {identity,profile,ready,problem,refresh,signOut,createProfile}=usePalaceAccount();
  const [friends,setFriends]=useState<Friend[]>([]);
  const [invites,setInvites]=useState<Invite[]>([]);
  const [selected,setSelected]=useState<string[]>([]);
  const [push,setPush]=useState(false);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const name=profile?.username;
  const id=identity?.id;
  async function reload() {
    if(!id||!name)return;
    const data=await accountRequest<{friends:Friend[];invites:Invite[]}>('social',undefined,id);
    setFriends(data.friends);setInvites(data.invites);
    setSelected(v=>v.filter(x=>data.friends.some(f=>f.username===x&&f.accepted&&f.notifications)));
    setPush(await pushIsOn(id).catch(()=>false));
  }
  useEffect(()=>{
    setFriends([]);setInvites([]);setSelected([]);setPush(false);setNotice('');setError('');
    if(!id||!name)return;
    // Guard a slow response so it can never be displayed for a different account.
    let stopped=false;
    async function update(){
      try {
        const data=await accountRequest<{friends:Friend[];invites:Invite[]}>('social',undefined,id);
        if(stopped)return;
        setFriends(data.friends);setInvites(data.invites);
        setSelected(v=>v.filter(x=>data.friends.some(f=>f.username===x&&f.accepted&&f.notifications)));
        const enabled=await pushIsOn(id!).catch(()=>false);
        if(!stopped)setPush(enabled);
      } catch { /* Keep the last successful update; Refresh shows errors. */ }
    }
    void update();
    const timer=window.setInterval(update,12000);
    window.addEventListener('focus',update);
    return()=>{stopped=true;clearInterval(timer);window.removeEventListener('focus',update);};
  },[id,name]);
  async function run(job:()=>Promise<void>){
    if(busy)return;
    setBusy(true);setError('');setNotice('');
    try {await job();} catch(e){setError(message(e));} finally{setBusy(false);}
  }
  async function friend(username:string,action:string){
    const data=await accountRequest<{friends:Friend[]}>('friends',{username,action},id);
    setFriends(data.friends);
    if(action==='request')setNotice(data.friends.some(f=>f.username===username.trim().toLowerCase())?'Friend request saved.':'Please wait a moment before sending another request.');
    if(action==='remove')setSelected(v=>v.filter(x=>x!==username));
  }
  if(!auth || !ready || !identity)return null;
  const ordered=inviteId?[...invites].sort((a,b)=>Number(b.id===inviteId)-Number(a.id===inviteId)):invites;
  return <section className={panel} aria-label="Profile and friends">
      <div className="flex items-center justify-between gap-2">
        <div><h2 className="font-bold">{name?'@'+name:'Finish setting up your account'}</h2><p className="text-xs text-green-100/70 break-all">{identity.email}</p></div>
        <button className={btn} disabled={busy} onClick={()=>void run(async()=>{await signOut();onSignOut();})}>Sign out</button>
      </div>
      {!profile?<button className={btn} disabled={busy} onClick={()=>void run(refresh)}>Reload account</button>:!name?
      <form className="space-y-2" onSubmit={e=>{e.preventDefault();const user=String(new FormData(e.currentTarget).get('username'));void run(()=>createProfile(user));}}>
        <label className="text-sm block">Username<input className={input} name="username" autoComplete="off" pattern="[A-Za-z][A-Za-z0-9_]{2,19}" maxLength={20} required/></label>
        <p className="text-xs text-green-200">Friends use this to find you. Your email stays private.</p>
        <button className={primary} disabled={busy}>Save username</button>
      </form>:<>
        <Migration key={id}/>
        <StatLine stats={profile.stats}/>
        <section aria-label="Friends and game invites" className="space-y-3">
          <h2 className="font-semibold">Friends &amp; game invites{ordered.length>0?' ('+ordered.length+')':''}</h2>
          <p className="text-xs text-green-100">Add a friend by their exact username. Once you both turn on notifications and they accept, select them to start a private game.</p>
          <div className="flex flex-wrap gap-2">
            <button className={btn} onClick={()=>void run(async()=>{
              if(!id)return;
              if(push) await disablePush(id);
              else {
                if(!supportedPush()) throw Error('On iPhone or iPad, add Palace Royale to your Home Screen and open it there to turn on notifications.');
                if(!profile.pushKey)throw Error('Notifications aren’t configured on this release.');
                await enablePush(id,profile.pushKey);
              }
              setPush(!push);
            })} disabled={busy}>{push?'Turn off notifications here':'Turn on notifications'}</button>
            <button className={btn} onClick={()=>void run(reload)} disabled={busy}>Refresh</button>
          </div>
          <form className="flex flex-wrap gap-2" onSubmit={e=>{
            e.preventDefault();const form=e.currentTarget;const target=String(new FormData(form).get('friend'));
            void run(async()=>{await friend(target,'request');form.reset();});
          }}>
            <label className="min-w-0 grow text-xs">Friend’s username<input name="friend" className={input} placeholder="Exact username" required maxLength={20}/></label>
            <button className={btn+' self-end'} disabled={busy}>Add friend</button>
          </form>
          {friends.length>0 && <ul className="space-y-2">
            {friends.map(f=><li key={f.username} className="flex items-center gap-2 border-t border-white/10 pt-2 flex-wrap text-sm">
              <div className="flex min-h-11 flex-1 items-center gap-2 min-w-0">
                {f.accepted && <input type="checkbox" checked={selected.includes(f.username)} disabled={!push||!f.notifications||busy||(!selected.includes(f.username)&&selected.length>=7)}
                  className="size-4 shrink-0 accent-yellow-400" id={'select-friend-'+f.username} aria-label={'Select '+f.username+' for a game'}
                  onChange={e=>setSelected(v=>e.target.checked?[...v,f.username]:v.filter(x=>x!==f.username))}/>}
                <label className="flex min-h-11 min-w-0 flex-1 flex-col justify-center break-all" htmlFor={f.accepted?'select-friend-'+f.username:undefined}>@{f.username}<small className="block text-green-100/70">
                  {f.accepted?(f.notifications?'Notifications on':'Notifications off'):f.outgoing?'Request sent':'Wants to be friends'}
                </small></label>
              </div>
              {!f.accepted&&!f.outgoing&&<button className={btn} disabled={busy} onClick={()=>void run(()=>friend(f.username,'accept'))}>Accept</button>}
              <button className={btn} disabled={busy} aria-label={(f.accepted?'Remove ':'Dismiss ')+f.username} onClick={()=>void run(()=>friend(f.username,'remove'))}>{f.accepted?'Remove':'Dismiss'}</button>
            </li>)}
          </ul>}
          <div className="space-y-1">
            {selected.length>0&&<p className="text-xs text-green-100" role="status">{selected.length} of 7 friends selected</p>}
            <button className={primary+' min-h-11'} disabled={busy||!push||!selected.length} onClick={()=>void run(async()=>{
              if(!await pushIsOn(id!)) {setPush(false);throw Error('Turn on notifications before sending a nudge.');}
              const result=await accountRequest<{code:string;playerId:string;sent:number;pushAccepted:number}>('nudges',{usernames:selected},id);
              const inviteNotice=result.pushAccepted===result.sent
                ? 'Nudges sent. Your friends can join from the invite.'
                : 'Invites are in your friends’ inboxes. Push was accepted for '+result.pushAccepted+' of '+result.sent+' players.';
              setSelected([]);
              onHost({code:result.code,playerId:result.playerId,playerCount:result.sent+1,username:name,inviteNotice});
            })}>{busy?'Please wait…':selected.length>1?'Nudge '+selected.length+' friends & open lobby':selected.length===1?'Nudge friend & open lobby':'Select friends to start a game'}</button>
          </div>
          {ordered.map(i=><div key={i.id} className={'rounded-lg bg-white/10 p-2 text-sm '+(i.id===inviteId?'ring-2 ring-yellow-300':'')}>
            <p>@{i.username} invited you to play.</p><button className={btn+' mt-1'} onClick={()=>onJoin(i.id,name)}>Join game</button>
          </div>)}
          {inviteId&&!ordered.some(i=>i.id===inviteId)&&<p className="text-xs">If the invite has expired or the game has started, it won’t appear here.</p>}
        </section>
      </>}
    {problem&&<p role="status" className="text-xs text-amber-100">{problem}</p>}
    {notice&&<p role="status" className="text-sm text-green-200">{notice}</p>}
    {error&&<p role="alert" className="text-sm text-red-200">{error}</p>}
  </section>;
}
