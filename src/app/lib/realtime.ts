import * as Ably from 'ably';
import { API } from './api';

/**
 * Creates an Ably Realtime client that gets short-lived tokens from
 * /api/ably-token, so the Ably API key never reaches the browser.
 * Call close() on the client when the page that opened it unmounts.
 */
export function createRealtimeClient(): Ably.Realtime {
  return new Ably.Realtime({
    authUrl: `${API}/ably-token`,
    authMethod: 'GET',
    // Matches Supabase's broadcast { self: true }: senders see their own messages.
    echoMessages: true,
  });
}
