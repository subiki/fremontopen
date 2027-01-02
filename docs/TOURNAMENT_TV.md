# Fremont Open tournament TV

Open `https://fremontopen.com/tv/` on the 4B's TV. The custom storybook display is
read-only and updates itself; no external iframe or manual refresh. The default `/tv/` display shows four authoritative table assignments and
the next four unassigned, determined ready matchups on the same screen. Use
`/tv/?view=next` for giant four-row matchups only, or `/tv/?view=cycle` to alternate
the two views every 20 seconds, without reloading. No bracket tree, iframe,
fake players, invented assignments or additional provider requests.
A-side (positive/winners round) cards have flame-trimmed rank bubbles; B-side (negative/losers round) cards have ice-trimmed bubbles. These are match-side decorations, not estimates of individual elimination status; unknown rounds remain neutral. Each match card explicitly shows A SIDE or B SIDE and the corresponding configured race-to number; the shared race banner stays tournament-wide. Unknown side/race is labeled TBD. Match numbers shown on all cards use the provider's suggested play order, matching the station queue's numeric labels (not letter bracket identifiers). The organizer removes stations from tournament rotation for casual play. Absent configured stations show OPEN PLAY (outside tournament rotation); listed but unassigned stations await the next tournament match. Other stations and the progress/queue continue updating; the collector never assigns a removed station. Unknown named stations suppress their assigned matches from the queue. Rows remain in official suggested play order (round and seed tie-breakers). In require-station mode a determined matchup may be pending; include it only when both participants are known, neither is currently assigned, and the provider supplies a suggested order. Never call a TBD pairing. The collector EVENT config owns ball number (8 or 9), the A/B race and break rule; select the new event slug/date and confirm race/break before each tournament. The shared header renders that configuration in both views. The progress meter is completed match records divided by total current bracket records, not the provider's deprecated v1 progress_meter; it updates from the same snapshot using no extra calls. The landscape TV layout enlarges all labels, player names, rankings and footer text; long player names share a fitted font size so four available matchups remain visible. Historical stats read the same-origin published Fremont Open player index and detail files, cache per page, and use unique exact normalized names only. Per player: published ELO and lifetime race W–L; on a match: lifetime head-to-head race wins top/bottom, verified against both players' records. Unknown/ambiguous data uses a dash. These are archived statistics, not re-rated from today's live results. Player badge numbers are provisional live competition ranks derived from verified two-player completed matches (fewer losses, then more wins; shared rank for ties), not seeds or official final standings. If a completed result cannot be resolved, omit the badges.

## Dec 26 pilot (requires explicit approval of the quota cap)

One hosted GitHub Actions job obtains only API v2.1 GETs for the exact current
tournament: matches, stations and roster (cached unless new IDs or pre-start).
It writes a sanitized static JSON file to the existing DreamHost /tv directory
atomically via rsync. No credential, raw payload, username, station private
details, misc, or control endpoint is published. The TV polls that first-party
snapshot every 10 seconds; additional viewers incur no Challonge API calls.

The current Dec 26 pilot is approved for one-minute snapshots and a hard
650 cumulative attempted-request ceiling, through 7 PM Pacific, completion,
or a provider read failure including HTTP 429, whichever happens first.
The original 60-call pilot is fully reserved in the cumulative counter when
resuming the one-minute collector, including historical and in-flight
requests. The new run uses an exact prior-job completion check, an SSH
readback of its prior snapshot and a separate one-time remote lock. Subsequent approved same-day revisions must stop the exact prior run, include the last published cumulative total plus in-flight reserve (and any later observed attempts), and reuse the same 650 cap through a distinct one-time nested lock. No
automatic duplicate runs, restarts, or quota reset. Budget approximately
two reads per collection cycle, plus initial/corrective roster and pagination
reads. The pilot is limited to December 26, 2026 only.
If the event is still active after the capped pilot, the page says STALE and
preserves the last verified snapshot; it never pretends it is current.
If the first snapshot is unavailable it shows waiting, not fake names.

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

### Standings view

The collector includes the sanitized full participant roster with provisional competition rank, using the same three provider resources already retrieved. The TV reads the archive index once and displays lifetime tournament appearances, ELO, race wins/losses and top-four finishes. Missing or ambiguous archive entries show a dash; rankings are provisional, not official final placements. The cycle rotates tables, standings (six players per page, cycling through all registered players), and up-next. Use `?view=standings` for standings-only pagination. Older snapshots without the roster skip standings rather than misrepresent partial players. No additional provider API calls per polling cycle.

### Finished events

A validated complete snapshot overrides all requested live views, including fixed tables or next URLs, and pages through standings every 20 seconds. The results banner links directly to the official event bracket. The ranks are computed from completed matches, not official provider placements; lifetime stats remain archived. No extra Challonge calls are needed.

### Placement correctness

Do not use wins as a ranking tiebreaker in double elimination. Active A-side participants tie for first; active B-side participants tie behind A-side players. Eliminated players group by elimination stage. On completion, accept a complete valid official `final_rank` roster from the existing v2.1 list-participants request; no extra request per refresh. The Dec 26 completed snapshot predates this implementation, so a one-time manually verified official standings roster is stored in `verified-standings.mjs`, usable only with the exact completed event and full roster. No scraping or new provider calls.

### Reusable two-slide board

Use https://fremontopen.com/tv/ for the rotating scoreboard, or `?view=tables` and `?view=standings` to pin a live view. The old `?view=next` link maps to the combined match board. Only two slides rotate every 20 seconds; completed events lock to results. Standings balance up to 32 players into two columns (16 each); an overflow notice appears above 32. Both slides show the tournament date. QR links to the stable first-party bracket redirect, no third-party QR tracking. Arrow keys toggle the two live views; transitions honor reduced motion. Today's race W-L is separate from lifetime history.

The v2.1 API does not document an actual match-start/ready timestamp in the list-matches response. We show **Assigned ≥ Xm** / **Ready ≥ Xm**, the lower bound since verified continuous observations, not exact playing/wait time. Reset on missed snapshot, assignment/pairing change, or restart. Older snapshots without observations omit timers. The collector refreshes participants once at completion to acquire final_rank under the existing hard cap. No extra per-viewer Challonge traffic.

Event registration: verify the real bracket, then add the slug, timezone-aware local display start, collection window (maximum eight hours), actual game and A/B races to frontend/public/tv/events.json in a reviewed commit. Archive completed events. The stable TV URL rechecks that registry every minute, chooses the latest registered event whose display start has passed, and switches to its exact same-origin snapshot. No guessed slug or undisclosed API fetch. An explicit event query can select any registered archived event. Use the new workflow `tournament-tv-weekly.yml` with the exact registered slug during the window. The optional per-event request cap defaults to 0 (no event-specific cap); positive caps may be explicitly configured. Provider limits and HTTP-error stopping remain in force. The event-specific persistent server lock disallows duplicate starts, reruns and quota resets; failed preflight stops before provider calls. On completion, provider read failure (including HTTP 429), configured cap if any, or date limit the collector stops. Static deploy and data refresh preserve all event snapshots and locks. Existing Dec 26 workflow and snapshot remain archived. No new workflow run is authorized merely by merging the code.

### Discreet pre-match probability mark

Each assigned or next-up match bubble may show a static, two-pixel neutral
gray line at its bottom edge. The top player originates on the left, the
bottom player on the right; the length is the favored player's estimated
win percentage across the interior. Ties and unknown ratings/races show
no mark. There is no visible number, separate legend or red/green winner
color. Screen readers receive the estimate and model basis.

Use the Fremont Open player archive ELO ratings and precisely the existing
Compare page match-level expected score (1 / (1 + 10^((opponent - player) / 400))).
ELO is trained on completed local races; the probability is a pre-match
estimate, not a rack-by-rack live probability. Display the mark only with
a known A/B race and two valid identified ELO values. Do not multiply by
race length, guess ratings, mix rating systems, or imply calibrated
guarantees. Use only the same-origin public player archive data already
fetched for race history; no Challonge/Fargo requests. Preview and
production share the implementation.
