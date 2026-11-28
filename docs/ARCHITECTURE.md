# Architecture

Fremont Open is a static React stats site backed by a generated JSON cache.
There is no public backend in the deployed demo.

## Runtime

```text
Challonge API
  -> backend/sync_job.py
  -> backend/cuestats_dev.db
  -> backend/export_static.py
  -> frontend/public/data/cache.json
  -> frontend build
  -> DreamHost static web root
```

The browser reads static assets, `data/cache.json`, and lazily loaded player and tournament data shards. Match histories are exported as ordered manifests (`matches.json`) plus pages of at most 50 rows and 256 KB. Player profiles fetch only the selected page; comparisons reconstruct the complete ordered history. The client also accepts legacy array exports. Career aggregates remain independent of pagination. Features that look
interactive, such as follows, use `localStorage`.

## Kept Source Areas

- `backend/` - local sync, dedupe, validation, Fargo import, and cache export
- `frontend/` - static React application
- `scripts/` - repo-level helper scripts
- `.github/workflows/deploy.yml` - static build and DreamHost rsync deploy
- `BACKLOG.md` - product priority and GitHub issue sync source

## Data Tables

The local SQLite cache keeps only the tables needed to regenerate the static
site:

- `tournaments`
- `matches`
- `players`
- `sync_meta`

Manual correction inputs live in JSON files:

- `backend/player_aliases.json` for deliberate dedupe aliases
- `backend/player_overrides.json` for Fargo, nicknames, notes, and equipment metadata
- `backend/season_points.json` for standings scoring

## Analytics Export

`backend/export_static.py` computes tournament and player analytics before the
frontend build. Tournament timing baselines use cached start/end timestamps,
discard likely left-open events, and group shortest/longest duration summaries
by game type and player count.

## Deploy

Normal site changes on `main` trigger `.github/workflows/deploy.yml`; refresh-related changes trigger the data-refresh workflow instead. Both workflows share the production deployment concurrency group. The deploy workflow builds the
frontend with `REACT_APP_STATIC_DATA=true`, then rsyncs `frontend/build/` to the
configured DreamHost web root.

`.github/workflows/data-refresh.yml` runs on Tuesday, monthly, or by manual
dispatch, and when the exporter or match-history client changes. It updates the tracked SQLite/cache data, optionally refreshes Fargo
ratings from an authorized source URL, verifies the static frontend build,
commits changed data files, and deploys the refreshed static build in the same
workflow.
