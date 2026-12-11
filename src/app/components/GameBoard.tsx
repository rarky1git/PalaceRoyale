import { usePalaceAccount } from '../account/context';
import { SeatFace } from '../lib/avatar';
import { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence, MotionConfig } from 'motion/react';
import { useNavigate } from 'react-router';
import { Video, AlignLeft, AlignRight, MessageCircle, HelpCircle, Settings } from 'lucide-react';
import { ChatBubble } from './ChatBubble';
import {
  GameState, PlayerStats,
  getPlayableCards, getBonusPlayableCards, getPlayerSource,
  canStealTurn, getRankDisplay, cardValue,
  playCards, playBonusAction, pickupPile, stealTurn,
  playDrawBonus, skipDrawBonus,
  playCounter, getCounterPlayableCards, aiHandleCounter,
  selectFaceDownCards, selectFaceUpCards,
  aiSetup, aiPlayTurn, checkAISteal, canPickUpPile, aiDrawBonusMove,
  deepClone,
  setPlayerEmoji, nudgeCurrentPlayer,
  setPlayerStats, computeGameRankings,
  revealFaceDownCards,
  resetGame, requestNewGame,
  getBotProfile, getRandomBotDelay,
} from '../game-engine';
import type { Card } from '../game-engine';
import { PalaceDisplay, type PalaceDragHandlers } from './PalaceDisplay';
import { HowToPlayModal } from './HowToPlayModal';
import { SettingsModal } from './SettingsModal';
import { useSettings } from '../contexts/SettingsContext';
import { TutorialOverlay, TUTORIAL_STEPS, TUTORIAL_SEEN_KEY } from './TutorialOverlay';
import { HandFan, type DropResult } from './table/HandFan';
import { OpponentArc, type SeatFx } from './table/TableSeats';
import { TableCenter, type TableHint } from './table/TableCenter';
import { TurnDot } from './table/TurnDot';
import { EffectsLayer, type EffectsApi } from './table/EffectsLayer';
import { playTableSound, type TableSound } from './table/sounds';
import { anchorCenterIn, anchorEl, clamp, handPositions, isEmojiOnly, seeded } from './table/tableKit';
import './GameBoard.css';
import './table/table.css';

// Seeded random per card ID for consistent rotations
const DEFAULT_EMOJI = '🦆';
const STATS_KEY = 'palace-stats';

function loadLocalStats(): PlayerStats {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (!raw) return { gold: 0, silver: 0, bronze: 0, losses: 0, gamesPlayed: 0 };
    return JSON.parse(raw) as PlayerStats;
  } catch {
    return { gold: 0, silver: 0, bronze: 0, losses: 0, gamesPlayed: 0 };
  }
}

function saveLocalStats(stats: PlayerStats): void {
  try {
    localStorage.setItem(STATS_KEY, JSON.stringify(stats));
  } catch { /* ignore */ }
}

function getRankLabel(playerId: string, eliminated: string[]): string {
  const idx = eliminated.indexOf(playerId);
  if (idx === 0) return '🥇 Gold!';
  if (idx === 1) return '🥈 Silver!';
  if (idx === 2) return '🥉 Bronze!';
  if (idx >= 3) return '✅ Safe!';
  return 'Safe!';
}

// Returns a compact medal string like "🥇2 🥈1" or undefined if no medals
function formatStatsText(stats: PlayerStats | undefined): string | undefined {
  if (!stats) return undefined;
  const parts = [
    stats.gold > 0 ? `🥇${stats.gold}` : '',
    stats.silver > 0 ? `🥈${stats.silver}` : '',
    stats.bronze > 0 ? `🥉${stats.bronze}` : '',
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : undefined;
}

function getSourceStatusLabel(source: ReturnType<typeof getPlayerSource>, isEliminated: boolean, playerId: string, eliminated: string[]): string {
  if (source === 'palace-faceup') return 'Play from palace face-up cards';
  if (source === 'palace-facedown') return 'Play from palace face-down (blind)';
  if (isEliminated) return getRankLabel(playerId, eliminated);
  return 'No cards!';
}

export interface ChatEntry {
  text: string;
  msgId: number;
}

interface GameBoardProps {
  gameState: GameState;
  myPlayerId: string;
  onStateChange: (state: GameState) => void;
  isMultiplayer?: boolean;
  playerEmoji?: string; // Local player's chosen emoji (for multiplayer emoji sync)
  tutorialMode?: boolean; // When true, show step-by-step tutorial overlay
  chatMessages?: Record<string, ChatEntry>; // playerId → latest chat entry
  onSendChat?: (text: string) => void;
}

type DragState = 'idle' | 'dragging' | 'over-pile' | 'over-palace';
type Reveal = { card: Card; ok: boolean; nearMiss: boolean; key: number };

function handEpochKey(playerId: string) {
  return `palace-hand-epoch:${playerId}`;
}

export function GameBoard({ gameState, myPlayerId, onStateChange, isMultiplayer, playerEmoji, tutorialMode = false, chatMessages, onSendChat }: GameBoardProps) {
  const navigate = useNavigate();
  const [selectedCards, setSelectedCards] = useState<string[]>([]);
  const [error, setError] = useState<string>('');
  const [showLog, setShowLog] = useState(true);
  const [showHelp, setShowHelp] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  // Tutorial step: 0 = hidden, 1..N = active step
  const [tutorialStep, setTutorialStep] = useState<number>(() => tutorialMode ? 1 : 0);
  const logRef = useRef<HTMLDivElement>(null);
  const prevVersionRef = useRef(gameState.version);
  const prevNudgeCountRef = useRef(gameState.nudgeCount ?? 0);
  const [leaderboardPhase, setLeaderboardPhase] = useState<'game' | 'alltime'>('game');
  // Chat View (floating opponent overlay) — multiplayer only
  const [chatMode, setChatMode] = useState(false);
  const [chatAlign, setChatAlign] = useState<'right' | 'left'>('right');
  // In-game chat panel
  const [showChatPanel, setShowChatPanel] = useState(false);
  const [chatInputText, setChatInputText] = useState('');
  const { settings, setSetting } = useSettings();

  // Card table state
  const rootRef = useRef<HTMLDivElement>(null);
  const zoneRef = useRef<HTMLDivElement>(null);
  const fxRef = useRef<EffectsApi>(null);
  const [toolsEl, setToolsEl] = useState<HTMLDivElement | null>(null);
  const [rootW, setRootW] = useState(0);
  const [dragState, setDragState] = useState<DragState>('idle');
  const [shakeToken, setShakeToken] = useState(0);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [seatFx, setSeatFx] = useState<Record<string, SeatFx>>({});
  const [jolt, setJolt] = useState(false);
  const [sweepKey, setSweepKey] = useState(0);
  const [liveText, setLiveText] = useState('');
  const prevCurrentIdRef = useRef<string | undefined>(gameState.players[gameState.currentPlayerIndex]?.id);
  const prevEliminatedRef = useRef<string[]>(gameState.eliminated || []);
  const prevPileLenRef = useRef(gameState.pickupPile.length);
  const timersRef = useRef<number[]>([]);
  const [handEpoch, setHandEpoch] = useState(() => {
    try { return sessionStorage.getItem(handEpochKey(myPlayerId)) ?? 'e0'; } catch { return 'e0'; }
  });

  const sound = useCallback((name: TableSound) => {
    if (settings.soundEnabled) playTableSound(name);
  }, [settings.soundEnabled]);

  const later = useCallback((ms: number, fn: () => void) => {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
  }, []);
  useEffect(() => () => { timersRef.current.forEach(id => window.clearTimeout(id)); }, []);

  const flashSeat = useCallback((playerId: string | undefined, fx: SeatFx, ms = 900) => {
    if (!playerId) return;
    setSeatFx(prev => ({ ...prev, [playerId]: fx }));
    later(ms, () => setSeatFx(prev => (prev[playerId] === fx ? { ...prev, [playerId]: undefined } : prev)));
  }, [later]);

  const me = gameState.players.find(p => p.id === myPlayerId)!;
  const isMyTurn = gameState.players[gameState.currentPlayerIndex]?.id === myPlayerId;
  const currentPlayer = gameState.players[gameState.currentPlayerIndex];
  const source = me ? getPlayerSource(me, gameState.drawPile.length === 0) : 'hand';
  const isSetup = gameState.phase === 'setup';
  const isPlaying = gameState.phase === 'playing';
  const isFinished = gameState.phase === 'finished';
  const isEliminated = (gameState.eliminated || []).includes(myPlayerId);
  // During multiplayer setup, defer opponent status until local player finishes
  const deferredSetup = isMultiplayer && isSetup && me.setupPhase !== 'done';

  // Palace visibility logic
  const palaceHasCards = me.palace.some(s => s.faceUp !== null || s.faceDown !== null);
  const showPalace = isSetup || palaceHasCards;

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [gameState.log.length]);

  // Table width sets the size of the cards in your hand.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () => setRootW(root.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    return () => ro.disconnect();
  }, []);

  // A new deal starts a fresh arrangement of your hand (H5 keeps it for one game).
  useEffect(() => {
    if (!isSetup) return;
    const epoch = `e${Date.now()}`;
    try { sessionStorage.setItem(handEpochKey(myPlayerId), epoch); } catch { /* ignore */ }
    setHandEpoch(epoch);
  }, [isSetup, myPlayerId]);

  const fxOn = settings.particleEffects;
  const strong = fxOn && !settings.lightEffects;

  // Table effects for each move (E1–E10). Runs after paint so every seat and the pile can be found.
  useEffect(() => {
    if (gameState.version === prevVersionRef.current) return;
    prevVersionRef.current = gameState.version;
    const action = gameState.lastAction;
    const root = rootRef.current;
    const fx = fxRef.current;
    const prevCurrentId = prevCurrentIdRef.current;
    const prevPileLen = prevPileLenRef.current;
    prevCurrentIdRef.current = gameState.players[gameState.currentPlayerIndex]?.id;
    prevPileLenRef.current = gameState.pickupPile.length;
    if (!action || !root || !fx) return;

    const actor = gameState.players.find(p => p.id === action.playerId);
    const emoji = actor?.emoji || DEFAULT_EMOJI;
    const name = actor?.id === myPlayerId ? 'You' : actor?.name ?? '';
    const pileAt = anchorCenterIn(root, 'pile');
    const seatAt = (id?: string) => (id === myPlayerId
      ? anchorCenterIn(root, 'my-plaque') ?? anchorCenterIn(root, 'hand')
      : id ? anchorCenterIn(root, `seat:${id}`) : null);
    const actorAt = seatAt(action.playerId);
    const captionAt = pileAt ? { x: pileAt.x, y: pileAt.y + 86 } : null;
    const say = (text: string) => setLiveText(text);

    switch (action.type) {
      case 'slam': {
        // E1: the 10 drops, the table jolts, a shock ring, sparks and embers, the burn sweep and a wax seal.
        say(`${name} played a 10 and burned the pile`);
        later(420, () => {
          if (!pileAt) return;
          sound('slam');
          if (strong) { setJolt(true); later(450, () => setJolt(false)); }
          fx.ring(pileAt);
          fx.sparks(pileAt, 46);
          fx.embers(pileAt, 18);
          fx.seal(pileAt, emoji);
          if (captionAt) fx.caption(captionAt, 'Burned', 'red');
        });
        break;
      }
      case 'sparkle': {
        // E2: a glint, a shimmer ring and a loop arrow: play again.
        say(`${name} played a 2 and goes again`);
        later(380, () => {
          if (!pileAt) return;
          sound('chime');
          fx.ring(pileAt, 'blue');
          fx.glints(pileAt, 16, 70);
          fx.loop(pileAt);
          fx.emoji({ x: pileAt.x, y: pileAt.y - 40 }, emoji, 'pop');
          if (captionAt) fx.caption(captionAt, 'Go again', 'blue');
        });
        break;
      }
      case 'wipeout': {
        // E3 four of a kind, E4 steal: a light streak from the stealer, then the set shatters.
        const isSteal = !!prevCurrentId && prevCurrentId !== action.playerId;
        say(isSteal ? `${name} stole the turn with four of a kind` : `${name} made four of a kind and burned the pile`);
        if (isSteal && actorAt && pileAt) fx.streak(actorAt, pileAt);
        later(isSteal ? 380 : 420, () => {
          if (!pileAt) return;
          sound('shatter');
          later(60, () => sound('slam'));
          if (strong) { setJolt(true); later(450, () => setJolt(false)); }
          fx.ring(pileAt);
          fx.shards(pileAt, 36);
          fx.sparks(pileAt, 24, ['#e9d5ff', '#c4b5fd', '#ffd27a', '#ffffff'], 8);
          fx.emoji(pileAt, emoji, 'spin');
          if (captionAt) fx.caption(captionAt, isSteal ? 'Stolen' : 'Four of a kind', 'gold');
        });
        break;
      }
      case 'pickup': {
        // E5: the pile slides to the player, their seat dips, a puff of dust and a cluster of their emoji.
        const n = prevPileLen;
        say(`${name} picked up ${n} card${n === 1 ? '' : 's'}`);
        sound('whoosh');
        if (pileAt) fx.dust(pileAt, 14);
        flashSeat(action.playerId, 'dip', 800);
        if (actorAt) {
          [-26, 0, 26].forEach((dx, i) => later(250 + i * 90, () => fx.emoji({ x: actorAt.x + dx, y: actorAt.y + 6 }, emoji, 'tilt', { dx: dx * 0.4, rot: dx * 0.6 })));
        }
        if (captionAt && n > 0) fx.caption(captionAt, `${name} ${actor?.id === myPlayerId ? 'pick' : 'picks'} up ${n}`, 'red');
        break;
      }
      case 'palace-invalid': {
        // E6: the blind card flips over red and cracks, then the pile goes to that player.
        const card = action.cards?.[0];
        if (card) {
          const nearMiss = !!(action.topCard && Math.abs(cardValue(card.rank) - cardValue(action.topCard.rank)) === 1);
          setReveal({ card, ok: false, nearMiss, key: gameState.version });
          later(1500, () => setReveal(r => (r?.key === gameState.version ? null : r)));
          say(`${name} flipped ${getRankDisplay(card.rank)}, which can't be played, and picks up the pile`);
        }
        sound('flip');
        later(330, () => sound('thud'));
        later(1100, () => {
          sound('whoosh');
          if (pileAt) fx.dust(pileAt, 12);
          flashSeat(action.playerId, 'dip', 800);
        });
        if (captionAt) later(300, () => fx.caption(captionAt, `${name} ${actor?.id === myPlayerId ? 'pick' : 'picks'} up`, 'red'));
        break;
      }
      case 'one-card-palace': {
        // E8: the plaque pulses amber and their emoji hops.
        say(`${name} ${actor?.id === myPlayerId ? 'have' : 'has'} one card left`);
        sound('tick');
        flashSeat(action.playerId, 'amber', 2700);
        if (actorAt) fx.emoji({ x: actorAt.x, y: actorAt.y - 26 }, emoji, 'hop');
        if (captionAt) fx.caption(captionAt, 'One card left', 'gold');
        break;
      }
      case 'nudge': {
        // E12: the seat shakes, a quack, and a poke.
        const target = gameState.players[gameState.currentPlayerIndex];
        flashSeat(target?.id, 'shake', 520);
        const at = seatAt(target?.id);
        if (at) fx.emoji({ x: at.x - 30, y: at.y }, '👉', 'pop');
        break;
      }
    }

    // E7: a good blind flip turns green and chimes.
    if (action.type === 'play' && action.cards?.length === 1 && actor) {
      const blind = actor.hand.length === 0 && gameState.drawPile.length === 0 && actor.palace.every(s => !s.faceUp);
      if (blind) {
        const card = action.cards[0];
        setReveal({ card, ok: true, nearMiss: false, key: gameState.version });
        later(1300, () => setReveal(r => (r?.key === gameState.version ? null : r)));
        sound('flip');
        later(320, () => {
          sound('chime');
          if (pileAt) fx.sparks(pileAt, 18, ['#bbf7d0', '#86efac', '#ffffff'], 5);
          if (captionAt) fx.caption(captionAt, 'Safe', 'green');
        });
      }
    }

    // E9: someone finished: a burst of their emoji and a medal on their seat.
    const elim = gameState.eliminated || [];
    const prevElim = prevEliminatedRef.current;
    prevEliminatedRef.current = elim;
    elim.filter(id => !prevElim.includes(id)).forEach(id => {
      const p = gameState.players.find(pl => pl.id === id);
      const at = seatAt(id);
      later(500, () => {
        sound('chime');
        if (at) fx.emojiConfetti(at, p?.emoji || DEFAULT_EMOJI, 22);
      });
    });

    // E10: game over: a spotlight on the last player and confetti for the winner.
    if (gameState.phase === 'finished' && gameState.loser) {
      const loserAt = seatAt(gameState.loser);
      later(700, () => {
        if (loserAt) fx.spotlight(loserAt);
        const winner = elim[0] ? gameState.players.find(p => p.id === elim[0]) : null;
        const wAt = seatAt(winner?.id);
        if (wAt && winner) fx.emojiConfetti(wAt, winner.emoji || DEFAULT_EMOJI, 30);
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameState.version]);

  // Lift the game-over spotlight when a new game starts.
  useEffect(() => {
    if (!isFinished) fxRef.current?.spotlight(null);
  }, [isFinished]);

  // E13: emoji-only chat messages get tossed onto the felt as stickers.
  const seenChatRef = useRef<Record<string, number> | null>(null);
  useEffect(() => {
    if (!chatMessages) return;
    if (!seenChatRef.current) {
      // Messages already on screen when you join aren't tossed again.
      seenChatRef.current = Object.fromEntries(Object.entries(chatMessages).map(([pid, e]) => [pid, e.msgId]));
      return;
    }
    const seen = seenChatRef.current;
    const root = rootRef.current;
    const fx = fxRef.current;
    for (const [pid, entry] of Object.entries(chatMessages)) {
      if (seen[pid] === entry.msgId) continue;
      seen[pid] = entry.msgId;
      if (!root || !fx || !isEmojiOnly(entry.text)) continue;
      const from = pid === myPlayerId ? anchorCenterIn(root, 'my-plaque') : anchorCenterIn(root, `seat:${pid}`);
      const pile = anchorCenterIn(root, 'pile');
      if (!from || !pile) continue;
      const r = seeded(`${pid}-${entry.msgId}`);
      const to = { x: pile.x + (r() * 2 - 1) * 150, y: clamp(pile.y + (r() * 2 - 1) * 70, 60, root.clientHeight - 60) };
      fx.sticker(from, to, entry.text.trim());
      sound('pop');
    }
  }, [chatMessages, myPlayerId, sound]);

  // Only clear selections when it's not setup phase in multiplayer, or when the turn changes
  useEffect(() => {
    if (isMultiplayer && isSetup) return; // Don't clear during multiplayer setup
    if (gameState.lastAction?.type === 'nudge') return; // Don't clear on nudge
    setSelectedCards([]);
    setError('');
  }, [gameState.version]);

  // Sync local player emoji to game state when game starts playing or emoji preference changes.
  // me.emoji in deps allows retry if a multiplayer conflict reset the emoji.
  useEffect(() => {
    if (!isPlaying || !me) return;
    const emoji = playerEmoji || DEFAULT_EMOJI;
    if (me.emoji !== emoji) {
      onStateChange(setPlayerEmoji(gameState, myPlayerId, emoji));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, playerEmoji, me?.emoji]);

  // Play quack when current player receives a nudge
  useEffect(() => {
    const newNudgeCount = gameState.nudgeCount ?? 0;
    if (newNudgeCount > prevNudgeCountRef.current && isMyTurn && isPlaying) {
      sound('quack');
    }
    prevNudgeCountRef.current = newNudgeCount;
  }, [gameState.nudgeCount, gameState.version, isMyTurn, isPlaying, sound]);

  // E11: when your turn starts, a light sweeps around your seat (Turn Light setting) and a soft tick.
  useEffect(() => {
    if (!isMyTurn || !isPlaying) return;
    sound('tick');
    if (settings.turnHighlight) setSweepKey(k => k + 1);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMyTurn, isPlaying]);

  // AI turns for robot mode
  useEffect(() => {
    if (isMultiplayer || !isPlaying) return;
    // A counter is a race: while you decide whether to counter, the robot holding the
    // draw bonus can make its move first, which closes the window and keeps the game going.
    if (isMyTurn && gameState.pendingCounter?.type === 'drawBonus') {
      const bonusId = gameState.pendingCounter.bonusPlayerId;
      if (bonusId === myPlayerId) return;
      const bonusBot = gameState.players.find(p => p.id === bonusId);
      const prof = bonusBot ? getBotProfile(bonusBot.name) : undefined;
      // A little extra time so you get a fair shot at the counter.
      const wait = (prof ? getRandomBotDelay(prof) : 1200) + 1500;
      const t = setTimeout(() => {
        try { onStateChange(aiDrawBonusMove(gameState, bonusId)); } catch (e) { console.log('AI error:', e); }
      }, wait);
      return () => clearTimeout(t);
    }
    if (isMyTurn) return;

    // Get current player's bot profile for variable timing
    const currentPlayer = gameState.players[gameState.currentPlayerIndex];
    const botProfile = getBotProfile(currentPlayer.name);
    const thinkDelay = botProfile
      ? getRandomBotDelay(botProfile)
      : Math.floor(800 + Math.random() * 800); // fallback: 800–1600ms random
    // M8: bots wait for the last move to land (longer after a burn or a pickup).
    const busy = ['slam', 'wipeout', 'pickup', 'palace-invalid'].includes(gameState.lastAction?.type ?? '') ? 1300 : 650;
    const aiDelay = Math.max(thinkDelay, busy);

    const timer = setTimeout(() => {
      try {
        if (gameState.pendingCounter) {
          // Profile of the player who needs to handle the counter
          const counterPlayer = gameState.players[gameState.currentPlayerIndex];
          const counterProfile = getBotProfile(counterPlayer.name);
          const newState = aiHandleCounter(gameState, counterProfile, gameState.pendingCounter.bonusPlayerId !== myPlayerId);
          onStateChange(newState);
          return;
        }
        const stealState = checkAISteal(gameState);
        if (stealState) { onStateChange(stealState); return; }
        const newState = aiPlayTurn(gameState, botProfile);
        onStateChange(newState);
      } catch (e) { console.log('AI error:', e); }
    }, aiDelay);
    return () => clearTimeout(timer);
  }, [gameState.version, isMyTurn, isPlaying, isMultiplayer]);

  // AI setup for robot mode
  useEffect(() => {
    if (isMultiplayer || !isSetup) return;
    const timer = setTimeout(() => {
      let s = deepClone(gameState);
      for (const p of s.players) {
        if (p.id === myPlayerId) continue;
        if (p.setupPhase !== 'done') {
          const p2Profile = getBotProfile(p.name);
          s = aiSetup(s, p.id, p2Profile);
        }
      }
      if (s.version !== gameState.version) onStateChange(s);
    }, 800);
    return () => clearTimeout(timer);
  }, [gameState.version, isSetup, isMultiplayer]);

  const account = usePalaceAccount();
  // Inject local player's stats into game state so opponents can see them (once on start)
  const statsInjectedRef = useRef(false);
  useEffect(() => {
    if (statsInjectedRef.current || !me || !account.ready) return;
    if (me.stats) { statsInjectedRef.current = true; return; } // already set
    const localStats = account.profile?.username ? account.profile.stats : loadLocalStats();
    statsInjectedRef.current = true;
    onStateChange(setPlayerStats(gameState, myPlayerId, localStats));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameState.version, account.ready, account.profile?.username]);

  // Save updated rankings to localStorage when game ends
  const ranksSavedRef = useRef(false);
  useEffect(() => {
    if (!isFinished || ranksSavedRef.current || !gameState.loser || !account.ready || (account.identity && !account.profile)) return;
    ranksSavedRef.current = true;
    const ranked = computeGameRankings(gameState);
    const myRankIndex = ranked.indexOf(myPlayerId);
    if (myRankIndex === -1) return;
    const myRank = myRankIndex + 1; // 1-based
    const totalPlayers = gameState.players.length;
    const signed = Boolean(account.profile?.username && gameState.roundId);
    const prevStats = signed ? account.profile!.stats : loadLocalStats();
    const newStats: PlayerStats = { ...prevStats, gamesPlayed: prevStats.gamesPlayed + 1 };
    if (myRank === 1) newStats.gold++;
    else if (myRank === 2) newStats.silver++;
    else if (myRank === 3 && totalPlayers >= 4) newStats.bronze++;
    else if (myRank === totalPlayers) newStats.losses++;
    if (signed) {
      account.recordRound(gameState.roundId!, {
        gamesPlayed: 1, gold: newStats.gold-prevStats.gold, silver: newStats.silver-prevStats.silver,
        bronze: newStats.bronze-prevStats.bronze, losses: newStats.losses-prevStats.losses,
      });
    } else saveLocalStats(newStats);
    // After a first finished game, the hint bar is off by default (unless the player chose it).
    if (!settings.roundPlayed) setSetting('roundPlayed', true);
    // Push updated stats back into game state so opponents see updated counts
    onStateChange(setPlayerStats(gameState, myPlayerId, newStats));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFinished, gameState.loser, account.ready, account.profile?.username]);

  // Reset one-shot refs when a new game starts (rematch)
  useEffect(() => {
    if (isSetup) {
      ranksSavedRef.current = false;
      statsInjectedRef.current = false;
      setLeaderboardPhase('game');
    }
  }, [isSetup]);

  const handleNudge = () => {
    sound('quack');
    const newState = nudgeCurrentPlayer(gameState);
    onStateChange(newState);
  };
  void handleNudge;

  const toggleCard = (cardId: string) => {
    setError('');
    if (isSetup) {
      const maxSelect = me.setupPhase === 'select-facedown' ? 3 : me.setupPhase === 'select-faceup' ? 3 : 0;
      setSelectedCards(prev => {
        if (prev.includes(cardId)) return prev.filter(id => id !== cardId);
        if (prev.length >= maxSelect) return prev;
        return [...prev, cardId];
      });
      return;
    }
    setSelectedCards(prev => {
      if (prev.includes(cardId)) return prev.filter(id => id !== cardId);
      const allCards = source === 'hand' ? me.hand : me.palace.filter(s => s.faceUp).map(s => s.faceUp!);
      const newCard = allCards.find(c => c.id === cardId);
      if (prev.length > 0 && newCard) {
        const existingCard = allCards.find(c => c.id === prev[0]);
        if (existingCard && existingCard.rank !== newCard.rank) return [cardId];
      }
      return [...prev, cardId];
    });
  };

  const handleConfirmSetup = () => {
    try {
      if (me.setupPhase === 'select-facedown') {
        if (selectedCards.length !== 3) { setError('Select exactly 3 cards'); return; }
        const newState = selectFaceDownCards(gameState, myPlayerId, selectedCards);
        setSelectedCards([]);
        sound('snap');
        onStateChange(newState);
      } else if (me.setupPhase === 'select-faceup') {
        if (selectedCards.length !== 3) { setError('Select exactly 3 cards'); return; }
        const newState = selectFaceUpCards(gameState, myPlayerId, selectedCards);
        setSelectedCards([]);
        sound('snap');
        onStateChange(newState);
      }
    } catch (e: any) { setError(e.message); }
  };

  /** Play these cards on the pile; a refused play shakes the pile (H4). */
  const playIds = (ids: string[]): DropResult => {
    try {
      if (ids.length === 0) { setError('Select cards to play'); return 'invalid'; }
      if (!((isMyTurn || hasDrawBonus) && isPlaying && !isEliminated)) {
        throw new Error(isPlaying ? "It isn't your turn yet" : 'The game is not in play');
      }
      let newState: GameState;
      if (hasPendingCounter) {
        newState = playCounter(gameState, myPlayerId, ids);
      } else if (hasDrawBonus) {
        newState = playDrawBonus(gameState, myPlayerId, ids);
      } else if (gameState.waitingForBonus) {
        newState = playBonusAction(gameState, myPlayerId, ids);
      } else {
        newState = playCards(gameState, myPlayerId, ids);
      }
      setSelectedCards([]);
      onStateChange(newState);
      return 'played';
    } catch (e: any) {
      setError(e.message);
      setShakeToken(t => t + 1);
      sound('thud');
      return 'invalid';
    }
  };

  const handlePlay = () => { playIds(selectedCards); };

  // Palace cards can be dragged onto the pile, like hand cards (a tap still plays or selects them).
  const [palaceDragging, setPalaceDragging] = useState(false);
  const overPile = (clientX: number, clientY: number) => {
    const pile = anchorEl(rootRef.current, 'pile-drop');
    if (!pile) return false;
    const r = pile.getBoundingClientRect();
    const pad = 26;
    return clientX > r.left - pad && clientX < r.right + pad && clientY > r.top - pad && clientY < r.bottom + pad;
  };
  const palaceDrag: PalaceDragHandlers = {
    onStart: () => { setPalaceDragging(true); setDragState('dragging'); sound('slide'); },
    onMove: (x, y) => setDragState(overPile(x, y) ? 'over-pile' : 'dragging'),
    onDrop: (target, x, y, rect) => {
      setPalaceDragging(false);
      setDragState('idle');
      if (!overPile(x, y)) return false;
      // Remember where the card was let go, so it lands on the pile from there.
      const root = rootRef.current?.getBoundingClientRect();
      if (root) handPositions.set(target.card.id, { x: rect.left + rect.width / 2 - root.left, y: rect.top + rect.height / 2 - root.top, t: Date.now() });
      if (target.kind === 'facedown') { handleFaceDownPlay(target.slot); return true; }
      const id = target.card.id;
      const ids = selectedCards.includes(id) ? selectedCards : [id];
      return playIds(ids) === 'played';
    },
  };

  // Picking up is only allowed when the pile has cards and you have no legal play.
  const canPickUp = isPlaying && canPickUpPile(gameState, myPlayerId);

  const handlePickup = () => {
    try {
      const newState = pickupPile(gameState, myPlayerId);
      setSelectedCards([]);
      onStateChange(newState);
    } catch (e: any) { setError(e.message); }
  };

  const handleSkipBonus = () => {
    try {
      onStateChange(skipDrawBonus(gameState, myPlayerId));
    } catch (e: any) { setError(e.message); }
  };

  const handleFaceDownPlay = (slotIndex: number) => {
    try {
      const card = me.palace[slotIndex].faceDown;
      if (!card) return;
      let newState: GameState;
      if (hasPendingCounter) {
        newState = playCounter(gameState, myPlayerId, [card.id]);
      } else if (gameState.waitingForBonus) {
        newState = playBonusAction(gameState, myPlayerId, [card.id]);
      } else {
        newState = playCards(gameState, myPlayerId, [card.id]);
      }
      onStateChange(newState);
    } catch (e: any) { setError(e.message); }
  };

  const handleSteal = () => {
    try {
      const stealCards = canStealTurn(gameState, myPlayerId);
      if (!stealCards) { setError("Can't steal"); return; }
      const newState = stealTurn(gameState, myPlayerId, stealCards.map(c => c.id));
      onStateChange(newState);
    } catch (e: any) { setError(e.message); }
  };

  const isHost = myPlayerId === 'player-0';
  const hasRequestedNewGame = (gameState.newGameRequested || []).includes(myPlayerId);

  const handleNewGame = () => {
    try {
      const newState = resetGame(gameState);
      onStateChange(newState);
    } catch (e: any) { setError(e.message); }
  };

  const handleRequestNewGame = () => {
    try {
      const newState = requestNewGame(gameState, myPlayerId);
      onStateChange(newState);
    } catch (e: any) { setError(e.message); }
  };

  const myStealCards = isPlaying && !isMyTurn ? canStealTurn(gameState, myPlayerId) : null;
  const hasDrawBonus = !!(gameState.drawBonus && gameState.drawBonus.playerId === myPlayerId);
  // Allow play when it's our turn OR when we have an active draw bonus (simultaneous action window)
  const canPlay = (isMyTurn || hasDrawBonus) && isPlaying && !isEliminated;
  const hasPendingCounter = !!(gameState.pendingCounter && isMyTurn);
  const counterPlayableCardIds = hasPendingCounter
    ? getCounterPlayableCards(gameState, myPlayerId).map(c => c.id)
    : [];
  const drawBonusRank = hasDrawBonus && gameState.pickupPile.length > 0
    ? gameState.pickupPile[gameState.pickupPile.length - 1].rank
    : null;
  const playableCardIds = canPlay
    ? (hasPendingCounter
      ? counterPlayableCardIds
      : hasDrawBonus && drawBonusRank !== null
        ? me.hand.filter(c => c.rank === drawBonusRank).map(c => c.id)
        : (gameState.waitingForBonus
          ? getBonusPlayableCards(gameState, myPlayerId)
          : getPlayableCards(gameState, myPlayerId)
        ).map(c => c.id)
    )
    : [];

  const myPlayerIndex = gameState.players.findIndex(p => p.id === myPlayerId);
  const totalPlayers = gameState.players.length;
  // Keep seat positions tied to the viewer's place in the original turn order.
  const opponents = [
    ...gameState.players.slice(myPlayerIndex + 1),
    ...gameState.players.slice(0, myPlayerIndex),
  ];

  // Chat View: the active opponent whose turn it is (skip local player)
  const chatOpponent = isPlaying
    ? (currentPlayer && currentPlayer.id !== myPlayerId
        ? currentPlayer
        : opponents[opponents.length - 1] ?? null)
    : null;
  // The player who acted just before the current player (for "last played" info below chat view)
  const prevPlayerIndex = (gameState.currentPlayerIndex - 1 + totalPlayers) % totalPlayers;
  const lastActionPlayerId = gameState.lastAction?.playerId;
  const lastPlayedPlayer =
    lastActionPlayerId != null
      ? gameState.players.find(p => p.id === lastActionPlayerId) ??
        (totalPlayers > 1 ? gameState.players[prevPlayerIndex] : null)
      : (totalPlayers > 1 ? gameState.players[prevPlayerIndex] : null);
  // Whether the chat opponent is playing from their palace (hand empty + draw pile empty)
  const chatOpponentInPalace = chatOpponent
    ? chatOpponent.hand.length === 0 && gameState.drawPile.length === 0
    : false;

  // Your hand on the table (H1): the 9 setup cards while choosing your palace, then your hand.
  const choosingPalace = isSetup && (me.setupPhase === 'select-facedown' || me.setupPhase === 'select-faceup');
  const handCards = choosingPalace ? me.setupCards : me.hand;
  const handFaceDown = isSetup && me.setupPhase === 'select-facedown';
  const handCw = Math.round(clamp(rootW * 0.15, 54, 80));
  const zoneHeight = handCards.length > 0 ? Math.round(handCw * 1.4 + 30) : 0;
  const handKey = choosingPalace ? `setup:${me.setupPhase}:${handEpoch}` : `palace-hand:${myPlayerId}:${handEpoch}`;
  const setupSlotAnchors = choosingPalace
    ? [0, 1, 2].map(i => `my-palace-${me.setupPhase === 'select-facedown' ? 'fd' : 'fu'}-${i}`)
    : undefined;
  const spawnFrom: 'deck' | 'pile' = gameState.lastAction?.playerId === myPlayerId
    && (gameState.lastAction?.type === 'pickup' || gameState.lastAction?.type === 'palace-invalid') ? 'pile' : 'deck';
  const myTurnLit = (isMyTurn || hasDrawBonus) && isPlaying;

  // F1: one plain hint on a brass plate just above your name, in place of the old status pill.
  const topCard = gameState.pickupPile[gameState.pickupPile.length - 1];
  const hint: TableHint | null = (() => {
    if (isFinished) return null;
    if (isSetup) {
      if (me.setupPhase === 'select-facedown') return { text: `Pick 3 hidden cards for your palace (${selectedCards.length}/3)`, tone: 'turn' };
      if (me.setupPhase === 'select-faceup') return { text: `Pick 3 cards to show face-up (${selectedCards.length}/3)`, tone: 'turn' };
      return { text: 'Waiting for everyone to set up', tone: 'wait' };
    }
    if (isEliminated) return { text: "You're out safe. Enjoy the show", tone: 'good' };
    if (hasPendingCounter) {
      // A counter is a race with the bonus player; if they move first, it's just your turn.
      const bonusName = gameState.players.find(p => p.id === gameState.pendingCounter!.bonusPlayerId)?.name ?? 'them';
      return canPickUp
        ? { text: `No counter: pick up, or wait for ${bonusName}`, tone: 'warn' }
        : { text: `Counter now, or wait for ${bonusName}`, tone: 'warn' };
    }
    if (hasDrawBonus && drawBonusRank !== null) return { text: `Bonus: play your ${getRankDisplay(drawBonusRank)}s or skip`, tone: 'warn' };
    if (isMyTurn) {
      if (gameState.waitingForBonus) {
        return { text: gameState.waitingForBonus.type === '2' ? 'Go again: play any card' : 'Fresh pile: play any card', tone: 'turn' };
      }
      if (source === 'palace-facedown') return { text: 'Flip one of your hidden palace cards', tone: 'turn' };
      if (playableCardIds.length === 0) {
        const n = gameState.pickupPile.length;
        return { text: `No play: pick up ${n} card${n === 1 ? '' : 's'}`, tone: 'bad' };
      }
      if (!topCard || topCard.rank === 2) return { text: 'Your turn: play any card', tone: 'turn' };
      if (topCard.rank === 7) return { text: 'Your turn: play 7 or lower', tone: 'turn' };
      return { text: `Your turn: play ${getRankDisplay(topCard.rank)} or higher`, tone: 'turn' };
    }
    if (gameState.pendingCounter) {
      const bonusName = gameState.players.find(p => p.id === gameState.pendingCounter!.bonusPlayerId)?.name;
      return { text: `${currentPlayer?.name} may counter ${bonusName}`, tone: 'wait' };
    }
    return { text: `${currentPlayer?.name} is playing`, tone: 'wait' };
  })();

  // Tutorial handlers
  const totalTutorialSteps = TUTORIAL_STEPS.length;
  const handleTutorialNext = () => {
    if (tutorialStep >= totalTutorialSteps) {
      // Tutorial complete
      try { localStorage.setItem(TUTORIAL_SEEN_KEY, 'true'); } catch { /* ignore */ }
      setTutorialStep(0);
    } else {
      setTutorialStep(s => s + 1);
    }
  };
  const handleTutorialSkip = () => {
    // Skip/dismiss mid-tutorial also marks as seen
    try { localStorage.setItem(TUTORIAL_SEEN_KEY, 'true'); } catch { /* ignore */ }
    setTutorialStep(0);
  };

  return (
    <MotionConfig reducedMotion="user">
    <div
      ref={rootRef}
      className={`game-table relative flex min-h-full flex-col text-white${settings.tableTilt ? ' table-tilt' : ''}${jolt ? ' is-jolt' : ''}`}
      data-felt={settings.feltColor}
      data-dragging={dragState !== 'idle' ? 'true' : undefined}
    >
      <div className="table-content">
      {/* Chat View — floating opponent overlay */}
      {isPlaying && chatMode && chatOpponent && (
        <div
          className={`absolute z-20 top-2 ${chatAlign === 'right' ? 'right-2' : 'left-2'} min-w-36 w-44 bg-black/75 border border-white/20 rounded-xl shadow-xl backdrop-blur-sm pointer-events-auto`}
          style={{ maxWidth: 'calc(50% - 1rem)' }}
        >
          {/* Opponent info */}
          <div className="relative flex items-center gap-1.5 px-2 pt-2 pb-1">
            {isMultiplayer && chatMessages?.[chatOpponent.id] && (
              <ChatBubble
                text={chatMessages[chatOpponent.id].text}
                msgId={chatMessages[chatOpponent.id].msgId}
              />
            )}
            <span className="text-base leading-none">{chatOpponent.emoji || DEFAULT_EMOJI}</span>
            <span className={`text-[10px] font-bold truncate flex-1 ${
              (gameState.eliminated || []).includes(chatOpponent.id) ? 'text-green-300' :
              currentPlayer?.id === chatOpponent.id ? 'text-yellow-300' : 'text-white'
            }`}>
              {chatOpponent.name}
              {currentPlayer?.id === chatOpponent.id ? ' ⭐' : ''}
              {(gameState.eliminated || []).includes(chatOpponent.id) ? ' ✅' : ''}
            </span>
          </div>

          {/* Palace (only when in palace phase) or hand count */}
          <div className="px-2 py-px">
            {chatOpponentInPalace ? (
              <PalaceDisplay palace={chatOpponent.palace} mini showRotation />
            ) : (
              <span className="bg-white/20 text-green-100 px-1.5 py-0.5 rounded-full text-[9px] font-medium">
                Hand: {chatOpponent.hand.length}
              </span>
            )}
          </div>

          {/* Last played info + align toggle */}
          <div className="border-t border-white/10 px-2 py-1">
            <div className="flex items-center justify-between">
              {lastPlayedPlayer && lastPlayedPlayer.id !== myPlayerId ? (
                <span className="text-[8px] text-green-400 leading-tight">Last played:</span>
              ) : (
                <span />
              )}
              <button
                onClick={() => setChatAlign(a => a === 'right' ? 'left' : 'right')}
                className="w-5 h-5 flex items-center justify-center rounded bg-white/10 hover:bg-white/20 active:scale-90 transition-all shrink-0"
                title={`Move to ${chatAlign === 'right' ? 'left' : 'right'}`}
              >
                {chatAlign === 'right'
                  ? <AlignLeft className="w-3 h-3 text-green-300" />
                  : <AlignRight className="w-3 h-3 text-green-300" />
                }
              </button>
            </div>
            {lastPlayedPlayer && lastPlayedPlayer.id !== myPlayerId && (() => {
              const lastPlayedStatsText = formatStatsText(lastPlayedPlayer.stats);
              return (
                <>
                  <div className="flex items-center gap-1 mt-0.5">
                    <span className="text-[11px]">{lastPlayedPlayer.emoji || DEFAULT_EMOJI}</span>
                    <span className="text-[9px] text-white font-medium truncate">{lastPlayedPlayer.name}</span>
                  </div>
                  {lastPlayedStatsText && (
                    <div className="text-[8px] text-yellow-300 mt-0.5">{lastPlayedStatsText}</div>
                  )}
                </>
              );
            })()}
          </div>

          {/* Eliminated players */}
          {(gameState.eliminated || []).length > 0 && (
            <div className="border-t border-white/10 px-2 py-1">
              <span className="text-[8px] text-green-400 leading-tight">Eliminated:</span>
              {(gameState.eliminated || []).map((pid) => {
                const ep = gameState.players.find(p => p.id === pid);
                if (!ep) return null;
                return (
                  <div key={pid} className="flex items-center gap-1 mt-0.5">
                    <span className="text-[11px]">{ep.emoji || DEFAULT_EMOJI}</span>
                    <span className="text-[9px] text-white font-medium truncate flex-1">{ep.name}</span>
                    <span className="text-[8px] text-yellow-300 shrink-0">{getRankLabel(pid, gameState.eliminated)}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {!chatMode && opponents.length > 0 && (
        <OpponentArc
          opponents={opponents}
          currentPlayerId={isPlaying ? currentPlayer?.id : undefined}
          thinkingId={isPlaying && !isMultiplayer && !isMyTurn ? currentPlayer?.id : undefined}
          isSetup={isSetup}
          eliminated={gameState.eliminated}
          deferredSetup={deferredSetup}
          chatMessages={chatMessages}
          seatFx={seatFx}
        />
      )}

      {/* The middle of the table: deck, pile and burn pile */}
      <div className={`relative flex-1 flex flex-col items-center ${chatMode ? 'justify-end' : 'justify-center'} gap-2 px-3 py-3 shrink-0 overflow-visible`}>
        <TableCenter
          rootRef={rootRef}
          state={gameState}
          myPlayerId={myPlayerId}
          dropState={dragState}
          shakeToken={shakeToken}
          canDrop={canPlay}
          reveal={reveal}
          sound={sound}
        />

        {isFinished && (
          <motion.div
            className="w-full"
            initial={{ y: 60, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 180, damping: 22, delay: 0.9 }}
          >
            <GameEndLeaderboard
              gameState={gameState}
              myPlayerId={myPlayerId}
              phase={leaderboardPhase}
              onNext={() => setLeaderboardPhase('alltime')}
              onHome={() => navigate('/')}
            />
          </motion.div>
        )}

        {/* Action Log (debug mode only) */}
        {settings.debugMode && (
          <div className="w-full max-w-sm">
            <button
              onClick={() => setShowLog(!showLog)}
              className="text-[9px] text-green-400 hover:text-green-300 mb-0.5"
            >
              {showLog ? 'Hide Log ▲' : 'Show Log ▼'}
            </button>
            {showLog && (
              <div
                ref={logRef}
                className="w-full max-h-20 overflow-y-auto bg-black/30 rounded-lg p-2 text-[10px] leading-tight space-y-0.5"
              >
                {gameState.log.slice(-10).map((msg, i) => (
                  <div key={i} className="text-green-200">{msg}</div>
                ))}
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="text-red-200 text-xs bg-red-950/70 border border-red-400/40 px-3 py-1 rounded-lg" role="alert">{error}</div>
        )}
      </div>

      {/* Toolbar: chat, help, settings and the opponent view */}
      <div className="relative z-[3] flex justify-end items-center gap-1.5 px-3 py-1 shrink-0">
        {isMultiplayer && onSendChat && (
          <button
            onClick={() => setShowChatPanel(v => !v)}
            title="Chat"
            aria-label="Chat"
            aria-pressed={showChatPanel}
            className="table-tool"
          >
            <MessageCircle className="w-4 h-4" />
          </button>
        )}
        <button onClick={() => setShowHelp(true)} title="How to Play" aria-label="How to play" className="table-tool">
          <HelpCircle className="w-4 h-4" />
        </button>
        <button onClick={() => setShowSettings(true)} title="Settings" aria-label="Settings" className="table-tool">
          <Settings className="w-4 h-4" />
        </button>
        {isPlaying && (
          <button
            onClick={() => setChatMode(v => !v)}
            title={chatMode ? 'Hide opponent view' : 'Show opponent view'}
            aria-label={chatMode ? 'Hide opponent view' : 'Show opponent view'}
            aria-pressed={chatMode}
            className="table-tool"
          >
            <Video className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* In-game chat panel — multiplayer only */}
      <AnimatePresence>
        {isMultiplayer && isPlaying && showChatPanel && onSendChat && (
          <motion.div
            key="chat-panel"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.15 }}
            className="relative z-[2] shrink-0 px-3 pb-2"
          >
            <div className="bg-black/60 border border-white/15 rounded-xl p-2.5 space-y-2 backdrop-blur-sm">
              {/* Preset options */}
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  'Wahhh!',
                  'Rude!',
                  'Karma!',
                  'Who tf?',
                  'Womp Womppp',
                  'Seriously??',
                ].map(preset => (
                  <button
                    key={preset}
                    onClick={() => {
                      onSendChat(preset);
                      setShowChatPanel(false);
                    }}
                    className="px-1.5 py-1 bg-white/10 hover:bg-white/20 active:scale-95 rounded-lg text-[10px] text-white transition-all text-center leading-tight"
                  >
                    {preset}
                  </button>
                ))}
              </div>
              {/* Emoji quick-picks */}
              <div className="flex gap-1.5 justify-center">
                {['😲', '🙀', '💀', '👑', '👀', '⁉️', '❤️'].map(emoji => (
                  <button
                    key={emoji}
                    onClick={() => {
                      onSendChat(emoji);
                      setShowChatPanel(false);
                    }}
                    className="w-8 h-8 flex items-center justify-center bg-white/10 hover:bg-white/20 active:scale-95 rounded-lg text-base transition-all"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
              {/* Custom text input */}
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={chatInputText}
                  onChange={e => setChatInputText(e.target.value.slice(0, 45))}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && chatInputText.trim()) {
                      onSendChat(chatInputText.trim());
                      setChatInputText('');
                      setShowChatPanel(false);
                    }
                  }}
                  placeholder="Say something… (45 chars)"
                  maxLength={45}
                  className="flex-1 bg-white/10 border border-white/20 rounded-lg px-2 py-1 text-[11px] text-white placeholder-white/40 outline-none focus:border-white/40"
                />
                <button
                  disabled={!chatInputText.trim()}
                  onClick={() => {
                    if (chatInputText.trim()) {
                      onSendChat(chatInputText.trim());
                      setChatInputText('');
                      setShowChatPanel(false);
                    }
                  }}
                  className="px-2.5 py-1 bg-blue-500 hover:bg-blue-400 disabled:opacity-40 active:scale-95 rounded-lg text-[11px] text-white font-bold transition-all shrink-0"
                >
                  Send
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Your seat: plaque, palace on the felt, then your hand (H1–H11) */}
      <div
        className={`local-table-seat relative ${palaceDragging ? 'z-[5]' : 'z-[1]'} shrink-0 px-2 pt-2 flex flex-col gap-1.5 overflow-visible${myTurnLit ? ' is-turn' : ''}`}
        data-fx={seatFx[myPlayerId]}
      >
        {sweepKey > 0 && myTurnLit && <span key={sweepKey} className="seat-sweep" aria-hidden="true" />}
        {hint && settings.hintBar && (
          <div className="relative z-[2] flex justify-center px-2">
            <div className="table-hint" data-tone={hint.tone} aria-live="polite">{hint.text}</div>
          </div>
        )}
        <div className="relative flex justify-center">
          <div className="seat-plaque my-plaque" data-anchor="my-plaque">
            {isMultiplayer && chatMessages?.[myPlayerId] && (
              <ChatBubble text={chatMessages[myPlayerId].text} msgId={chatMessages[myPlayerId].msgId} position="above" />
            )}
            <span className="seat-plaque-emoji" aria-hidden="true"><SeatFace image={me.image} emoji={me.emoji || playerEmoji || DEFAULT_EMOJI} /></span>
            <span className="truncate">{me.name}</span>
            {formatStatsText(me.stats) && <span className="text-[10px] text-amber-900/80">{formatStatsText(me.stats)}</span>}
          </div>
        </div>

        {showPalace && (
          <div
            className={`my-palace-plane palace-drop relative z-[3] flex justify-center overflow-visible pt-1${dragState === 'over-palace' ? ' is-active' : ''}`}
            data-drop={choosingPalace ? 'palace' : undefined}
            data-anchor="my-palace"
          >
            <PalaceDisplay
              palace={me.palace}
              isCurrentPlayer={canPlay}
              canPlayFaceUp={source === 'palace-faceup'}
              canPlayFaceDown={source === 'palace-facedown'}
              selectedCards={selectedCards}
              onCardClick={(card) => toggleCard(card.id)}
              onFaceDownClick={handleFaceDownPlay}
              size="small"
              centered
              showRotation
              showEmptySlots={isSetup}
              anchorPrefix="my-palace"
              drag={canPlay && (source === 'palace-faceup' || source === 'palace-facedown') ? palaceDrag : undefined}
              playableCardIds={source === 'palace-faceup' ? playableCardIds : undefined}
              isGameOver={isFinished}
            />
          </div>
        )}

        {/* Reveal remaining face-down palace cards when game ends */}
        {isFinished && me.palace.some(s => s.faceDown !== null) && (
          <div className="flex justify-center">
            <button
              onClick={() => { sound('flip'); onStateChange(revealFaceDownCards(gameState, myPlayerId)); }}
              className="table-action table-action--ghost"
            >
              Reveal my hidden cards
            </button>
          </div>
        )}

        {isPlaying && source !== 'hand' && me.hand.length === 0 && (
          <span className="text-center text-amber-100/80 text-xs italic">
            {getSourceStatusLabel(source, isEliminated, myPlayerId, gameState.eliminated || [])}
          </span>
        )}

        {/* The hand zone reserves room for the fan; the cards themselves live in the table layer. */}
        <div
          ref={zoneRef}
          className={`hand-zone${dragState === 'dragging' ? ' is-drop-over' : ''}`}
          data-anchor="hand"
          data-drop="hand"
          style={{ height: zoneHeight }}
          aria-label={handCards.length ? `Your hand, ${handCards.length} cards. Use arrow keys to move between cards, Enter to select, P to play, Shift and arrows to reorder.` : undefined}
          role={handCards.length ? 'group' : undefined}
        />
        <div ref={setToolsEl} className="flex justify-center min-h-0" />

        {/* Action chips (F2) */}
        {isPlaying && !isFinished && !isEliminated && (
          <div className="flex flex-wrap gap-2 justify-center">
            {canPlay && (
              <>
                <button
                  onClick={handlePlay}
                  disabled={selectedCards.length === 0}
                  className="table-action table-action--gold"
                >
                  {selectedCards.length > 1 ? `Play ${selectedCards.length}` : 'Play'}
                </button>
                {hasPendingCounter && gameState.pendingCounter?.type === 'drawBonus' && canPickUp && (
                  <button onClick={handlePickup} className="table-action table-action--red">
                    Pick up {gameState.pickupPile.length}
                  </button>
                )}
                {hasDrawBonus && !hasPendingCounter && (
                  <button onClick={handleSkipBonus} className="table-action table-action--ghost">
                    Skip
                  </button>
                )}
                {!gameState.waitingForBonus && !hasDrawBonus && !hasPendingCounter && canPickUp && (
                  <button
                    onClick={handlePickup}
                    className="table-action table-action--red"
                  >
                    Pick up {gameState.pickupPile.length}
                  </button>
                )}
              </>
            )}
            {myStealCards && (
              <button onClick={handleSteal} className="table-action table-action--purple">
                Steal with four of a kind
              </button>
            )}
          </div>
        )}

        {/* New Game buttons - multiplayer, shown when game is finished */}
        {isFinished && isMultiplayer && (
          <div className="flex gap-2 justify-center">
            {isHost ? (
              <button onClick={handleNewGame} className="table-action table-action--gold">
                🔄 New Game
              </button>
            ) : (
              <button onClick={handleRequestNewGame} disabled={hasRequestedNewGame} className="table-action table-action--ghost">
                {hasRequestedNewGame ? '✓ Requested' : '🔄 Request New Game'}
              </button>
            )}
          </div>
        )}

        {isSetup && me.setupPhase !== 'done' && (
          <div className="flex justify-center">
            <button
              onClick={handleConfirmSetup}
              disabled={selectedCards.length !== 3}
              className="table-action table-action--gold"
            >
              Confirm palace ({selectedCards.length}/3)
            </button>
          </div>
        )}
        <div className="pb-1" />
      </div>
      </div>

      <HandFan
        rootRef={rootRef}
        zoneRef={zoneRef}
        cards={handCards}
        cardWidth={handCw}
        faceDown={handFaceDown}
        selectedIds={selectedCards}
        playableIds={canPlay && source === 'hand' ? playableCardIds : null}
        canSelect={choosingPalace || (canPlay && source === 'hand')}
        mode={choosingPalace ? 'setup' : 'play'}
        setupSlotAnchors={setupSlotAnchors}
        storageKey={handKey}
        spawnFrom={spawnFrom}
        onToggle={toggleCard}
        onPlay={playIds}
        onDragState={setDragState}
        sound={sound}
        toolsEl={toolsEl}
      />
      <EffectsLayer ref={fxRef} enabled={fxOn} light={settings.lightEffects} />
      <TurnDot
        rootRef={rootRef}
        target={isPlaying && settings.turnDot && currentPlayer
          ? (currentPlayer.id === myPlayerId ? 'my-plaque' : `seat-${currentPlayer.id}-plaque`)
          : null}
      />
      {/* Overlays sit above the hand, the pile flights and the effects. */}
      {/* Tutorial overlay — shown during guided tutorial mode */}
      {tutorialMode && tutorialStep > 0 && (
        <TutorialOverlay
          step={tutorialStep}
          totalSteps={totalTutorialSteps}
          onNext={handleTutorialNext}
          onSkip={handleTutorialSkip}
        />
      )}

      {/* Debug overlay */}
      {settings.debugMode && (
        <div className="absolute top-0 right-0 z-50 bg-black/80 text-green-300 text-[9px] font-mono p-2 max-w-48 pointer-events-none">
          <div className="font-bold text-yellow-400 mb-1">DEBUG</div>
          <div>v{gameState.version}</div>
          <div>phase: {gameState.phase}</div>
          <div>turn: {gameState.players[gameState.currentPlayerIndex]?.name}</div>
          <div>pile: {gameState.pickupPile.length}</div>
          <div>draw: {gameState.drawPile.length}</div>
          <div>discard: {gameState.discardPile.length}</div>
          {gameState.waitingForBonus && <div>bonus: {gameState.waitingForBonus.type}</div>}
          {gameState.pendingCounter && <div>counter: {gameState.pendingCounter.type}</div>}
          {gameState.drawBonus && <div>drawBonus: {gameState.drawBonus.playerId}</div>}
          {(gameState.eliminated || []).length > 0 && (
            <div>elim: {(gameState.eliminated || []).length}</div>
          )}
        </div>
      )}

      {/* Help modal */}
      {showHelp && <HowToPlayModal onClose={() => setShowHelp(false)} />}

      {/* Settings modal */}
      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}

      <div className="sr-only-live" aria-live="polite">{liveText}</div>
    </div>
    </MotionConfig>
  );
}

function GameEndLeaderboard({ gameState, myPlayerId, phase, onNext, onHome }: {
  gameState: GameState;
  myPlayerId: string;
  phase: 'game' | 'alltime';
  onNext: () => void;
  onHome: () => void;
}) {
  const ranked = computeGameRankings(gameState);
  const medals = ['🥇', '🥈', '🥉'];
  const totalPlayers = gameState.players.length;

  if (phase === 'game') {
    return (
      <motion.div
        initial={{ scale: 0.8, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.5 }}
        className="bg-black/40 rounded-2xl p-4 w-full max-w-xs mx-auto space-y-3 text-center"
      >
        <div className="text-lg font-black text-yellow-300">🏆 Final Rankings</div>
        <div className="space-y-1.5">
          {ranked.map((pid, i) => {
            const player = gameState.players.find(p => p.id === pid);
            const isMe = pid === myPlayerId;
            const isLoser = i === ranked.length - 1 && totalPlayers > 1;
            const medal = isLoser ? '💀' : (medals[i] || `#${i + 1}`);
            return (
              <div
                key={pid}
                className={`flex items-center gap-2 px-3 py-2 rounded-xl text-sm ${
                  isMe ? 'bg-yellow-500/30 ring-1 ring-yellow-400 font-bold' : 'bg-white/10'
                }`}
              >
                <span className="text-base w-6">{medal}</span>
                <span className="text-base">{player?.emoji || DEFAULT_EMOJI}</span>
                <span className="flex-1 text-left truncate">{player?.name}</span>
                {isMe && <span className="text-[10px] text-yellow-300">You</span>}
              </div>
            );
          })}
        </div>
        <div className="flex gap-2 justify-center pt-1">
          <button
            onClick={onNext}
            className="px-5 py-2 bg-yellow-500 text-black rounded-xl font-bold text-sm hover:bg-yellow-400 active:scale-95 transition-all"
          >
            Next →
          </button>
        </div>
      </motion.div>
    );
  }

  // All-time rankings phase
  const myRankIndex = ranked.indexOf(myPlayerId);
  const myPlayer = gameState.players.find(p => p.id === myPlayerId);
  return (
    <motion.div
      initial={{ scale: 0.8, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ duration: 0.5 }}
      className="bg-black/40 rounded-2xl p-4 w-full max-w-xs mx-auto space-y-3 text-center"
    >
      <div className="text-lg font-black text-yellow-300">📊 All-Time Rankings</div>
      {myPlayer?.stats && (
        <div className="bg-yellow-500/20 rounded-xl px-3 py-2 text-sm">
          <div className="font-bold text-yellow-200 mb-1">
            {myPlayer.emoji || DEFAULT_EMOJI} {myPlayer.name} ({myRankIndex >= 0 ? (medals[myRankIndex] || '💀') : '—'} this game)
          </div>
          <div className="flex justify-center gap-3 text-xs">
            <span>🥇 {myPlayer.stats.gold}</span>
            <span>🥈 {myPlayer.stats.silver}</span>
            <span>🥉 {myPlayer.stats.bronze}</span>
            {myPlayer.stats.losses > 0 && <span className="text-red-400">💀 {myPlayer.stats.losses}</span>}
            <span className="text-green-300">{myPlayer.stats.gamesPlayed} played</span>
          </div>
        </div>
      )}
      {gameState.players.filter(p => p.id !== myPlayerId && p.stats).length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] text-green-400 font-semibold">Other Players</div>
          {gameState.players.filter(p => p.id !== myPlayerId && p.stats).map(p => (
            <div key={p.id} className="flex items-center gap-2 px-2 py-1.5 bg-white/10 rounded-lg text-xs">
              <span>{p.emoji || DEFAULT_EMOJI}</span>
              <span className="flex-1 text-left truncate">{p.name}</span>
              {p.stats && (
                <span className="text-yellow-300 text-[9px]">{formatStatsText(p.stats)}</span>
              )}
            </div>
          ))}
        </div>
      )}
      {(gameState.newGameRequested || []).length > 0 && (() => {
        const requesters = gameState.newGameRequested!
          .map(pid => gameState.players.find(p => p.id === pid)?.name)
          .filter(Boolean);
        const verb = requesters.length === 1 ? 'wants' : 'want';
        return (
          <div className="text-[10px] text-blue-300">
            🔄 {requesters.join(', ')} {verb} to play again
          </div>
        );
      })()}
      <button
        onClick={onHome}
        className="w-full py-2 bg-green-700 text-white rounded-xl font-bold text-sm hover:bg-green-600 active:scale-95 transition-all"
      >
        🏠 Home
      </button>
    </motion.div>
  );
}
