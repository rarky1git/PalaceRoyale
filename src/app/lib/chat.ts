import { API, API_HEADERS } from './api';

/**
 * In-game chat transport.
 *
 * Two providers, chosen at build time with VITE_REALTIME_PROVIDER:
 * - "neon" (default): messages are saved through /api and pushed to every
 *   player by Neon Realtime (a live query on the game_chat table).
 * - "ably": messages go over an Ably channel `chat:<code>`, using tokens
 *   from /api/ably-token.
 *
 * Each provider is loaded on demand, so only the one in use is downloaded.
 */

export type ChatProvider = 'neon' | 'ably';

export interface ChatConnection {
  /** Sends one chat line (already trimmed to length by the caller). */
  send(senderId: string, text: string): void;
  /** Stops listening and closes the connection. */
  close(): void;
}

export type ChatListener = (senderId: string, text: string) => void;

export const CHAT_PROVIDER: ChatProvider =
  (import.meta.env.VITE_REALTIME_PROVIDER as string | undefined)?.toLowerCase() === 'ably' ? 'ably' : 'neon';

export function connectChat(code: string, onMessage: ChatListener): ChatConnection {
  return CHAT_PROVIDER === 'ably' ? connectAbly(code, onMessage) : connectNeon(code, onMessage);
}

// ---------------------------------------------------------------------------
// Neon Realtime
// ---------------------------------------------------------------------------

interface ChatRow {
  sender_id: string;
  text: string;
  seq: number;
}

function connectNeon(code: string, onMessage: ChatListener): ChatConnection {
  let closed = false;
  let renewTimer: number | undefined;
  let retryTimer: number | undefined;
  let cleanup: (() => void) | null = null;

  // Last seq seen per sender. The first result only records where everyone
  // is, so joining or rejoining doesn't replay old messages as new bubbles.
  const seen = new Map<string, number>();
  let baselined = false;

  const fetchLiveQuery = async () => {
    const res = await fetch(`${API}/games/${encodeURIComponent(code)}/chat/live`, {
      method: 'POST',
      headers: API_HEADERS,
    });
    if (!res.ok) throw new Error(`Live chat unavailable (${res.status})`);
    return res.json();
  };

  const start = async () => {
    const { createRealtimeClient } = await import('@neon/realtime/client');
    const live = await fetchLiveQuery();
    if (closed) return;

    const client = createRealtimeClient({ url: live.url, logLevel: 'warn' });
    const subscription = client.subscribe<ChatRow>(live.query);

    const stopChanges = subscription.onChange(({ data }) => {
      if (!data) return;
      if (!baselined) {
        for (const row of data) seen.set(row.sender_id, Number(row.seq));
        baselined = true;
        return;
      }
      for (const row of data) {
        const seq = Number(row.seq);
        const last = seen.get(row.sender_id);
        if (last === undefined || seq > last) {
          seen.set(row.sender_id, seq);
          if (row.text) onMessage(row.sender_id, row.text);
        }
      }
    });

    // Sealed queries last about 60 seconds, so renew a little before expiry.
    const renew = async () => {
      if (closed) return;
      try {
        const next = await fetchLiveQuery();
        if (closed) return;
        await subscription.renew(next.query);
        scheduleRenew(next.query.expiresAt);
      } catch (e) {
        console.log('Chat renew error:', e);
        scheduleRenew(Date.now() + 10_000);
      }
    };
    const scheduleRenew = (expiresAt: number) => {
      window.clearTimeout(renewTimer);
      const delay = Math.max(5_000, expiresAt - Date.now() - 15_000);
      renewTimer = window.setTimeout(renew, delay);
    };
    scheduleRenew(live.query.expiresAt);

    const stopState = subscription.onStateChange((state) => {
      if (state.status === 'stale') renew();
      if (state.status === 'error') {
        // An error state is final for this subscription: start over shortly.
        console.log('Chat subscription error:', state.error);
        teardown();
        retryTimer = window.setTimeout(() => { if (!closed) start().catch(onStartError); }, 3_000);
      }
    });

    const teardown = () => {
      window.clearTimeout(renewTimer);
      stopChanges();
      stopState();
      subscription.unsubscribe();
      client.close();
      cleanup = null;
    };
    cleanup = teardown;
  };

  const onStartError = (e: unknown) => {
    console.log('Chat connect error:', e);
    if (!closed) retryTimer = window.setTimeout(() => start().catch(onStartError), 5_000);
  };
  start().catch(onStartError);

  return {
    send(senderId, text) {
      fetch(`${API}/games/${encodeURIComponent(code)}/chat`, {
        method: 'POST',
        headers: API_HEADERS,
        body: JSON.stringify({ senderId, text }),
      }).catch((e) => console.log('Chat send error:', e));
    },
    close() {
      closed = true;
      window.clearTimeout(retryTimer);
      cleanup?.();
    },
  };
}

// ---------------------------------------------------------------------------
// Ably (fallback)
// ---------------------------------------------------------------------------

function connectAbly(code: string, onMessage: ChatListener): ChatConnection {
  let closed = false;
  let channel: import('ably').RealtimeChannel | null = null;
  let realtime: import('ably').Realtime | null = null;

  import('ably')
    .then((Ably) => {
      if (closed) return;
      realtime = new Ably.Realtime({
        authUrl: `${API}/ably-token`,
        authMethod: 'GET',
        // Senders see their own messages, like the old Supabase broadcast { self: true }.
        echoMessages: true,
      });
      channel = realtime.channels.get(`chat:${code}`);
      channel
        .subscribe('chat', (message) => {
          const { senderId, text } = (message.data ?? {}) as { senderId?: string; text?: string };
          if (senderId && text) onMessage(senderId, text);
        })
        .catch((e) => console.log('Chat subscribe error:', e));
    })
    .catch((e) => console.log('Chat connect error:', e));

  return {
    send(senderId, text) {
      channel?.publish('chat', { senderId, text }).catch((e) => console.log('Chat send error:', e));
    },
    close() {
      closed = true;
      channel?.unsubscribe();
      realtime?.close();
      channel = null;
      realtime = null;
    },
  };
}
