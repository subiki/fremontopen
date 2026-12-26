// Native embeds update via Challonge. This page never calls the REST API,
// reads iframe internals, or refreshes automatically.
export const ORIGIN = "https://fremontopen.challonge.com";
export const DEFAULT_TOURNAMENT = "4bs8ball122626";

export function parseTournament(raw) {
  const input = String(raw || "").trim();
  if (!input) return null;
  const pattern = /^[a-z0-9][a-z0-9_-]{0,79}$/i;
  if (pattern.test(input)) return input;
  try {
    const u = new URL(input);
    if (u.origin !== ORIGIN || u.username || u.password) return null;
    const m = u.pathname.match(/^\/([a-z0-9][a-z0-9_-]{0,79})(?:\/module)?\/?$/i);
    return m ? m[1] : null;
  } catch { return null; }
}

export function parseTheme(raw) {
  const value = String(raw || "").trim();
  return /^\d{1,10}$/.test(value) && Number(value) > 0 ? value : "";
}

export function moduleURL(tournament, view = "bracket", theme = "") {
  const slug = parseTournament(tournament);
  if (!slug) throw new Error("Invalid Fremont Open tournament");
  const url = new URL("/" + slug + "/module", ORIGIN);
  url.searchParams.set("scale_to_fit", "1");
  url.searchParams.set("show_tournament_name", "0");
  url.searchParams.set("show_live_status", "1");
  url.searchParams.set("show_standings", "1");
  if (view === "standings") url.searchParams.set("tab", "standings");
  const themeId = parseTheme(theme);
  if (themeId) url.searchParams.set("theme", themeId);
  return url.href;
}

export function describeTournament(slug) {
  const match = slug.match(/^4bs(8|9)ball(\d{2})(\d{2})(\d{2})$/i);
  if (!match) return { name: slug, date: "Custom tournament" };
  const [, ball, mo, day, yr] = match;
  const year = 2000 + Number(yr);
  const date = new Date(Date.UTC(year, Number(mo) - 1, Number(day)));
  if (date.getUTCMonth() !== Number(mo)-1 || date.getUTCDate() !== Number(day)) return { name: slug, date: "Custom tournament" };
  return { name: ball + "-ball tournament", date: new Intl.DateTimeFormat("en-US",{month:"long",day:"numeric",year:"numeric",timeZone:"UTC"}).format(date) };
}

export function init(doc, win) {
  const el = id => doc.getElementById(id);
  const qs = new URLSearchParams(win.location.search);
  let tournament = parseTournament(qs.get("t")) || DEFAULT_TOURNAMENT;
  let theme = parseTheme(qs.get("theme"));
  let view = qs.get("view") === "standings" ? "standings" : "bracket";
  const frame = el("live-frame");
  const eventInput = el("event-input");
  const themeInput = el("theme-input");
  const error = el("error");

  function render() {
    const href = moduleURL(tournament, view, theme);
    const label = describeTournament(tournament);
    el("event-title").textContent = label.name;
    el("event-date").textContent = label.date;
    if (frame.getAttribute("src") !== href) frame.setAttribute("src",href);
    frame.title = view === "standings" ? "Official Challonge tournament standings" : "Official Challonge tournament bracket";
    el("direct").href = href;
    el("queue").href = ORIGIN + "/" + tournament;
    for (const mode of ["bracket","standings"]) {
      el(mode).classList.toggle("active", view === mode);
      el(mode).setAttribute("aria-pressed", String(view === mode));
    }
    eventInput.value = tournament;
    themeInput.value = theme;
    const next = new URL(win.location.href);
    next.searchParams.set("t", tournament);
    if (theme) next.searchParams.set("theme",theme); else next.searchParams.delete("theme");
    if (view === "standings") next.searchParams.set("view",view); else next.searchParams.delete("view");
    win.history.replaceState(null, "", next.href);
  }
  for (const mode of ["bracket","standings"]) {
    el(mode).addEventListener("click", () => { if (view !== mode) { view = mode; render(); } });
  }
  el("tournament-form").addEventListener("submit", event => {
    event.preventDefault();
    const next = parseTournament(eventInput.value);
    if (!next) { error.textContent = "Enter a Fremont Open Challonge tournament slug or link."; return; }
    tournament = next;
    view = "bracket";
    error.textContent = "";
    el("settings").open = false;
    render();
  });
  el("apply-theme").addEventListener("click", () => {
    const value = themeInput.value.trim();
    const next = parseTheme(value);
    if (value && !next) { error.textContent = "Enter a positive numeric Challonge theme ID."; return; }
    theme = next;
    error.textContent = "";
    el("settings").open = false;
    render();
  });
  const fullscreen = el("fullscreen");
  if (!doc.fullscreenEnabled) fullscreen.hidden = true;
  fullscreen.addEventListener("click", async () => {
    try {
      if (doc.fullscreenElement) await doc.exitFullscreen();
      else await doc.documentElement.requestFullscreen();
    } catch { fullscreen.textContent = "Use browser full screen"; }
  });
  doc.addEventListener("fullscreenchange", () => {
    fullscreen.setAttribute("aria-pressed", String(Boolean(doc.fullscreenElement)));
    fullscreen.textContent = doc.fullscreenElement ? "⛶ Exit full screen" : "⛶ Full screen";
  });
  render();
}

if (typeof document !== "undefined") init(document, window);
