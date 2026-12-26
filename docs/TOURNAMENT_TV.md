# Fremont Open tournament TV

The first release is a static, read-only 16:9 storybook shell using the supported
Challonge live module. It does not download, parse or poll the provider's data.
No API token, quota-consuming REST request, or separate backend is required.

- `/tv/` defaults to the December 26, 2026 8-ball tournament.
- `/tv/?t=4bs8ball122626` explicitly selects that tournament. Use Choose
  tournament to switch to another Fremont Open tournament slug or link.
- `/tv/?t=4bs8ball122626&view=standings` selects the official standings tab.
- If an official Challonge embed theme has been created, use its numeric theme
  ID in Choose tournament or append `&theme=ID`. No claim is made that a
  custom external theme has already been created.
- Full screen uses the browser's Fullscreen API where available.
- Station queue opens the official tournament in a separate tab. Choose the
  Queues tab if the account/tournament provides it. The native bracket also
  displays station assignments as provider data permits.

Do not inject CSS into the provider's cross-origin iframe or use undocumented
data sources. Verify the exact live bracket and Queues view in an up-to-date
browser before the tournament starts; older browsers may be rejected by
Challonge. This display does not claim a provider heartbeat, and an iframe load
event does not prove freshness. Keep the official module's live indication
visible and use Open native display if the embedded page fails.

## Future custom station cards

A fully custom current/next four-table scoreboard requires structured,
authoritative match and station data. The documented embed JS event interface
does not advertise a score change stream. Investigate supported event
notifications and account plan first. If implementing REST reads, use one
server-side shared cache and an explicit tournament-only request budget;
cache participants, get matches and stations in batches, reconcile assignments
by confirmed IDs, count all requests including pagination and conditional reads
until the provider clarifies quota accounting, reserve headroom for existing
historical sync, and stop on 429 or event completion. Return the last updated
timestamp and visibly label stale state. Never place API credentials in the
public frontend. Do not display invented players or fabricated assignments.
No REST collector is enabled in this release.

Provider docs:
- https://challonge.com/module/instructions
- https://kb.challonge.com/en/article/station-queue-1qqvk9x/
- https://challonge.apidog.io/broadcasted-events-1726920m0
- https://challonge.com/news/changes-to-challonge-api-access

## Verify locally

Serve `frontend/public` with a local HTTP server; open `/tv/` in a supported
browser. Check responsive layout, fullscreen, standings toggle, and tournament
switching. Run `node --test tests/tv_display.test.mjs` for URL, validation,
date, and quota-safe integration checks. The native module does not depend on
the site's static historical dataset.
