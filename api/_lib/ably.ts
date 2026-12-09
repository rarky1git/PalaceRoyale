import * as Ably from 'ably';

/**
 * Hands the browser a short-lived Ably token request, so the Ably API key
 * stays on the server. The token can only publish and subscribe on chat
 * channels ("chat:<game code>").
 */
export async function ablyTokenHandler(): Promise<Response> {
  const key = process.env.ABLY_API_KEY;
  if (!key) {
    return Response.json({ error: 'ABLY_API_KEY is not set' }, { status: 500 });
  }
  try {
    const client = new Ably.Rest({ key });
    const tokenRequest = await client.auth.createTokenRequest({
      capability: { 'chat:*': ['publish', 'subscribe'] },
    });
    return Response.json(tokenRequest, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.log(`Ably token error: ${message}`);
    return Response.json({ error: 'Could not create Ably token' }, { status: 500 });
  }
}
