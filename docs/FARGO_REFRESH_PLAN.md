# Fargo rating refresh

Tracked in [#68](https://github.com/subiki/fremontopen/issues/68).

## Source and permission gate

Use an authorized UTF-8 CSV or JSON export with player name, rating, and, when
supplied, Fargo ID and robustness. CSV uses `name,rating,fargo_id,robustness`;
JSON accepts an array of objects or a `players` array. Obtain explicit approval
for unattended retrieval and public Fremont Open publication, including the
allowed fields, limits and retention. Explain that the public Git repository
retains changes to ratings, IDs, robustness and provenance in Git history and
the website distributes its static JSON as well as rendering player cards.
Do not activate a feed that permits only a subset of those uses or fields
without adapting and verifying the publication path. Confirm snapshot as-of
time or cadence, attribution, and correction/withdrawal handling. A licensed provider file is the safe manual option;
an authorized HTTPS snapshot is the unattended option. The job fetches **one
snapshot** and applies a subset, not one HTTP request per player. Do not commit
raw exports, credentials or a secret URL.

The historical Fairmatch integration recorded
`https://dashboard.fargorate.com/api/indexsearch?q=<name>` in cached overrides.
That is provenance, not supported API documentation. FargoRate's
[terms](https://fargorate.com/terms/) restrict use of website/app search data and
require robots compliance. LMS has a tournament-use exception, but we have not
verified that Fremont Open has an entitlement, sanctioned machine endpoint or
permission for this site's publication. Ask FargoRate for a licensed export or
partner feed first. A consumer subscription, a public lookup page, a 200 status,
or a website feature moving to the app is not proof of that permission. Do not
try alternate endpoints, logged-in scraping, CAPTCHA evasion or user-agent
impersonation. Legacy endpoint live status is unverified; the PREFECT executor
did not allow access to its robots host. No legacy player query was sent.

## Validate on PREFECT before activation

From the repo root, with approved test data (or synthetic fixtures):

```powershell
python -m unittest discover -s backend/tests -p test_fargo_incremental.py -v
python backend/fargo_incremental.py --source-file C:\path\to\authorized.csv --limit 3 --report "$env:TEMP\fargo-report.json" --dry-run
```

Compare a small batch against the provider: an existing ID, a newly verified
identity, and a same-name/conflicting ID that must not update. Use an isolated
checkout and copied overrides for the first write test. Real file writes and all
HTTPS reads require `--source-approved`. The local report lists individual outcomes; keep it private. GitHub Actions
uses `--aggregate-only` for its public summary and artifact, including dry runs.
Do not publish the raw source or unreviewed matches. Report statuses distinguish
updated, partial, no updates (nonzero), no due players (separate status), and
failure. The per-UTC-day cap also applies across manual reruns. No checked timestamp is written for an unsuccessful identity.

## Daily operations

Register/verify the existing Windows GitHub runner on this repo with labels
`self-hosted, Windows, PREFECT` and `python`, `git` and `pwsh` on PATH. No
new runner service is needed. Scheduled executions and manual writes are dormant
unless `FARGO_REFRESH_ENABLED=true`. First clear the source and publication
gates, review the code for the self-hosted machine, and set the approved snapshot
URL as the `FARGO_SOURCE_URL` secret. The endpoint
must be direct HTTPS, with readable `robots.txt`; redirects and HTML are rejected.
The app has no remote dependency.

Run a manual workflow dry run from reviewed main with the enable flag still
unset. Manual dispatch defaults to read-only. Activate scheduled writes only
after the live identity, rating, and runner checks pass. Daily settings:
`FARGO_DAILY_LIMIT` defaults to 20 (1–100); `FARGO_FETCH_DELAY_SECONDS` defaults
to 5 seconds (up to 600), or longer when robots applies; `FARGO_SOURCE_LABEL` is a public provenance
label. Leave `FARGO_ALLOW_VERIFIED_NAMES` off unless the feed is specifically
verified and scoped to tournament identities. Known Fargo ID always wins;
linked players never fall back to name when their ID is missing from the feed.
Duplicate or conflicting IDs and names go to review. Existing profile metadata
and last known ratings stay intact. The batch prioritizes recent singles
activity (recent match export and attendance), missing values and oldest checks within the oldest attempted cohorts to avoid
starvation. Recheck at 30 days, defer attempted players for 7 days, and report 35-day
check coverage. This measures when CueStats checked the approved feed, not when
the provider recalculated a rating. Confirm the feed's update cadence before
activating. Verify the player-card date is labelled as a check date, not the
provider's rating date, before publishing the first new batch. Access denial pauses further attempts. Resolve provider permission and
remove `source_paused` from the state file before restarting. Rate limiting
stops immediately and persists a cooldown of at least a day or the longer
`Retry-After`. Empty, unexpected or
unavailable feeds cannot report an update.

Daily progress is stored by existing stable player ID in
`backend/fargo_refresh_state.json`. The job atomically replaces local JSON,
then commits only overrides and progress together using a non-force push.
It shares the existing `deploy-production` concurrency group with static data
writes. The standard GitHub Actions token does not trigger a new workflow from
that push; the next normal static refresh reads the updated overrides and
publishes them through its usual process. The Fargo job never contacts
Challonge, exports the frontend, deploys, or mutates its database. Verify the
runner and its ability to push to protected main with the standard token before
enabling writes; do not substitute a PAT to trigger production. A rejected push
must remain a failed run and does not persist the local candidate.

## Pause or roll back

Unset `FARGO_REFRESH_ENABLED` or disable the dedicated workflow. Do not restore
the monthly importer inside production deployment. Revert the offending rating
commit (overrides and progress together) if needed, preserving human changes;
then verify the next independent static refresh. No existing rating, ID, or
site data is removed by installing this workflow.
