# Organizer Tournament TV — isolated pilot (#468)

This directory is a standalone Cloudflare Worker + D1 application. It is not imported by the DreamHost frontend, collector, or Fremont Open production workflow. The production TV is unchanged. No external credentials are needed for local tests.

## Local development

Use Node 24+ on JoJo:

    cd organizer-tv
    node --test test/worker.test.mjs
    npm run check

No dependency installation or upstream network is needed. Tests use Node's in-memory SQLite to execute the actual D1 SQL with a small binding adapter, synthetic OAuth credentials, and an injected strict mock provider. This exercises application logic and SQL, not the deployed Cloudflare runtime. Use the mock test suite in CI; never load production or retired secret values. The service uses the independently verified main at 12aaea7966e88b2243d5ebfb6d0b410289764b18 as its branch base.

## What organizers do

1. Open /organizer on the separate HTTPS host, sign in with Challonge via the authorization-code flow, and load their public tournament list.
2. Select an event, race sizes, break rule, and optional station aliases. Selecting an event clears its prior public snapshot; click Refresh event now to verify current visibility and publish a fresh snapshot.
3. Bookmark the generated /screen/{random display ID} URL on the TV. The TV polls the same-origin snapshot every 10 seconds and rotates standings/matches every 20 seconds. No provider call, cookie, sign-in, or account selection is needed in the TV.
4. Next week, choose a different event and refresh. The TV's stable URL is unchanged. Completed events show standings only.
5. Sign out revokes the laptop session, not the public screen. Disconnect deletes local OAuth credentials, stops polling and revokes organizer sessions; a previously verified public snapshot is labeled disconnected. Stop publishing clears the selection and stored snapshots. Reset TV link invalidates the old display URL.

A screen URL is an intentionally shared capability; anyone with its address can view that published event. Do not share it for participants who expect privacy. The provider must explicitly mark the tournament public. Missing/unknown privacy values are excluded. Changes to private visibility detected on refresh clear the public selection. Unpublish before making a tournament private if immediate removal is needed. No raw provider data, account email, API token, archive ELO or lifetime records reach public views. A local QR code points to the verified bracket URL (URLs longer than 106 UTF-8 bytes get a link instead). Unknown station names are displayed as returned; aliases are optional. Invalid/duplicate assignments do not replace the last valid snapshot.

## OAuth and data controls

- Official [authorization](https://challonge.apidog.io/authorization-1726705m0), [grant](https://challonge.apidog.io/grant-request-23702476e0), [token](https://challonge.apidog.io/token-request-23703396e0), [getting started](https://challonge.apidog.io/getting-started-1726706m0), and [user identity](https://challonge.apidog.io/get-user-23619794e0) API documentation: OAuth 2.0 authorization code, not OIDC. Use only me, tournaments:read, matches:read and participants:read. Community administration/management grants are intentionally not requested. Personal events are the pilot; community event availability/station authorization under these scopes needs live verification. OAuth state is random, bound to a Secure/HttpOnly host-only temporary cookie, stored hashed, short-lived and atomically consumed. The exact callback is fixed by TV_ORIGIN. PKCE support is not documented in the cited grant request, so the confidential-client flow uses state and server-only secret; confirm provider support before enabling PKCE.
- Sessions use random opaque cookies, server-side hashes, 12-hour expiry, dangerous actions require same-origin and a per-session CSRF token. Disconnect invalidates all tenant sessions. Tokens are AES-GCM encrypted with unique IV and tenant-bound associated data. Token exchange/refresh uses only dedicated TV_OAUTH_CLIENT_ID and TV_OAUTH_CLIENT_SECRET, never any production or retired credential. 401/403 clears the local grant on provider operations, requiring laptop reconnect; check provider's developer settings for remote consent revocation.
- D1 organizer identity is keyed by the immutable /me.json ID; screen and session IDs are independent 256-bit random values. Data is scoped by tenant and event; service uses an atomic lease to prevent concurrent same-organizer collection or token refresh. Source calls are fixed read-only endpoints and do not follow redirects. Every attempted provider call (including errors and OAuth) reserves the application budget. Known tenant attempts are reserved before network calls; pre-identity OAuth attempts can only be app-capped and are charged to the tenant once identity resolves. Exhaustion stops that operation. A provider/quota 429 disables automatic polling for the affected organizer. No automated retries.
- Default cap: 60 attempted calls/organizer/month, 300 app attempts/month UTC, minimum 120 seconds between event refreshes, up to 3 pages/resource. These are local safety caps, NOT verified provider billing. The provider may meter by app, not organizer; do not promise Rupert's Premier allocation. A 1-page refresh consumes 4 calls (event/participants/matches/stations); the TV itself consumes zero. Auto updates require separate operator configuration AND organizer opt-in. Keep TV_AUTO_POLL_ENABLED=0 and cron disabled until attribution is independently verified.

## Separate deploy and manual setup (not performed by this PR)

1. Owner approves this implementation and authorizes a new standalone staging Worker name and HTTPS host. The checked-in wrangler config deliberately has no working origin, binding, or cron and disables workers.dev, previews, and live OAuth. Do not put any new configuration in production Fremont Open's existing workflow.
2. Provision a NEW dedicated D1 DB and apply organizer-tv/schema.sql to that DB only. Bind TV_DB and use the verified new host alone in TV_ORIGIN (HTTPS origin with no trailing slash). Add exactly that host as a Worker custom domain. Confirm in a clean guest client that /organizer says sign-in is not configured and other paths do not expose private state. The real callback URL is that verified origin plus /auth/challonge/callback; do not register a placeholder or localhost.
3. Owner registers that exact callback at the Challonge developer portal. Provision fresh separate TV_OAUTH_CLIENT_ID and TV_OAUTH_CLIENT_SECRET via the Worker secret manager; generate a random 32-byte base64url TV_TOKEN_KEY in a secure tool and provision through the same manager. Never reuse, read, or restore retired or production secrets. Do not put values in Git, chat, deployment logs, or CLI shell history.
4. Explicitly authorize the one-time live OAuth test before enabling TV_LIVE_ENABLED=1. Keep cron and TV_AUTO_POLL_ENABLED=0, enforce application and tenant budgets. Verify redirect, consent scopes, identity, station data, public visibility, token refresh/rotation, and access for two organizers. Confirm provider quota attribution in the authorized test account/developer portal, then decide whether to turn on a bounded schedule. Deploying staging is separate from merging this PR.
5. Optional staging cron when approved: once every two minutes, with TV_AUTO_POLL_ENABLED=1 only after verifying usage. Sign in to organizer, enable updates per event. Manual smoke test guest TV link, switch event, revoke/rotate, and confirm production unchanged. Apply Cloudflare rate-limits to OAuth initiation/callback and read-only display endpoints. Check expiry and retention policy for old sessions/snapshots; do not gate TV behind interactive Cloudflare Access.
6. Review exact production-neutral diff, integration test actual D1 deploy/runtime, and confirm non-production-only settings before any merge/deployment. No production changes, live OAuth or provider calls are made by the local tests.

## Security scope

Offline tests prove the isolated API shape, tenant/session boundaries, bounded local accounting and no provider access from TV reads. They do not prove actual OAuth provider acceptance, current app quota-owner attribution, edge runtime semantics, actual Cloudflare settings, or public deployment behavior. Rotate the staging secret key only with a deliberate reconnect plan because old encrypted credentials cannot be decrypted afterward.

### Short TV links (Subiki QR)

Deploy the QR service's named `OrganizerTvLinks` entrypoint first. The organizer staging Worker binds only that entrypoint via `QR_TV`; no additional credentials or DB are needed. Once signed in and connected, click **Generate short TV link** to allocate a public `qr.subikistudios.com/?tv123456`-style address and QR specifically for the current permanent TV display. Event switching does not change the address; explicit reset invalidates the old direct and short addresses, and the organizer can generate a new alias. The original link always remains usable if the QR service is unavailable. No Challonge calls are consumed by the short-link feature. The alias exposes only the already-public guest display; it is not access control.
