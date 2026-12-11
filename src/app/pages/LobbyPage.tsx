import { accountRequest } from '../account/client';
import { SeatFace, safeImage } from '../lib/avatar';
import { useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { API, API_HEADERS } from '../lib/api';
import { initGame } from '../game-engine';
import { Copy, Check, Users, Loader2 } from 'lucide-react';

// Default emoji palette used as fallback when a player's emoji is missing
const DEFAULT_EMOJI_FALLBACK = '🦆';

export default function LobbyPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { action, playerName, playerEmoji, playerCount, deckCount, code: joinCode, playerId: hostPlayerId, inviteId, inviteNotice } = location.state || {};

  const [gameCode, setGameCode] = useState('');
  const [playerId, setPlayerId] = useState('');
  const [players, setPlayers] = useState<{ id: string; name: string; emoji?: string }[]>([]);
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
    const state = initGame(playerNames, 0, deckCount ?? 1, emojis, players.map(p => safeImage((p as { image?: unknown }).image) ?? undefined));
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

  return (
    <div className="min-h-screen bg-gradient-to-b from-green-900 via-green-800 to-emerald-900 flex flex-col items-center justify-center p-6 text-white gap-6">
      <button onClick={() => navigate('/')} className="text-green-300 text-sm self-start hover:text-white">← Back</button>

      <div className="text-center space-y-2">
        <h2 className="text-xl font-bold">{inviteOnly ? 'Private Game Lobby' : 'Game Lobby'}</h2>
        {inviteOnly ? (
          <p role="status" className="max-w-xs text-green-300 text-sm">{inviteNotice || 'Only invited friends can join.'}</p>
        ) : <>
        <div className="flex items-center gap-2 justify-center">
          <span className="font-mono text-3xl tracking-[0.3em] bg-white/10 px-4 py-2 rounded-xl">{gameCode}</span>
          <button onClick={copyCode} className="p-2 bg-white/10 rounded-lg hover:bg-white/20">
            {copied ? <Check className="w-5 h-5 text-green-400" /> : <Copy className="w-5 h-5" />}
          </button>
        </div>
        <p className="text-green-300 text-sm">Share this code with friends</p>
        </>}
      </div>

      <div className="w-full max-w-xs space-y-3">
        <div className="flex items-center gap-2 text-sm text-green-300">
          <Users className="w-4 h-4" />
          <span>Players ({players.length}/{expectedCount})</span>
        </div>
        {players.map((p, i) => (
          <div key={p.id} className="flex items-center gap-3 px-4 py-3 bg-white/10 rounded-xl">
            <div className="w-8 h-8 shrink-0 overflow-hidden bg-yellow-500 rounded-full flex items-center justify-center text-lg">
              <SeatFace image={(p as { image?: unknown }).image} emoji={p.emoji || playerEmojiMap[p.id] || p.name[0]} />
            </div>
            <span className="font-medium">{p.name}</span>
            {i === 0 && <span className="text-[10px] bg-yellow-500/30 text-yellow-300 px-2 py-0.5 rounded-full ml-auto">Host</span>}
            {p.id === playerId && <span className="text-[10px] bg-green-500/30 text-green-300 px-2 py-0.5 rounded-full ml-auto">You</span>}
          </div>
        ))}
        {Array.from({ length: expectedCount - players.length }).map((_, i) => (
          <div key={`empty-${i}`} className="flex items-center gap-3 px-4 py-3 bg-white/5 rounded-xl border border-dashed border-white/10">
            <div className="w-8 h-8 bg-white/10 rounded-full flex items-center justify-center">
              <Loader2 className="w-4 h-4 animate-spin text-green-400" />
            </div>
            <span className="text-green-400 text-sm">Waiting...</span>
          </div>
        ))}
      </div>

      {isHost && (
        <button
          onClick={startGame}
          disabled={!allJoined}
          className="w-full max-w-xs py-3 bg-yellow-500 text-black rounded-xl font-bold text-lg disabled:opacity-40 hover:bg-yellow-400 active:scale-[0.98] transition-all"
        >
          {allJoined ? 'Start Game' : `Waiting for players...`}
        </button>
      )}
      {!isHost && (
        <div className="text-green-300 text-sm flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Waiting for host to start...
        </div>
      )}
    </div>
  );
}
