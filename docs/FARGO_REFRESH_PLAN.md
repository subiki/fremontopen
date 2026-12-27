# Fargo Monthly Refresh Plan

Issue: https://github.com/subiki/fremontopen/issues/68

## Goal

Refresh player Fargo ratings about once per month, store the Fargo number on the player profile, and use it as a future data-quality signal for dedupe review.

## Constraints

- FargoRate does not currently provide a documented public API for this project.
- The site should not bypass access controls, defeat blocking, or depend on fragile scraping as a core data source.
- The current demo is a static React site backed by exported cache data, so refresh work should happen in local or CI tooling before `cache.json` is published.
- Fargo numbers should help humans review possible player merges; they should not automatically merge ambiguous players by themselves.

## Proposed Approach

1. Confirm a permitted source
   - Preferred: official FargoRate API, partner export, CSV, or another source we are allowed to query.
   - Fallback: manual local overrides until a permitted automated source exists.
   - Do not use the legacy Fairmatch search endpoint as an automated feed without provider authorization. Request a supported export or integration at support@fargorate.com.

2. Add a local overrides/source file
   - Track canonical player name, Fargo ID or profile URL, rating, source, confidence, and last checked date.
   - Keep unmatched and ambiguous players in the file/report instead of guessing.
   - Reuse this source later for nicknames and other local profile fields.

3. Build a refresh CLI
   - Input: `frontend/public/data/players-index.json` plus an authorized CSV/JSON/HTML export. The boot cache no longer contains player records.
   - Output: updated ratings, unmatched player report, ambiguous match report, and a summary diff.
   - Use `--dry-run` for safe testing before applying a new source. `--limit` and `--player` are future improvements.
   - Apply conservative rate limiting, request caching, retries, and backoff for any allowed remote source.

4. Run monthly
   - `.github/workflows/data-refresh.yml` includes a monthly Fargo pass.
   - Set `FARGO_SOURCE_URL` to an authorized CSV, JSON, or HTML source URL.
   - Optional `FARGO_SOURCE_LABEL` and `FARGO_FETCH_DELAY_SECONDS` secrets tune metadata and fetch delay.
   - Stop early on authorization errors, 429s, unexpected source shape, or zero matches. Preserve existing ratings; never overwrite known conflicting Fargo IDs or ambiguous names. A failed Fargo pass does not block the tournament refresh; each run summarizes rating freshness separately.

5. Surface in the app
   - Add Fargo rating to player profiles and ranking tables when present.
   - Show source and last refreshed date where useful.
   - Add dedupe review hints when two records share a confirmed Fargo ID, but leave ambiguous cases for manual action.

## First Implementation Slice

- Add a `backend/player_overrides.json` file for manual Fargo ratings and profile metadata.
- Extend export/static cache generation to include `player.fargo`, `player.fargo_source`, and `player.fargo_updated_at`.
- Display Fargo on player detail pages when present.
- Produce a dedupe hint report for matching Fargo IDs without auto-merging records.
- Wire the monthly scheduled workflow to run only against an authorized source URL.

## Open Questions

- Which FargoRate access path is permitted for Fremont Open use and publication? Confirm with FargoRate support; no authorized feed currently configured.
- Should Fargo values be public on the static site, or only used internally for dedupe and tournament reporting? public
- Who owns monthly review of unmatched and ambiguous players? try again next month until a fargo number appears

## Dr. Cues candidate source (issue #458)

Dr. Cues' public player lookup displays a numerical provider ID, name, state,
Fargo rating and robustness. It is not proof that its numerical ID is equivalent
to our existing Fargo UUID. Automated collection and republication are not
enabled; obtain permission and a supported export/API before using live data.

The offline review adapter needs only competitive data from an authorized
local CSV with columns:
`provider_id,name,state,rating,robustness,observed_at` (date YYYY-MM-DD).
The separate reviewed crosswalk is a JSON object keyed by the provider's
numeric ID, with `reviewed: true`, canonical `name`, `state`, and existing
`fargo_id` UUID. Keep the crosswalk and input outside the public site, and never
include contact details.

```powershell
python backend/drcues_review.py --input authorized-export.csv --crosswalk reviewed-crosswalk.json --players frontend/public/data/players-index.json --output review.json
```

The report selects up to 20 changes, oldest existing observation first, with
previous rating, robustness, observation date, held reasons and deferred count.
It rejects conflicting/duplicate IDs, mismatched names/states, invalid values,
non-increasing observation dates and reductions in robustness requiring review.
A previously unknown or ambiguous identity must be explicitly resolved; no
automatic new associations. The adapter never connects to a provider or
changes ratings. The operator may extract the reviewed `import_rows` array
into a JSON file and use the existing importer with `--dry-run` first.
The importer preserves the supplied observation date and blocks older
overrides. Revalidate against the fresh player index before publishing.
Do not activate the scheduled source until access, quota and publication rights
are confirmed. This remains optional; existing tournament refresh is independent.

### Jojo daily review worker

Use the user-only Windows Task Scheduler job at 06:15 Pacific, outside Jojo's
Windows Update maintenance. No new outbound access, no service credentials,
no admin rights and no provider requests. Drop only the authorized CSV,
reviewed crosswalk, and fresh public player index into the worker input
directory. The worker writes a single local report per input SHA-256
combination, proposes up to 20 oldest-first changes and holds discrepancies.
The Windows adapter mirrors the Python review gate without new dependencies.
Do not use it to scrape or bypass provider access policies.

```powershell
.\scripts\install-jojo-fargo-review.ps1
Get-ScheduledTask -TaskName FremontOpen-FargoReview
Get-Content "$env:LOCALAPPDATA\FremontOpen\FargoReview\status.json"
```

No inputs means the task records a waiting state; nothing is published.
Keep inputs/reports private, and transfer authorized exports by a reviewed
ingress path. Publish only through the existing independently reviewed import.

### Numeric Fargo ID and Washington candidate matching

Retain the existing Fargo ID/UUID in `fargo_id`. The numeric identifier
displayed by the Dr. Cues lookup is separately recorded as
`fargo_numeric_id`; do not overwrite the UUID or infer their equivalence.
A reviewed authorized export can persist both in local overrides and static
player metadata. Conflicting/reused numeric IDs are held, not reassigned.

To suggest a new crosswalk from an authorized file:
```powershell
python backend/drcues_crosswalk.py --input authorized-export.csv --players frontend/public/data/players-index.json --output crosswalk-candidates.json
```
When multiple exact-name results exist, choose the unique Washington candidate
for review. Multiple WA candidates, no WA candidate in a duplicate group,
duplicate local names, missing UUIDs and existing numeric conflicts are held.
Candidates are never automatically marked reviewed. The 5,000-row offline
load test is `tests/test_jojo_fargo_load.ps1`, with the daily cap still 20.
No remote load tests or source publication are enabled.
