# LiveLine

Play-money live sports betting site. Invite-only: admin → clubs → agents → players. No deposits or withdrawals.

## Pieces
- `web/` — the website (Preact). Railway service, root directory `/web`.
  Env vars: `SUPABASE_URL`, `SUPABASE_ANON_KEY` (the project's publishable/anon key — public by design).
- `worker/` — pulls BALLDONTLIE scores + odds into Supabase, decides pending bets after the live delay, settles finished games. Railway service, root directory `/worker`.
  Env vars: `BDL_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (secret key — never put this on the web service).
  Optional: `SPORTS=nba,nfl,nhl`, `LIVE_POLL_MS=3000`, `BET_DELAY_MS=5000`, `SUSPEND_MS=15000`.
- `supabase/` — SQL (already applied, in order 001 → 003) and the `staff-accounts` Edge Function (already deployed).

## Accounts
Players sign in with a username + password. Admins/agents create accounts in the Admin/Agent tab; LiveLine shows a one-time temporary password to hand over.
The first admin is created once from the Supabase dashboard (see setup notes).
