import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useNavigate } from 'react-router';
import { accountRequest, auth, disablePush, enablePush, message, pushIsOn, squareImage, supportedPush, type Crew, type Friend, type Invite, type RecentTable } from './client';
import { SeatFace, safeImage } from '../lib/avatar';
import { usePalaceAccount } from './context';
import { Migration, StatLine, btn, input, primary } from './HomeAccount';
import { API, API_HEADERS } from '../lib/api';
import { initGame, MAX_DECKS, MAX_PLAYERS_PER_DECK } from '../game-engine';

const LOOKS = ['🦆', '🐻', '🦁', '🐸', '🦊', '🐺', '🦝', '🐼', '🦋', '🐠', '🦄', '🐯'];
const TABLE_SEATS = 8;
/** Seat centres around the oval, starting with you at the bottom. */
const SEAT_SPOTS: [number, number][] = [[50, 88], [19, 79], [6, 50], [19, 21], [50, 12], [81, 21], [94, 50], [81, 79]];
const felt: CSSProperties = {
  background: 'radial-gradient(ellipse at 50% 40%, #3f7458 0%, #173c2c 72%)',
  border: '14px solid #4a2a17',
  boxShadow: 'inset 0 0 0 2px #d9b46a, inset 0 0 40px rgba(0,0,0,0.5), 0 22px 34px -10px rgba(0,0,0,0.6)',
};
const card = 'rounded-2xl border border-white/10 bg-white/[0.07] p-4';
const label = 'text-[11px] font-bold tracking-[0.12em] text-green-300';
const nudgeBtn = 'inline-flex min-h-11 items-center justify-center rounded-full px-4 text-sm font-bold whitespace-nowrap disabled:opacity-60';

type Seat = { id: string; name: string; emoji?: string; user?: string; image?: string };
type OpenTable = { code: string; invite: string; invited: string[] };
type Social = { friends: Friend[]; invites: Invite[]; tables?: RecentTable[]; crews?: Crew[] };
type CrewDraft = { id?: string; name: string; members: string[] };
type Filter = 'all' | 'online' | 'ready';
const CREW_MAX = TABLE_SEATS - 1;
type NudgeResult = { code: string; invite: string; sent: number; pushAccepted: number };

const tableKey = (id: string) => 'palace-open-table:' + id;
function face(look: string | null | undefined, name: string) {
  return !look || look === 'initial' ? (Array.from(name)[0] ?? '?').toUpperCase() : look;
}
function readTable(id: string): OpenTable | null {
  try {
    const t = JSON.parse(sessionStorage.getItem(tableKey(id)) ?? 'null');
    return t && typeof t.code === 'string' && typeof t.invite === 'string' && Array.isArray(t.invited) ? t : null;
  } catch { return null; }
}
function saveTable(id: string, table: OpenTable | null) {
  try {
    if (table) sessionStorage.setItem(tableKey(id), JSON.stringify(table));
    else sessionStorage.removeItem(tableKey(id));
  } catch { /* the table still works on this page */ }
}
/** A round face: picture, emoji or initial, with a green dot when the friend is online. */
function Avatar({ look, name, image, online, className }: { look?: string | null; name: string; image?: string | null; online?: boolean; className: string }) {
  return <span className={'relative grid shrink-0 place-items-center rounded-full font-extrabold text-[#f6e0a6] ' + className} aria-hidden="true">
    <span className="grid h-full w-full place-items-center overflow-hidden rounded-full">
      <SeatFace image={look === 'image' ? image : null} emoji={face(look === 'image' ? 'initial' : look, name)} />
    </span>
    {online && <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full bg-green-400 ring-2 ring-[#173c2c]" />}
  </span>;
}
const shortDate = (at: string) => {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

/** The signed-in profile page: who you are on the left, starting a game with friends on the right. */
export function ProfileScreen({ inviteId, onJoin, onSignOut }: {
  inviteId?: string;
  onJoin: (inviteId: string, username: string) => void;
  onSignOut: () => void;
}) {
  const navigate = useNavigate();
  const { identity, profile, ready, problem, refresh, signOut, createProfile } = usePalaceAccount();
  const id = identity?.id;
  const name = profile?.username ?? undefined;
  const [friends, setFriends] = useState<Friend[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [tables, setTables] = useState<RecentTable[]>([]);
  const [push, setPush] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [crews, setCrews] = useState<Crew[]>([]);
  const [draft, setDraft] = useState<CrewDraft | null>(null);
  const crewName = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [table, setTableState] = useState<OpenTable | null>(() => (id ? readTable(id) : null));
  const [seats, setSeats] = useState<Seat[]>([]);
  const [decks, setDecks] = useState(1);
  const [nickname, setNickname] = useState(profile?.nickname ?? '');
  const [look, setLook] = useState(profile?.look ?? 'initial');
  const tableHeading = useRef<HTMLHeadingElement>(null);

  const setTable = useCallback((next: OpenTable | null) => {
    setTableState(next);
    if (id) saveTable(id, next);
    if (!next) { setSeats([]); setDecks(1); }
  }, [id]);

  useEffect(() => { setNickname(profile?.nickname ?? ''); setLook(profile?.look ?? 'initial'); }, [profile?.nickname, profile?.look]);

  const apply = useCallback((data: Social) => {
    setFriends(data.friends); setInvites(data.invites); setTables(data.tables ?? []); setCrews(data.crews ?? []);
  }, []);
  useEffect(() => {
    setFriends([]); setInvites([]); setTables([]); setCrews([]); setDraft(null); setPush(false); setNotice(''); setError('');
    if (!id || !name) return;
    // Guard a slow response so it can never be displayed for a different account.
    let stopped = false;
    async function update() {
      try {
        const data = await accountRequest<Social>('social', undefined, id);
        if (stopped) return;
        apply(data);
        const enabled = await pushIsOn(id!).catch(() => false);
        if (!stopped) setPush(enabled);
      } catch { /* Keep the last good update; Refresh shows errors. */ }
    }
    void update();
    const timer = window.setInterval(update, 12000);
    window.addEventListener('focus', update);
    return () => { stopped = true; clearInterval(timer); window.removeEventListener('focus', update); };
  }, [id, name, apply]);

  // While a table is open, watch who has sat down.
  useEffect(() => {
    if (!table) return;
    let stopped = false;
    async function poll() {
      try {
        const res = await fetch(`${API}/games/${table!.code}`, { headers: API_HEADERS, cache: 'no-store' });
        if (stopped) return;
        if (res.status === 404) { setTable(null); setNotice('That table has closed.'); return; }
        const data = await res.json();
        if (!res.ok || stopped) return;
        if (data.state) {
          setTable(null);
          navigate('/multiplayer', { state: { code: table!.code, playerId: 'player-0', playerEmoji: data.players?.[0]?.emoji, gameState: data.state } });
          return;
        }
        setSeats(Array.isArray(data.players) ? data.players : []);
      } catch { /* try again on the next beat */ }
    }
    void poll();
    const timer = window.setInterval(poll, 2000);
    return () => { stopped = true; clearInterval(timer); };
  }, [table, setTable, navigate]);

  async function run(job: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try { await job(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  async function reload() {
    if (!id || !name) return;
    apply(await accountRequest<Social>('social', undefined, id));
    setPush(await pushIsOn(id).catch(() => false));
  }
  async function friend(username: string, action: string) {
    const data = await accountRequest<{ friends: Friend[] }>('friends', { username, action }, id);
    setFriends(data.friends);
    if (action === 'request') setNotice(data.friends.some(f => f.username === username.trim().toLowerCase()) ? 'Friend request sent.' : 'Please wait a moment before sending another request.');
  }
  function nudge(usernames: string[]) {
    void run(async () => {
      if (!id) return;
      if (!await pushIsOn(id)) { setPush(false); throw Error('Turn on notifications here before you nudge friends.'); }
      const invited = table?.invited ?? [];
      const fresh = usernames.filter(u => !invited.includes(u));
      const able = fresh.filter(u => friends.some(f => f.username === u && f.accepted && f.notifications));
      const off = fresh.filter(u => !able.includes(u));
      const room = TABLE_SEATS - 1 - invited.length;
      const send = able.slice(0, Math.max(0, room));
      if (!send.length) {
        throw Error(!fresh.length ? 'Everyone in that group is already at your table.'
          : room <= 0 ? 'Your table is full. It seats 8.' : 'They need notifications turned on before you can nudge them.');
      }
      const result = await accountRequest<NudgeResult>('nudges', table ? { usernames: send, inviteId: table.invite } : { usernames: send }, id);
      setTable({ code: result.code, invite: result.invite, invited: [...invited, ...send] });
      const parts = [send.length === 1 ? 'Nudged @' + send[0] + '.' : 'Nudged ' + send.length + ' friends.'];
      if (result.pushAccepted < result.sent) parts.push('Their invite is waiting in the app, but notifications only reached ' + result.pushAccepted + ' of ' + result.sent + '.');
      if (off.length) parts.push('@' + off.join(', @') + (off.length === 1 ? ' has' : ' have') + ' notifications off.');
      if (able.length > send.length) parts.push('The table was full, so ' + (able.length - send.length) + ' didn’t fit.');
      setNotice(parts.join(' '));
      if (!table) window.setTimeout(() => tableHeading.current?.focus(), 50);
    });
  }
  function closeTable() {
    if (!table) return;
    const code = table.code;
    void run(async () => {
      await fetch(`${API}/games/${code}`, { method: 'DELETE', headers: API_HEADERS }).catch(() => undefined);
      setTable(null);
      setNotice('Table closed. Friends who were on their way will see it’s gone.');
    });
  }
  function startGame() {
    if (!table) return;
    const code = table.code;
    void run(async () => {
      const players = seats;
      if (players.length < 2) throw Error('Wait for at least one friend to sit down.');
      const minimum = Math.ceil(players.length / MAX_PLAYERS_PER_DECK);
      const state = initGame(players.map(p => p.name), 0, Math.max(decks, minimum), players.map(p => p.emoji || '🦆'), players.map(p => safeImage(p.image) ?? undefined));
      const res = await fetch(`${API}/games/${code}`, { method: 'PUT', headers: API_HEADERS, body: JSON.stringify({ state, playerId: 'player-0' }) });
      if (!res.ok) throw Error((await res.json().catch(() => ({}))).error || 'Could not start the game.');
      setTable(null);
      navigate('/multiplayer', { state: { code, playerId: 'player-0', playerEmoji: players[0]?.emoji, gameState: state } });
    });
  }
  function saveLook() {
    void run(async () => {
      if (!id) return;
      await accountRequest('profile/look', { nickname, look }, id);
      await refresh();
      try {
        if (nickname.trim()) localStorage.setItem('palace-player-name', nickname.trim());
        if (look !== 'initial' && look !== 'image') localStorage.setItem('palace-player-emoji', look);
      } catch { /* guest games keep their own name */ }
      setNotice('Your look is saved. Friends see it at the table.');
    });
  }

  function uploadPicture(file: File | undefined) {
    if (!file) return;
    void run(async () => {
      if (!id) return;
      const data = await squareImage(file);
      await accountRequest('profile/image', { data }, id);
      await refresh();
      setLook('image');
      setNotice('Your picture is saved. Friends see it at the table.');
    });
  }
  function removePicture() {
    void run(async () => {
      if (!id) return;
      await accountRequest('profile/image', { action: 'remove' }, id);
      await refresh();
      setNotice('Your picture is removed. Your seat shows your initial.');
    });
  }
  function setOnline(showOnline: boolean) {
    void run(async () => {
      if (!id) return;
      await accountRequest('profile/privacy', { showOnline }, id);
      await refresh();
    });
  }
  function editCrew(next: CrewDraft) {
    setDraft(next); setError(''); setNotice('');
    window.setTimeout(() => crewName.current?.focus(), 50);
  }
  function saveCrew() {
    if (!draft) return;
    void run(async () => {
      const result = await accountRequest<{ crews: Crew[] }>('crews', { action: 'save', ...(draft.id ? { id: draft.id } : {}), name: draft.name, usernames: draft.members }, id);
      setCrews(result.crews); setDraft(null);
      setNotice('Saved “' + draft.name.trim() + '”. Nudge the whole crew from Start a game.');
    });
  }
  function deleteCrew(crewId: string, title: string) {
    void run(async () => {
      const result = await accountRequest<{ crews: Crew[] }>('crews', { action: 'delete', id: crewId }, id);
      setCrews(result.crews); setDraft(null);
      setNotice('Deleted “' + title + '”.');
    });
  }

  if (!auth || !ready || !identity) return null;

  // Before a username exists, the page is just the setup step.
  if (!profile || !name) {
    return <section className={card + ' w-full max-w-sm space-y-3 text-green-50'} aria-label="Finish your account">
      <div className="flex items-center justify-between gap-2">
        <div><h3 className="font-bold">Finish setting up your account</h3><p className="text-xs text-green-100/70 break-all">{identity.email}</p></div>
        <button className={btn} disabled={busy} onClick={() => void run(async () => { await signOut(); onSignOut(); })}>Sign out</button>
      </div>
      {!profile ? <button className={btn} disabled={busy} onClick={() => void run(refresh)}>Reload account</button> :
        <form className="space-y-2" onSubmit={e => { e.preventDefault(); const user = String(new FormData(e.currentTarget).get('username')); void run(() => createProfile(user)); }}>
          <label className="text-sm block">Username<input className={input} name="username" autoComplete="off" pattern="[A-Za-z][A-Za-z0-9_]{2,19}" maxLength={20} required /></label>
          <p className="text-xs text-green-200">Friends use this to find you. Your email stays private.</p>
          <button className={primary} disabled={busy}>Save username</button>
        </form>}
      {problem && <p role="status" className="text-xs text-amber-100">{problem}</p>}
      {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
    </section>;
  }

  const shownName = profile.nickname || name;
  const initial = face('initial', nickname.trim() || name);
  const lookChanged = (nickname.trim() || null) !== (profile.nickname ?? null) || look !== (profile.look ?? 'initial');
  const friendsOnly = friends.filter(f => f.accepted);
  const canNudge = (f: Friend) => f.accepted && f.notifications;
  const onlineCount = friendsOnly.filter(f => f.online).length;
  const listed = (filter === 'ready' ? friends.filter(canNudge) : filter === 'online' ? friends.filter(f => f.accepted && f.online) : friends)
    .slice().sort((a, b) => Number(Boolean(b.accepted && b.online)) - Number(Boolean(a.accepted && a.online)));
  const ordered = inviteId ? [...invites].sort((a, b) => Number(b.id === inviteId) - Number(a.id === inviteId)) : invites;
  const lookOf = (username: string) => friends.find(f => f.username === username);

  // Table seats: you, then friends who sat down, then friends on the way, then open seats.
  const seated = seats.filter(p => p.id !== 'player-0');
  const seatedUsers = seated.map(p => p.user ?? p.name);
  const onTheWay = (table?.invited ?? []).filter(u => !seatedUsers.includes(u));
  const me: Seat = seats[0] ?? { id: 'player-0', name: shownName, emoji: face(profile.look, shownName) };
  const ring: { seat?: Seat; user?: string; here: boolean }[] = [
    { seat: me, here: true },
    ...seated.map(seat => ({ seat, here: true })),
    ...onTheWay.map(user => ({ user, here: false })),
  ];
  const players = seated.length + 1;
  const minDecks = Math.ceil(players / MAX_PLAYERS_PER_DECK);
  const deckChoice = Math.max(decks, minDecks);

  const profileColumn = <div className={'flex min-w-0 flex-col gap-4 ' + (table ? 'order-2 lg:order-1' : '')}>
    <section aria-label="Your profile" className={card + ' space-y-4'}>
      <div className="flex items-center gap-4">
        <Avatar look={profile.look} name={shownName} image={profile.image} className="h-20 w-20 border-2 border-[#d9b46a] bg-[#0f1713] text-4xl" />
        <div className="min-w-0 flex-1">
          <p className="font-[Georgia,serif] text-2xl leading-tight text-[#fbf6ea] break-words">{shownName}</p>
          <p className="text-sm text-green-200">@{name}</p>
          <p className="text-xs text-green-100/60 break-all">{identity.email}</p>
        </div>
      </div>
      <StatLine stats={profile.stats} />
      <label className="flex min-h-11 items-center gap-3 text-sm text-green-100">
        <input type="checkbox" className="h-5 w-5 accent-yellow-500" checked={profile.showOnline !== false} disabled={busy}
          onChange={e => setOnline(e.target.checked)} />
        Show friends when I’m online
      </label>
      <div className="flex flex-wrap gap-2">
        <Migration key={id} />
        <button className={btn} disabled={busy} onClick={() => void run(async () => { saveTable(identity.id, null); await signOut(); onSignOut(); })}>Sign out</button>
      </div>
    </section>

    <section aria-labelledby="look-heading" className={card + ' space-y-3'}>
      <h3 id="look-heading" className={label}>YOUR LOOK AT THE TABLE</h3>
      <label className="block text-sm text-green-100">Nickname
        <input className={input + ' mt-1'} value={nickname} maxLength={20} placeholder={name} onChange={e => setNickname(e.target.value)} />
      </label>
      <fieldset>
        <legend className="mb-2 text-sm text-green-100">Seat picture</legend>
        <div className="flex flex-wrap gap-2">
          {[...(safeImage(profile.image) ? ['image'] : []), 'initial', ...LOOKS].map(option => {
            const on = option === look;
            return <button key={option} type="button" aria-pressed={on}
              aria-label={option === 'image' ? 'Use your picture' : option === 'initial' ? 'Use your initial' : 'Use ' + option}
              onClick={() => setLook(option)}
              className={'grid h-11 w-11 place-items-center overflow-hidden rounded-full text-xl transition-colors ' + (on ? 'border-2 border-yellow-400 bg-yellow-400/25' : 'border-2 border-transparent bg-black/25 hover:bg-black/40')}>
              {option === 'image' ? <SeatFace image={profile.image} emoji={initial} />
                : option === 'initial' ? <span className="text-lg font-extrabold text-[#f6e0a6]">{initial}</span> : option}
            </button>;
          })}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input ref={picker} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/*" className="sr-only" tabIndex={-1}
            aria-hidden="true" onChange={e => { uploadPicture(e.target.files?.[0]); e.target.value = ''; }} />
          <button type="button" className={btn + ' min-h-11'} disabled={busy} onClick={() => picker.current?.click()}>
            {safeImage(profile.image) ? 'Change picture' : 'Upload a picture'}
          </button>
          {safeImage(profile.image) && <button type="button" className="min-h-11 px-1 text-sm text-green-300/80 underline-offset-2 hover:underline" disabled={busy} onClick={removePicture}>Remove picture</button>}
          <span className="w-full text-xs text-green-200/80">We crop it to a square and shrink it. Friends and anyone at your table can see it.</span>
        </div>
      </fieldset>
      <div className="flex items-center gap-3">
        <button className={primary + ' min-h-11'} disabled={busy || !lookChanged} onClick={saveLook}>Save look</button>
        {lookChanged && <span className="text-xs text-green-200">Not saved yet</span>}
      </div>
    </section>
  </div>;

  const tablePanel = table && <section aria-labelledby="table-heading" className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h3 id="table-heading" ref={tableHeading} tabIndex={-1} className={label + ' focus:outline-none'}>YOUR TABLE</h3>
        <p className="mt-0.5 text-[15px] text-[#fbf6ea]" role="status">
          {onTheWay.length ? seated.length + ' seated, ' + onTheWay.length + ' on the way' : seated.length ? 'Everyone you nudged is here' : 'Waiting for friends'}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="min-h-11 rounded-xl border border-white/20 px-4 text-sm font-semibold text-green-100 hover:bg-white/10" disabled={busy || !!draft}
          onClick={() => editCrew({ name: '', members: [...seatedUsers, ...onTheWay].filter(u => friendsOnly.some(f => f.username === u)).slice(0, CREW_MAX) })}>Save as crew</button>
        <button className="min-h-11 rounded-xl border border-white/20 px-4 text-sm font-semibold text-green-100 hover:bg-white/10" disabled={busy} onClick={closeTable}>Close table</button>
      </div>
    </div>
    <div className="relative w-full rounded-[999px] aspect-[4/3] sm:aspect-[16/9]" style={felt}>
      <div className="absolute left-1/2 top-1/2 flex w-1/2 -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1 text-center">
        <span className="font-[Georgia,serif] text-base text-[#f6e0a6]">{players} of {TABLE_SEATS} seats filled</span>
        <span className="hidden text-xs text-[#fbf6ea] sm:block">Nudge more friends from your list</span>
      </div>
      {SEAT_SPOTS.map(([x, y], i) => {
        const spot = ring[i];
        const who = spot?.seat ? (i === 0 ? 'You' : spot.seat.name) : spot?.user ? '@' + spot.user : 'Open seat';
        const friendOf = spot?.user ? lookOf(spot.user) : undefined;
        const pic = spot?.seat ? <SeatFace image={spot.seat.image} emoji={spot.seat.emoji || face(null, spot.seat.name)} />
          : spot?.user ? <SeatFace image={friendOf?.look === 'image' ? friendOf.image : null} emoji={face(friendOf?.look === 'image' ? 'initial' : friendOf?.look, spot.user)} /> : '+';
        const color = !spot ? 'rgba(246,224,166,0.35)' : spot.here ? '#d9b46a' : '#c084fc';
        return <div key={i} className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1" style={{ left: x + '%', top: y + '%' }}>
          <span className={'grid h-10 w-10 place-items-center overflow-hidden rounded-full text-xl font-extrabold text-[#f6e0a6] sm:h-[52px] sm:w-[52px] sm:text-[26px] ' + (spot && !spot.here ? 'opacity-75' : '')}
            style={{ background: spot ? '#0f1713' : 'rgba(0,0,0,0.25)', border: `2px ${spot && !spot.here ? 'dashed' : 'solid'} ${color}` }}
            aria-hidden="true">{pic}</span>
          <span className="sr-only">{who}{spot && !spot.here ? ', nudged and on the way' : ''}</span>
          <span aria-hidden="true" className="hidden max-w-[9rem] truncate rounded-full px-2 py-0.5 text-xs font-bold sm:block"
            style={{ background: 'rgba(15,23,19,0.85)', border: `1px solid ${color}` }}>{who}{spot && !spot.here ? ' · nudged' : ''}</span>
        </div>;
      })}
    </div>
    <div className="flex flex-wrap items-end gap-4 rounded-2xl border border-white/10 bg-white/[0.07] p-4">
      <div className="flex flex-col gap-1.5">
        <span id="decks-label" className="text-sm text-green-200">Card decks</span>
        <div role="radiogroup" aria-labelledby="decks-label" className="flex gap-1.5">
          {Array.from({ length: MAX_DECKS }, (_, i) => i + 1).map(n => {
            const ok = n >= minDecks, on = n === deckChoice;
            return <button key={n} role="radio" aria-checked={on} disabled={!ok} onClick={() => setDecks(n)}
              className={'min-h-11 rounded-lg px-3.5 text-sm font-bold ' + (on ? 'border border-yellow-500 bg-yellow-500 text-[#241a12]' : ok ? 'border border-white/20 bg-black/25 text-white hover:bg-black/40' : 'border border-dashed border-white/15 text-green-200/50')}>
              {n} {n === 1 ? 'deck' : 'decks'}
            </button>;
          })}
        </div>
      </div>
      <p className="min-w-[12rem] flex-1 text-sm text-green-200">
        {minDecks > 1 ? players + ' players need at least ' + minDecks + ' decks. ' : 'Up to ' + MAX_PLAYERS_PER_DECK + ' players per deck. '}More decks mean longer games.
      </p>
      <button className={'ml-auto min-h-12 rounded-xl px-5 text-base font-extrabold ' + (seated.length ? 'bg-yellow-500 text-[#241a12] shadow-[0_0_18px_4px_rgba(250,204,21,0.45)] hover:bg-yellow-400' : 'bg-yellow-500/35 text-[#fbf6ea]')}
        disabled={busy || !seated.length} onClick={startGame}>
        {seated.length ? 'Start game with ' + players : 'Waiting for a friend'}
      </button>
    </div>
    {onTheWay.length > 0 && seated.length > 0 && <p className="text-xs text-green-200">If you start now, friends still on the way can’t join this game.</p>}
  </section>;

  const faces = (members: string[]) => <div className="flex flex-wrap gap-1" aria-hidden="true">
    {members.map(u => { const f = lookOf(u); return <Avatar key={u} look={f?.look} name={f?.nickname || u} image={f?.image} online={f?.online} className="h-9 w-9 bg-black/30 text-base" />; })}
  </div>;
  const startCards = !table && <section aria-labelledby="start-heading" className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 id="start-heading" className={label}>START A GAME</h3>
      <button className={btn + ' min-h-11'} disabled={busy || !!draft || !friendsOnly.length} onClick={() => editCrew({ name: '', members: [] })}>New crew</button>
    </div>
    {(tables.length > 0 || crews.length > 0) ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {crews.map(c => {
        const able = c.members.filter(u => friends.some(f => f.username === u && canNudge(f)));
        const here = c.members.filter(u => lookOf(u)?.online).length;
        return <div key={c.id} className="flex flex-col gap-2.5 rounded-2xl p-3.5" style={{ background: 'radial-gradient(ellipse at 50% 0%, #4a3a6b 0%, #241a3a 85%)', border: '2px solid #6b3f24', boxShadow: 'inset 0 0 0 1px #c4a5ff' }}>
          <div className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 truncate font-[Georgia,serif] text-[17px] text-[#fbf6ea]">{c.name}</span>
            <span className="shrink-0 text-xs text-purple-200">Saved crew</span>
          </div>
          {c.members.length ? faces(c.members) : <p className="text-sm text-purple-100">No members are still friends.</p>}
          <p className="text-sm text-purple-100 break-words">{c.members.map(u => '@' + u).join(', ')}{here ? ' · ' + here + ' online' : ''}</p>
          <div className="mt-auto flex gap-2">
            <button className="min-h-11 flex-1 rounded-xl bg-yellow-500 text-[15px] font-extrabold text-[#241a12] hover:bg-yellow-400 disabled:opacity-50"
              disabled={busy || !push || !able.length} onClick={() => nudge(c.members)} aria-label={'Nudge the ' + c.name + ' crew'}>
              {!able.length ? 'Notifications off' : 'Nudge ' + (able.length === c.members.length ? 'all ' + able.length : able.length + ' of ' + c.members.length)}
            </button>
            <button className="min-h-11 rounded-xl border border-white/25 px-3 text-sm font-semibold text-[#fbf6ea] hover:bg-white/10" disabled={busy || !!draft}
              onClick={() => editCrew({ id: c.id, name: c.name, members: c.members })} aria-label={'Edit the ' + c.name + ' crew'}>Edit</button>
          </div>
        </div>;
      })}
      {tables.map((t, i) => {
        const able = t.members.filter(u => friends.some(f => f.username === u && canNudge(f)));
        return <div key={t.id} className="flex flex-col gap-2.5 rounded-2xl p-3.5" style={{ background: 'radial-gradient(ellipse at 50% 0%, #3f7458 0%, #173c2c 80%)', border: '2px solid #6b3f24', boxShadow: 'inset 0 0 0 1px #d9b46a' }}>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-[Georgia,serif] text-[17px] text-[#fbf6ea]">{i === 0 ? 'Your last table' : 'Earlier table'}</span>
            <span className="text-xs text-[#f6e0a6]">{shortDate(t.at)}</span>
          </div>
          {faces(t.members)}
          <p className="text-sm text-green-100 break-words">{t.members.map(u => '@' + u).join(', ')}</p>
          <button className="mt-auto min-h-11 rounded-xl bg-yellow-500 text-[15px] font-extrabold text-[#241a12] hover:bg-yellow-400 disabled:opacity-50"
            disabled={busy || !push || !able.length} onClick={() => nudge(t.members)}
            aria-label={'Rematch with ' + t.members.join(', ')}>
            {able.length === t.members.length ? 'Rematch' : able.length ? 'Rematch ' + able.length + ' of ' + t.members.length : 'Notifications off'}
          </button>
        </div>;
      })}
    </div> : <p className={card + ' text-sm text-green-100'}>Nudge a friend below to open your table. Once you’ve played together, your last tables show up here for a one-tap rematch. You can also save a crew of friends you play with often.</p>}
  </section>;

  const picked = draft?.members ?? [];
  const crewEditor = draft && <section aria-labelledby="crew-heading" className={card + ' space-y-3 border-purple-300/60'}>
    <h3 id="crew-heading" className={label}>{draft.id ? 'EDIT CREW' : 'NEW CREW'}</h3>
    <label className="block text-sm text-green-100">Crew name
      <input ref={crewName} className={input + ' mt-1'} value={draft.name} maxLength={30} placeholder="Friday night"
        onChange={e => setDraft({ ...draft, name: e.target.value })} />
    </label>
    <fieldset>
      <legend className="mb-1 text-sm text-green-100">Who’s in it <span className="text-green-200/70">({picked.length} of up to {CREW_MAX})</span></legend>
      {friendsOnly.length ? <ul className="grid gap-1 sm:grid-cols-2">
        {friendsOnly.map(f => {
          const on = picked.includes(f.username);
          return <li key={f.username}><label className={'flex min-h-11 items-center gap-3 rounded-xl px-2 py-1.5 ' + (on ? 'bg-purple-600/25' : 'hover:bg-white/5')}>
            <input type="checkbox" className="h-5 w-5 accent-yellow-500" checked={on} disabled={!on && picked.length >= CREW_MAX}
              onChange={() => setDraft({ ...draft, members: on ? picked.filter(u => u !== f.username) : [...picked, f.username] })} />
            <Avatar look={f.look} name={f.nickname || f.username} image={f.image} online={f.online} className="h-9 w-9 bg-black/25 text-base" />
            <span className="min-w-0 truncate">{f.nickname || '@' + f.username}</span>
          </label></li>;
        })}
      </ul> : <p className="text-sm text-green-100">Add friends first, then save them as a crew.</p>}
    </fieldset>
    <div className="flex flex-wrap items-center gap-2">
      <button className={primary + ' min-h-11'} disabled={busy || !draft.name.trim() || !picked.length} onClick={saveCrew}>Save crew</button>
      <button className={btn + ' min-h-11'} disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
      {draft.id && <button className="ml-auto min-h-11 px-1 text-sm text-red-200 underline-offset-2 hover:underline" disabled={busy}
        onClick={() => deleteCrew(draft.id!, draft.name)}>Delete crew</button>}
    </div>
  </section>;

  const friendsList = <section aria-labelledby="friends-heading" className={card + ' space-y-3'}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 id="friends-heading" className={label}>FRIENDS{friendsOnly.length ? ' (' + friendsOnly.length + ')' : ''}</h3>
      <div className="flex gap-1.5" role="group" aria-label="Show friends">
        {([['All', 'all'], ['Online' + (onlineCount ? ' (' + onlineCount + ')' : ''), 'online'], ['Can nudge', 'ready']] as const).map(([text, value]) =>
          <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}
            className={'min-h-9 rounded-full px-3 text-[13px] font-semibold ' + (filter === value ? 'border border-yellow-500 bg-yellow-500 text-[#241a12]' : 'border border-white/20 text-green-200')}>{text}</button>)}
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-2 rounded-xl bg-black/20 p-2.5 text-sm">
      <span className="flex-1 text-green-100">{push ? 'Notifications are on here, so you can nudge and be nudged.' : 'Turn on notifications here to nudge friends and hear when they nudge you.'}</span>
      <button className={btn} disabled={busy} onClick={() => void run(async () => {
        if (!id) return;
        if (push) await disablePush(id);
        else {
          if (!supportedPush()) throw Error('On iPhone or iPad, add Palace Royale to your Home Screen and open it there to turn on notifications.');
          if (!profile.pushKey) throw Error('Notifications aren’t set up on this release yet.');
          await enablePush(id, profile.pushKey);
        }
        setPush(!push);
      })}>{push ? 'Turn off' : 'Turn on notifications'}</button>
      <button className={btn} disabled={busy} onClick={() => void run(reload)}>Refresh</button>
    </div>
    {listed.length > 0 ? <ul>
      {listed.map(f => {
        const atTable = table?.invited.includes(f.username) ?? false;
        const here = seatedUsers.includes(f.username);
        const base = !f.accepted ? (f.outgoing ? 'Request sent' : 'Wants to be friends') : here ? 'Seated at your table' : atTable ? 'Nudged, on the way' : f.notifications ? 'Can be nudged' : 'Notifications off';
        const status = f.accepted && f.online ? 'Online now · ' + base.charAt(0).toLowerCase() + base.slice(1) : base;
        return <li key={f.username} className="flex items-center gap-3 border-t border-white/10 py-2.5">
          <Avatar look={f.look} name={f.nickname || f.username} image={f.image} online={f.accepted && f.online} className="h-11 w-11 bg-black/25 text-xl" />
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">{f.nickname || '@' + f.username}</p>
            <p className="truncate text-xs text-green-200/80">{f.nickname ? '@' + f.username + ' · ' : ''}{status}</p>
          </div>
          {!f.accepted ? <div className="flex gap-1.5">
            {!f.outgoing && <button className={btn} disabled={busy} onClick={() => void run(() => friend(f.username, 'accept'))}>Accept</button>}
            <button className={btn} disabled={busy} aria-label={'Dismiss ' + f.username} onClick={() => void run(() => friend(f.username, 'remove'))}>Dismiss</button>
          </div> : here ? <span className={nudgeBtn + ' border border-[#d9b46a] bg-yellow-500/20 text-yellow-100'}>Seated</span>
            : atTable ? <span className={nudgeBtn + ' border border-purple-400 bg-purple-600/25 text-purple-100'}>On the way</span>
            : <button className={nudgeBtn + (f.notifications ? ' bg-purple-600 text-white hover:bg-purple-500' : ' border border-white/20 text-green-200')}
              disabled={busy || !f.notifications || !push} onClick={() => nudge([f.username])}
              aria-label={(table ? 'Add to table ' : 'Nudge ') + f.username}>{!f.notifications ? 'Can’t nudge' : table ? 'Add to table' : 'Nudge'}</button>}
          {f.accepted && !atTable && <button className="min-h-11 px-1 text-xs text-green-300/80 underline-offset-2 hover:underline" disabled={busy}
            aria-label={'Remove ' + f.username} onClick={() => void run(() => friend(f.username, 'remove'))}>Remove</button>}
        </li>;
      })}
    </ul> : <p className="text-sm text-green-100">{filter === 'ready' ? 'No friends can be nudged right now.' : filter === 'online' ? 'No friends are online right now.' : 'Add a friend by their exact username to get started.'}</p>}
    <form className="flex flex-wrap gap-2 border-t border-white/10 pt-3" onSubmit={e => {
      e.preventDefault(); const form = e.currentTarget; const target = String(new FormData(form).get('friend'));
      void run(async () => { await friend(target, 'request'); form.reset(); });
    }}>
      <label className="min-w-0 grow text-xs text-green-100">Add a friend<input name="friend" className={input + ' mt-1'} placeholder="Exact username" required maxLength={20} /></label>
      <button className={btn + ' min-h-11 self-end'} disabled={busy}>Add friend</button>
    </form>
  </section>;

  return <div className="grid w-full grid-cols-1 gap-5 text-green-50 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
    {profileColumn}
    <div className={'flex min-w-0 flex-col gap-4 ' + (table ? 'order-1 lg:order-2' : '')}>
      {ordered.map(i => <div key={i.id} className={'flex flex-wrap items-center gap-3 rounded-2xl border border-purple-300 bg-purple-600/20 p-3 ' + (i.id === inviteId ? 'ring-2 ring-yellow-300' : '')}>
        <Avatar look={lookOf(i.username)?.look} name={lookOf(i.username)?.nickname || i.username} image={lookOf(i.username)?.image} online={lookOf(i.username)?.online} className="h-11 w-11 bg-black/25 text-xl" />
        <div className="min-w-[10rem] flex-1"><p className="font-bold">@{i.username} wants to play</p><p className="text-sm text-purple-100">Nudged you {shortAgo(i.created_at)}</p></div>
        <button className="min-h-11 rounded-xl bg-yellow-500 px-4 font-extrabold text-[#241a12] hover:bg-yellow-400" onClick={() => onJoin(i.id, name)}>Join table</button>
      </div>)}
      {inviteId && !ordered.some(i => i.id === inviteId) && <p className="text-xs text-green-200">That invite has expired or its game already started.</p>}
      {tablePanel}
      {crewEditor}
      {startCards}
      {(notice || error || problem) && <div className="space-y-1">
        {problem && <p role="status" className="text-xs text-amber-100">{problem}</p>}
        {notice && <p role="status" className="text-sm text-green-200">{notice}</p>}
        {error && <p role="alert" className="text-sm text-red-200">{error}</p>}
      </div>}
      {friendsList}
    </div>
  </div>;
}

function shortAgo(at: string) {
  const mins = Math.round((Date.now() - new Date(at).getTime()) / 60000);
  if (!Number.isFinite(mins) || mins < 1) return 'just now';
  return mins === 1 ? '1 minute ago' : mins + ' minutes ago';
}
