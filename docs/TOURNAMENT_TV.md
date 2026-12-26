# Fremont Open tournament TV

Open `https://fremontopen.com/tv/` on the 4B's TV. The custom storybook display is
read-only and updates itself; no external iframe or manual refresh. Four cards
show only the actual station assignments. Each match displays player names,
seeds, bracket round and match identifier. The adjacent ready queue contains
only open matches with two known participants, ordered by official suggested
play order with round and seed tie-breakers. The queue rotates automatically
without resetting as unchanged snapshots arrive. Do not assume an unassigned
match is scheduled for a specific table. No fake data is displayed.

## Dec 26 pilot (requires explicit approval of the quota cap)

One hosted GitHub Actions job obtains only API v2.1 GETs for the exact current
tournament: matches, stations and roster (cached unless new IDs or pre-start).
It writes a sanitized static JSON file to the existing DreamHost /tv directory
atomically via rsync. No credential, raw payload, username, station private
details, misc, or control endpoint is published. The TV polls that first-party
snapshot every 10 seconds; additional viewers incur no Challonge API calls.

The job attempts a new shared snapshot every 5 minutes and stops after at most
60 attempted requests (including errors/pagination), 7 PM Pacific, completion,
or a provider read failure including HTTP 429, whichever happens first. The
pilot is limited to December 26, 2026 only. The remote single-event lock and
workflow run-attempt guard prevent accidental duplicate polling. A full 60
requests cannot sustain minute-by-minute updates all day: with two reads per
cycle it covers roughly 2h 20m, less if pagination or roster refreshes consume
extra calls. Check the actual quota before extending the pilot or restarting
the collector. If the event is still active after the capped pilot, the page
says STALE and preserves the last verified snapshot; it never pretends it is
current. If the first snapshot is unavailable it shows waiting, not fake names.

Production site and daily static deployments preserve only the known snapshot
and lock paths. No new public service is exposed. A future ongoing system needs
an explicit monthly read budget and a supported score-change event feed or
owner-approved reporting integration; do not rely on undocumented scraping.

## Verification

`python -m unittest tests/test_live_tv_snapshot.py`
`node --test tests/tv_display.test.mjs`

- Validate exact tournament, all four tables and snapshot UI after an ordinary
  reported match; check that station assignments and queue advance.
- Stop on quota or HTTP error and verify stale indicator; TV reconnects
  automatically without remote interaction.
- API keys are existing workflow secrets. Never print them, put them in URLs,
  or write them into a public artifact.

API docs:
- https://challonge.apidog.io/list-matches-23619745e0
- https://challonge.apidog.io/list-stations-27937072e0
- https://challonge.apidog.io/list-participants-23619749e0
