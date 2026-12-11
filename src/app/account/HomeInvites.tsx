import { useEffect, useState } from 'react';
import { accountRequest, type Friend, type Invite } from './client';
import { usePalaceAccount } from './context';
import { SeatFace } from '../lib/avatar';

type Social = { friends: Friend[]; invites: Invite[] };

function ago(at: string) {
  const mins = Math.round((Date.now() - new Date(at).getTime()) / 60000);
  if (!Number.isFinite(mins) || mins < 1) return 'just now';
  return mins === 1 ? '1 minute ago' : mins + ' minutes ago';
}

/** Game invites from friends, shown on the home screen so they're seen without opening the profile. */
export function HomeInvites({ onJoin }: { onJoin: (inviteId: string, username: string) => void }) {
  const { identity, profile } = usePalaceAccount();
  const id = identity?.id, name = profile?.username;
  const [data, setData] = useState<Social>({ friends: [], invites: [] });
  useEffect(() => {
    setData({ friends: [], invites: [] });
    if (!id || !name) return;
    let stopped = false;
    const update = async () => {
      try {
        const next = await accountRequest<Social>('social', undefined, id);
        if (!stopped) setData({ friends: next.friends, invites: next.invites });
      } catch { /* keep the last list */ }
    };
    void update();
    const timer = window.setInterval(update, 15000);
    window.addEventListener('focus', update);
    return () => { stopped = true; clearInterval(timer); window.removeEventListener('focus', update); };
  }, [id, name]);

  if (!name || !data.invites.length) return null;
  return <section aria-label="Game invites" className="flex flex-col gap-2">
    {data.invites.map(i => {
      const f = data.friends.find(x => x.username === i.username);
      const shown = f?.nickname || i.username;
      return <div key={i.id} className="flex items-center gap-3 rounded-xl border border-purple-300 bg-purple-600/25 p-3 text-left">
        <span className="relative grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-full bg-black/25 text-xl font-extrabold text-[#f6e0a6]" aria-hidden="true">
          <SeatFace image={f?.look === 'image' ? f.image : null} emoji={!f?.look || f.look === 'initial' || f.look === 'image' ? (Array.from(shown)[0] ?? '?').toUpperCase() : f.look} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold">{shown} wants to play</p>
          <p className="text-xs text-purple-100">Invited you {ago(i.created_at)}</p>
        </div>
        <button className="min-h-11 shrink-0 rounded-xl bg-yellow-500 px-3 text-sm font-extrabold text-[#241a12] hover:bg-yellow-400"
          aria-label={'Join ' + shown + '’s table'} onClick={() => onJoin(i.id, name)}>Join</button>
      </div>;
    })}
  </section>;
}
