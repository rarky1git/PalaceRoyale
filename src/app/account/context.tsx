import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { accountRequest, auth, disablePush, type Identity, type Profile } from './client';
import type { PlayerStats } from '../game-engine';

type Account = {
  identity: Identity | null; profile: Profile | null; ready: boolean; problem: string;
  refresh: () => Promise<void>; signOut: () => Promise<void>;
  createProfile: (username: string) => Promise<void>;
  importStats: (source: string, stats: PlayerStats) => Promise<Profile>;
  recordRound: (source: string, stats: PlayerStats) => void;
};
const Context = createContext<Account | null>(null);
const prefix = 'palace-account-round:';
type Round = { account: string; source: string; stats: PlayerStats };

export function PalaceAccountProvider({ children }: { children: ReactNode }) {
  const [identity,setIdentity] = useState<Identity|null>(null);
  const [profile,setProfile] = useState<Profile|null>(null);
  const [ready,setReady] = useState(!auth);
  const [problem,setProblem] = useState('');
  const active = useRef('');
  const refreshVersion = useRef(0);
  const busy = useRef(false);
  const pending = useRef(new Map<string,Round>());

  const refresh = useCallback(async () => {
    if (!auth) return;
    const version = ++refreshVersion.current;
    try {
      const {data,error}=await auth.getSession();
      if (version!==refreshVersion.current) return;
      if (error) throw Error(error.message || 'Could not check your account.');
      const user=data?.user;
      const id=data?.session?.token && user?.emailVerified ? user.id : '';
      if (active.current!==id) setProfile(null);
      active.current=id;
      setIdentity(id && user ? {id,email:user.email} : null);
      if (id) {
        const next=await accountRequest<Profile>('profile',undefined,id);
        if (active.current===id && version===refreshVersion.current) setProfile(next);
      }
      if (version===refreshVersion.current) setProblem('');
    } catch (e) {
      if (version===refreshVersion.current) setProblem(e instanceof Error?e.message:'Could not load your account.');
    } finally { if(version===refreshVersion.current) setReady(true); }
  },[]);

  const flush = useCallback(async (id: string) => {
    if (!id || busy.current || active.current!==id) return;
    busy.current=true;
    try {
      try {
        for(let i=0;i<localStorage.length;i++) {
          const key=localStorage.key(i);
          if(!key?.startsWith(prefix+id+':')) continue;
          const item=JSON.parse(localStorage.getItem(key)??'null') as Round|null;
          if(item?.account===id && !pending.current.has(key)) pending.current.set(key,item);
        }
      } catch { /* memory queue still works */ }
      for(const [key,item] of [...pending.current]) {
        if (item.account!==id || active.current!==id) continue;
        const next=await accountRequest<Pick<Profile,'stats'|'imported'>>('stats/round',{source:item.source,stats:item.stats},id);
        pending.current.delete(key);
        try { localStorage.removeItem(key); } catch { /* server de-duplicates retries */ }
        if(active.current===id) setProfile(p=>p?{...p,...next}:p);
      }
    } catch { /* Keep a failed result for the next connection. */ }
    finally { busy.current=false; }
  },[]);

  useEffect(() => { void refresh(); },[refresh]);
  const loaded = Boolean(profile?.username);
  useEffect(() => {
    if(!identity || !loaded) return;
    const retry=()=>void flush(identity.id);
    retry(); window.addEventListener('online',retry);
    const timer=window.setInterval(retry,15000);
    return()=>{clearInterval(timer); window.removeEventListener('online',retry);};
  },[identity?.id,loaded,flush]);

  // Lets friends see a green dot while this tab is open; the server ignores beats less than 20 seconds apart.
  useEffect(() => {
    if(!identity || !loaded) return;
    const id=identity.id;
    const beat=()=>{ if(document.visibilityState==='visible' && navigator.onLine!==false) void accountRequest('presence',{},id).catch(()=>{}); };
    beat();
    const timer=window.setInterval(beat,60000);
    document.addEventListener('visibilitychange',beat);
    return()=>{clearInterval(timer); document.removeEventListener('visibilitychange',beat);};
  },[identity?.id,loaded]);

  const recordRound=useCallback((source:string,stats:PlayerStats)=>{
    const account=active.current;
    if(!loaded || !account) return;
    const key=prefix+account+':'+source;
    const row={account,source,stats};
    pending.current.set(key,row);
    try { localStorage.setItem(key,JSON.stringify(row)); } catch { /* memory queue */ }
    void flush(account);
  },[loaded,flush]);

  const value=useMemo<Account>(()=>({
    identity,profile,ready,problem,refresh,recordRound,
    async signOut() {
      if (identity) {
        await flush(identity.id);
        try { await disablePush(identity.id); } catch {
          const reg=await navigator.serviceWorker?.getRegistration('/').catch(()=>undefined);
          const sub=await reg?.pushManager.getSubscription().catch(()=>null);
          await sub?.unsubscribe().catch(()=>false);
        }
      }
      const result=await auth?.signOut();
      if(result?.error) throw Error(result.error.message || 'Could not sign out.');
      active.current=''; ++refreshVersion.current;
      setIdentity(null); setProfile(null); setProblem('');
    },
    async createProfile(username) {
      if(!identity) return;
      const next=await accountRequest<Profile>('profile',{username},identity.id);
      if(active.current===identity.id) setProfile(next);
    },
    async importStats(source,stats) {
      if(!identity || !profile?.username) throw Error('Finish creating your account first.');
      const updated=await accountRequest<Pick<Profile,'stats'|'imported'>>('stats/import',{source,stats},identity.id);
      const next={...profile,...updated};
      if(active.current===identity.id) setProfile(next);
      return next;
    },
  }),[identity,profile,ready,problem,refresh,recordRound,flush]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function usePalaceAccount() {
  const ctx=useContext(Context);
  if(!ctx) throw Error('PalaceAccountProvider missing.');
  return ctx;
}
