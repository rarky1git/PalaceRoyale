# Palace Royale accounts and game invites

Sign in from the home menu. The session remains available in lobbies and games.
Once signed in, use the home profile icon or **Start a group game with friends**
under Online Multiplayer → Create Game to reach the same Friends screen.
Neon handles email/password and verification. Palace stores a case-insensitive username and keys private
data to the verified Neon user ID. Email is not exposed in lookup or push.

After choosing a username, a player with valid legacy counters can review a
snapshot, confirm the transfer, and see the account totals returned after the
save. Import is additive, once per player account and once per browser ID, and
idempotent on retry. Guest counters are untouched. New account rounds sync
separately with offline retries. Neither browser imports nor client-recorded
rounds are meant to serve as a competitive leaderboard.

Find people by exact username. The recipient must accept a friend request.
To nudge, both players must opt in to web push. Select up to seven friends to
send nudges and open one invite-only lobby for the group. Each recipient gets an inbox entry
and a generic push. Recipients have 30 minutes to open the invite, and a friend
can claim one seat. Validating a VAPID send is not proof of device delivery.
On iOS/iPadOS, add Palace Royale to the Home Screen and open the web app before
turning notifications on.

## Profile page and table

The profile page (home profile icon, `/?view=friends`) puts your profile and
seat look on one side and starting a game on the other. Your nickname and seat
picture (your initial or an emoji) are saved to your account and used when you
host or join a friends table.

Nudging a friend opens your table right on the profile page. You can keep
nudging friends onto the same table (up to 8 seats), watch each one sit down,
pick 1 to 3 decks (at least one deck per 5 players), and start with whoever has
arrived. Friends still on the way when you start can't join that game.
**Rematch** cards list your last tables that started with friends and nudge
that whole group onto a new table. **Close table** removes the lobby and its
invites. A new table still needs a 90-second pause after the last one; adding
friends to an open table only needs a few seconds between nudges.

Arrivals are read by polling the lobby every 2 seconds, so no realtime setup is
needed. Nudges use the existing web push setup below. Schema changes
(`profiles.nickname`, `profiles.look`, `invite_members.joined`) are added
automatically on first use.

## Seat pictures, online dots and crews

- **Seat pictures.** The browser crops the chosen photo to the middle square, shrinks it to 160×160 and re-encodes it as WebP (or JPEG), which also drops photo details such as location. `POST /api/account/profile/image` takes the base64 bytes (up to 48 KB), accepts only real WebP, JPEG or PNG bytes, stores them in the `avatars` table in Neon and sets the look to `image`. `{ "action": "remove" }` deletes it. `GET /api/avatar/<username>` serves it publicly with a versioned URL (`?v=N`), a one-year immutable cache, `nosniff` and a locked-down CSP. Nothing else needs setting up: no Blob store and no new environment variables. There is no moderation, so friends and anyone at a table see whatever a player uploads. Game effects still use an emoji, so a picture seat uses the player's initial for those.
- **Online dots.** While a signed-in tab is visible, it posts `presence` every minute (the server ignores beats less than 20 seconds apart). Accepted friends see a green dot when the player was seen in the last 2 minutes. `POST profile/privacy { "showOnline": false }` hides it.
- **Saved crews.** `POST crews { "action": "save", "id"?, "name", "usernames" }` saves a named group of 1 to 7 accepted friends (up to 12 crews each), and `{ "action": "delete", "id" }` removes one. `GET social` returns `crews`, with members filtered to current friends. A crew card nudges every member who can be nudged, which opens or grows the table as usual.

## Rollout

- The browser reaches Neon Auth through this site's own `/api/auth/*` route
  (`api/_lib/auth-proxy.ts`), which forwards to `VITE_NEON_AUTH_URL` (or
  `NEON_AUTH_BASE_URL`) and returns Neon's session cookie as a first-party
  cookie. Without it, Safari and every iOS browser block the cookie, the
  session comes back empty after a correct password, and sign-in loops.
  The proxy passes the browser's own origin, so the site's hostname must still
  be a trusted origin in Neon Auth.
- Use a separate Neon branch with its own Auth URL/keyset for a real Preview
  test. Add the preview or production hostname as a trusted origin if needed.
- Set `PALACE_ACCOUNTS_ENABLED=1` and `VITE_PALACE_ACCOUNTS_ENABLED=1` only in
  the intended environment. Keep Palace's own `DATABASE_URL`,
  `NEON_AUTH_BASE_URL`, `NEON_AUTH_JWKS_URL`, and `VITE_NEON_AUTH_URL`. Preview
  and production account tables use different schemas as an additional guard.
- Set a distinct server-only P-256 VAPID private key in
  `PALACE_PUSH_PRIVATE_KEY` for each environment. Never expose it as a VITE
  variable or reuse another app's key.
- Verify two or more test accounts: sign up and verify, transfer seeded stats
  and reload, accept a friend, opt in on separate devices, and join the same
  lobby from actual background notifications. Verify guest robot and ordinary
  code-based multiplayer games. Disable both flags and redeploy to hide the
  feature without deleting data.
- Run `npm run test:accounts` and `npm run build` for local regression checks.
  Tests use disposable PostgreSQL and mock push; no real emails or pushes.
