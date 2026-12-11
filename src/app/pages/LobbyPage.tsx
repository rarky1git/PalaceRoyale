import { accountRequest } from '../account/client';
import { SeatFace, safeImage } from '../lib/avatar';
import { useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { API, API_HEADERS } from '../lib/api';
import { initGame } from '../game-engine';
import { Copy, Check, Loader2 } from 'lucide-react';
import { FeltTable, type FeltSeat } from '../components/table/FeltTable';

// Default emoji palette used as fallback when a player's emoji is missing
const DEFAULT_EMOJI_FALLBACK = '🦆';

export default function LobbyPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { action, playerName, playerEmoji, playerCount, deckCount, code: joinCode, playerId: hostPlayerId, inviteId, inviteNotice } = location.state || {};

  const [gameCode, setGameCode] = useState('');
  const [playerId, setPlayerId] = useState('');
  const [players, setPlayers] = useState<{ id: string; name: string; emoji?: string; image?: string }[]>([]);
  const [playerEmojiMap, setPlayerEmojiMap] = useState<Record<string, string>>({});
  const [expectedCount, setExpectedCount] = useState(playerCount || 2);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(true);
  const pollRef = useRef<number>();

  const headers = API_HEADERS;

  useEffect(() => {
    if (action === 'create') {
      createGame();
    } else if (action === 'host-invite' && joinCode && hostPlayerId) {
      void openInvitedLobby();
    } else if (action === 'join' || action === 'join-invite') {
      joinGame();
    } else {
      navigate('/');
    }
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, []);

  const createGame = async () => {
    try {
      const res = await fetch(`${API}/games`, {
        method: 'POST', headers,
        body: JSON.stringify({ playerName, playerEmoji: playerEmoji || DEFAULT_EMOJI_FALLBACK, playerCount }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      const myEmoji = playerEmoji || DEFAULT_EMOJI_FALLBACK;
      setGameCode(data.code);
      setPlayerId(data.playerId);
      setPlayers([{ id: data.playerId, name: playerName, emoji: myEmoji }]);
      setPlayerEmojiMap({ [data.playerId]: myEmoji });
      setExpectedCount(playerCount);
      setLoading(false);
      startPolling(data.code, data.playerId, myEmoji);
    } catch (e: any) {
      setError(e.message);
      setLoading(false);
    }
  };

  const openInvitedLobby = async () => {
    const myEmoji = playerEmoji || DEFAULT_EMOJI_FALLBACK;
    try {
      const res = await fetch(`${API}/games/${joinCode}`, { headers });
      const data = await res.json();
      if (!res.ok) throw Error(data.error || 'Could not open the invited lobby.');
      if (data.state) {
        navigate('/multiplayer', { state: { code: joinCode, playerId: hostPlayerId, playerEmoji: myEmoji, gameState: data.state } });
        return;
      }
      setGameCode(joinCode); setPlayerId(hostPlayerId); setPlayers(data.players);
      setExpectedCount(data.playerCount); setLoading(false);
      startPolling(joinCode, hostPlayerId, myEmoji);
    } catch(e) { setError(e instanceof Error ? e.message : 'Could not open the invited lobby.');setLoading(false); }
  };

  const joinGame = async () => {
    try {
      const data = action === 'join-invite'
        ? await accountRequest<{code:string;playerId:string;players:{id:string;name:string;emoji?:string}[]}>('invites/join',{inviteId,playerEmoji})
        : await (async () => {
          const res = await fetch(`${API}/games/${joinCode}/join`, {
            method: 'POST', headers,
            body: JSON.stringify({ playerName, playerEmoji: playerEmoji || DEFAULT_EMOJI_FALLBACK }),
          });
          const result = await res.json();
          if (!res.ok) throw new Error(result.error);
          return { ...result, code: joinCode };
        })();
      const code = data.code;
      const myEmoji = playerEmoji || DEFAULT_EMOJI_FALLBACK;
      setGameCode(code);
      setPlayerId(data.playerId);
      setPlayers(data.players);
      // Build emoji map from server player records
      const emojiMap: Record<string, string> = {};
      (data.players as { id: string; name: string; emoji?: string }[]).forEach(p => {
        emojiMap[p.id] = p.emoji || DEFAULT_EMOJI_FALLBACK;
      });
      setPlayerEmojiMap(emojiMap);
      setLoading(false);

      // Get expected count
      const gameRes = await fetch(`${API}/games/${code}`, { headers });
      const gameData = await gameRes.json();
      setExpectedCount(gameData.playerCount);

      startPolling(code, data.playerId, myEmoji);
    } catch (e: any) {
      setError(e.message);
      setLoading(false);
    }
  };

  const startPolling = (code: string, myId: string, myEmoji: string) => {
    pollRef.current = window.setInterval(async () => {
      try {
        const res = await fetch(`${API}/games/${code}`, { headers });
        if (res.status === 404) {
          clearInterval(pollRef.current);
          setError('The host closed this table.');
          return;
        }
        const data = await res.json();
        if (!res.ok) return;
        setPlayers(data.players);
        setExpectedCount(data.playerCount);
        // Rebuild emoji map fully from server data on every poll so new players'
        // emojis are immediately visible to both host and non-host players
        const emojiMap: Record<string, string> = {};
        (data.players as { id: string; name: string; emoji?: string }[]).forEach(p => {
          emojiMap[p.id] = p.emoji || DEFAULT_EMOJI_FALLBACK;
        });
        setPlayerEmojiMap(emojiMap);

        // Check if game started
        if (data.state) {
          clearInterval(pollRef.current);
          navigate('/multiplayer', { state: { code, playerId: myId, playerEmoji: myEmoji, gameState: data.state } });
        }
      } catch { /* ignore */ }
    }, 2000);
  };

  const startGame = async () => {
    // Host starts the game
    const playerNames = players.map(p => p.name);
    // Read emojis from server player records
    const emojis = players.map(p => p.emoji || playerEmojiMap[p.id] || DEFAULT_EMOJI_FALLBACK);
    // Use host's explicit deck selection directly — do not cap by player count.
    // The host may intentionally use multiple decks with a smaller group.
    const state = initGame(playerNames, 0, deckCount ?? 1, emojis, players.map(p => safeImage(p.image) ?? undefined));
    try {
      const res = await fetch(`${API}/games/${gameCode}`, {
        method: 'PUT', headers,
        body: JSON.stringify({ state, playerId }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error);
      }
      clearInterval(pollRef.current);
      navigate('/multiplayer', { state: { code: gameCode, playerId, playerEmoji: players.find(p => p.id === playerId)?.emoji || playerEmojiMap[playerId] || DEFAULT_EMOJI_FALLBACK, gameState: state } });
    } catch (e: any) {
      setError(e.message);
    }
  };

  const copyCode = () => {
    navigator.clipboard.writeText(gameCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-green-900 to-green-800 flex items-center justify-center text-white">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-green-900 to-green-800 flex flex-col items-center justify-center text-white gap-4 p-6">
        <p className="text-red-400">{error}</p>
        <button onClick={() => navigate('/')} className="px-6 py-2 bg-white/10 rounded-lg hover:bg-white/20">Back to Home</button>
      </div>
    );
  }

  const isHost = playerId === 'player-0';
  const allJoined = players.length >= expectedCount;
  const inviteOnly = action === 'host-invite' || action === 'join-invite';
  const mine = Math.max(0, players.findIndex(p => p.id === playerId));
  const around = [...players.slice(mine), ...players.slice(0, mine)];
  const waitingFor = Math.max(0, expectedCount - players.length);
  const seats: FeltSeat[] = [
    ...around.map(p => {
      const who = p.id === playerId ? 'You' : p.name;
      const host = p.id === 'player-0';
      return { key: p.id, tone: 'here' as const, label: who + (host ? ' · host' : ''), spoken: who + (host ? ', the host' : ''),
        face: <SeatFace image={p.image} emoji={p.emoji || playerEmojiMap[p.id] || p.name[0]} /> };
    }),
    ...Array.from({ length: waitingFor }, (_, i) => ({ key: 'open-' + i, tone: 'open' as const, label: 'Waiting…', spoken: 'Empty seat, waiting for a player',
      face: <Loader2 className="h-4 w-4 animate-spin text-green-300" /> })),
  ];

  return (
    <div className="min-h-screen bg-gradient-to-b from-green-900 via-green-800 to-emerald-900 flex flex-col items-center p-6 text-white">
      <div className="flex w-full max-w-3xl flex-1 flex-col justify-center gap-5">
        <button onClick={() => navigate('/')} className="self-start text-sm text-green-300 hover:text-white">← Back</button>

        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-[11px] font-bold tracking-[0.12em] text-green-300">{inviteOnly ? 'PRIVATE GAME LOBBY' : 'GAME LOBBY'}</h2>
            <p role="status" className="mt-0.5 text-[15px] text-[#fbf6ea]">
              {allJoined ? 'Everyone’s here' : players.length + ' of ' + expectedCount + ' seated, waiting for ' + waitingFor + ' more'}
            </p>
            {inviteOnly && <p className="text-sm text-green-200">{inviteNotice || 'Only invited friends can join.'}</p>}
          </div>
          {!inviteOnly && <div className="flex items-center gap-2">
            <span className="sr-only">Game code</span>
            <span className="rounded-xl border border-[#d9b46a]/60 bg-black/25 px-3 py-1.5 font-mono text-2xl tracking-[0.3em] text-[#f6e0a6]">{gameCode}</span>
            <button onClick={copyCode} aria-label={copied ? 'Code copied' : 'Copy game code'} className="grid h-11 w-11 place-items-center rounded-xl border border-white/20 bg-black/25 hover:bg-black/40">
              {copied ? <Check className="h-5 w-5 text-green-400" /> : <Copy className="h-5 w-5" />}
            </button>
          </div>}
        </div>

        <FeltTable label="Seats at this table" seats={seats}
          title={players.length + ' of ' + expectedCount + ' seated'}
          subtitle={allJoined ? (isHost ? 'Start when you’re ready' : 'Waiting for the host to start') : inviteOnly ? 'Waiting for invited friends' : 'Share the code above with friends'} />

        <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-white/10 bg-white/[0.07] p-4">
          <p className="min-w-[12rem] flex-1 text-sm text-green-200">
            {isHost
              ? (deckCount ?? 1) + ((deckCount ?? 1) === 1 ? ' card deck. ' : ' card decks. ') + (allJoined ? 'Everyone has a seat.' : 'The game can start once every seat is filled.')
              : allJoined ? 'Everyone’s here.' : 'The host starts the game once every seat is filled.'}
          </p>
          {isHost ? (
            <button onClick={startGame} disabled={!allJoined}
              className={'ml-auto min-h-12 rounded-xl px-5 text-base font-extrabold ' + (allJoined ? 'bg-yellow-500 text-[#241a12] shadow-[0_0_18px_4px_rgba(250,204,21,0.45)] hover:bg-yellow-400' : 'bg-yellow-500/35 text-[#fbf6ea]')}>
              {allJoined ? 'Start game with ' + players.length : 'Waiting for players'}
            </button>
          ) : (
            <span className="ml-auto flex items-center gap-2 text-sm text-green-200">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Waiting for host to start
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
