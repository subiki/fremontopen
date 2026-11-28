import axios from "axios";
import { compareLeaderboardPlayers, getLeaderboardMetric } from "./leaderboardMetrics";
import { readMatchPages } from "./matchPages";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const STATIC_DATA = process.env.REACT_APP_STATIC_DATA === "true";
export const API = STATIC_DATA ? "" : `${BACKEND_URL}/api`;

let cachePromise = null;
let versionPromise = null;
let playersIndexPromise = null;
let tournamentsIndexPromise = null;
let playerLookupPromise = null;
let tournamentSearchPromise = null;
const filePromises = new Map();

const appendAssetVersion = (path, version) => {
  if (!version) return path;
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}v=${encodeURIComponent(version)}`;
};

const loadAssetVersion = () => {
  if (!versionPromise) {
    const base = process.env.PUBLIC_URL || "";
    versionPromise = fetch(`${base}/data/version.json`, { cache: "no-cache" })
      .then((response) => {
        if (!response.ok) return "";
        return response.json();
      })
      .then((payload) => payload?.asset_version || payload?.generated_at || "")
      .catch(() => "");
  }
  return versionPromise;
};

const loadCache = () => {
  if (!cachePromise) {
    const base = process.env.PUBLIC_URL || "";
    cachePromise = loadAssetVersion().then((version) =>
      fetch(`${base}/${appendAssetVersion("data/cache.json", version)}`).then((response) => {
        if (!response.ok) throw new Error("Static data cache is missing");
        return response.json();
      })
    );
  }
  return cachePromise;
};

const loadDataFile = (path) => {
  if (!path) return Promise.resolve(null);
  if (!filePromises.has(path)) {
    const base = process.env.PUBLIC_URL || "";
    filePromises.set(
      path,
      loadAssetVersion().then((version) =>
        fetch(`${base}/${appendAssetVersion(path, version)}`).then((response) => {
          if (!response.ok) throw new Error(`Static data file is missing: ${path}`);
          return response.json();
        })
      ).catch((error) => {
        filePromises.delete(path);
        throw error;
      })
    );
  }
  return filePromises.get(path);
};

const loadPlayersIndex = async (cache) => {
  if (cache.players && cache.data_files?.players) {
    return {
      players: cache.players,
      files: cache.data_files.players,
    };
  }
  if (!playersIndexPromise) {
    playersIndexPromise = loadDataFile(cache.data_files?.players_index).then((payload) => ({
      players: payload?.players || [],
      files: payload?.files || {},
    }));
  }
  return playersIndexPromise;
};

const loadTournamentsIndex = async (cache) => {
  if (cache.tournaments && cache.data_files?.tournaments) {
    return {
      tournaments: cache.tournaments,
      files: cache.data_files.tournaments,
    };
  }
  if (!tournamentsIndexPromise) {
    tournamentsIndexPromise = loadDataFile(cache.data_files?.tournaments_index).then((payload) => ({
      tournaments: payload?.tournaments || [],
      files: payload?.files || {},
    }));
  }
  return tournamentsIndexPromise;
};

const loadPlayerLookup = async (cache) => {
  if (cache.player_lookup) return cache.player_lookup;
  const file = cache.data_files?.player_search_index;
  if (file) {
    if (!playerLookupPromise) {
      playerLookupPromise = loadDataFile(file).then((payload) => payload || []);
    }
    return playerLookupPromise;
  }
  return (await loadPlayersIndex(cache)).players.map(({ name, nickname, wins, losses, fargo }) => ({
    name,
    nickname,
    wins,
    losses,
    fargo,
  }));
};

const loadTournamentSearchIndex = async (cache) => {
  if (cache.tournament_search) return cache.tournament_search;
  const file = cache.data_files?.tournament_search_index;
  if (file) {
    if (!tournamentSearchPromise) {
      tournamentSearchPromise = loadDataFile(file).then((payload) => payload || []);
    }
    return tournamentSearchPromise;
  }
  return (await loadTournamentsIndex(cache)).tournaments.map(({ id, name, game, state, winner }) => ({
    id,
    name,
    game,
    state,
    winner,
  }));
};

const loadSeasonStandings = async (cache) => {
  if (cache.season_standings) return cache.season_standings;
  const file = cache.data_files?.season_standings;
  return (file && await loadDataFile(file)) || [];
};

const loadH2HHeatmap = async (cache) => {
  if (cache.h2h_heatmap) return cache.h2h_heatmap;
  const file = cache.data_files?.h2h_heatmap;
  return (file && await loadDataFile(file)) || { players: [], matrix: [], top_pairs: [] };
};

const loadRecentMatches = async (cache) => {
  if (cache.recent_matches) return cache.recent_matches;
  const file = cache.data_files?.recent_matches;
  return (file && await loadDataFile(file)) || [];
};

const loadRivalryIndex = async (cache) => {
  if (cache.rivalry_index) return cache.rivalry_index;
  const file = cache.data_files?.rivalry_index;
  return (file && await loadDataFile(file)) || [];
};

const loadTournamentDurationGroups = async (cache) => {
  if (cache.tournament_duration_groups) return cache.tournament_duration_groups;
  const file = cache.data_files?.tournament_duration_groups;
  return (file && await loadDataFile(file)) || [];
};

const loadSingleTournamentOverperformers = async (cache) => {
  if (cache.single_tournament_overperformers) return cache.single_tournament_overperformers;
  const file = cache.data_files?.single_tournament_overperformers;
  return (file && await loadDataFile(file)) || [];
};

const notFound = (detail = "Not found") => {
  const error = new Error(detail);
  error.response = { status: 404, data: { detail } };
  throw error;
};

const decodePathPart = (value = "") => decodeURIComponent(value.replace(/\+/g, "%20"));
const nameKey = (value = "") => String(value).trim().toLocaleLowerCase();

const resolvePlayerName = async (cache, name) => {
  const key = nameKey(name);
  const playersIndex = await loadPlayersIndex(cache);
  if (cache.player_details?.[name] || playersIndex.files?.[name]) return name;
  return playersIndex.players.find((player) => nameKey(player.name) === key)?.name || null;
};

const expectedElo = (ratingA = 1500, ratingB = 1500) =>
  1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));

const compareOdds = (pa, pb) => {
  const ratingA = pa.elo_rating || 1500;
  const ratingB = pb.elo_rating || 1500;
  const aOdds = expectedElo(ratingA, ratingB);
  const aProbability = Math.round(aOdds * 1000) / 10;
  const bProbability = Math.round((1 - aOdds) * 1000) / 10;
  return {
    a_win_probability: aProbability,
    b_win_probability: bProbability,
    a_rating: ratingA,
    b_rating: ratingB,
    rating_gap: ratingA - ratingB,
    favorite: aProbability >= bProbability ? pa.name : pb.name,
    basis: "ELO",
  };
};

const parseRackScore = (score = "") => {
  const numbers = String(score).match(/\d+/g)?.map(Number).filter((value) => Number.isFinite(value)) || [];
  if (numbers.length < 2) return null;
  const [left, right] = numbers;
  if (left === 0 && right === 0) return null;
  return {
    winner_racks: Math.max(left, right),
    loser_racks: Math.min(left, right),
  };
};

const resolvePlayerFiles = (playersIndex, canonicalName) => {
  const fileEntry = playersIndex?.files?.[canonicalName];
  if (!fileEntry) return null;
  if (typeof fileEntry === "string") {
    return {
      bundle: fileEntry,
      detail: fileEntry,
      extras: fileEntry,
      matches: fileEntry,
      history: fileEntry,
    };
  }
  return fileEntry;
};

const loadTournamentDetail = async (cache, id) => {
  if (cache.tournament_details?.[id]) return cache.tournament_details[id];
  const tournamentsIndex = await loadTournamentsIndex(cache);
  const file = tournamentsIndex.files?.[id];
  return (file && await loadDataFile(file)) || null;
};

const loadPlayerBundle = async (cache, name) => {
  const playersIndex = await loadPlayersIndex(cache);
  const canonicalName = await resolvePlayerName(cache, name);
  if (!canonicalName) return null;
  if (cache.player_details?.[canonicalName] || cache.player_extras?.[canonicalName]) {
    return {
      detail: cache.player_details?.[canonicalName],
      extras: cache.player_extras?.[canonicalName],
    };
  }
  const files = resolvePlayerFiles(playersIndex, canonicalName);
  if (!files) return null;
  if (files.bundle) return loadDataFile(files.bundle);

  const [detail, extras] = await Promise.all([
    loadDataFile(files.detail),
    loadDataFile(files.extras),
  ]);
  return { detail, extras };
};

const loadPlayerMatches = async (cache, name, page = null) => {
  const playersIndex = await loadPlayersIndex(cache);
  const canonicalName = await resolvePlayerName(cache, name);
  if (!canonicalName) return null;
  if (cache.player_details?.[canonicalName]?.matches) {
    return readMatchPages(cache.player_details[canonicalName].matches, loadDataFile, page);
  }
  const files = resolvePlayerFiles(playersIndex, canonicalName);
  if (!files) return null;
  if (files.bundle) {
    const bundle = await loadDataFile(files.bundle);
    return readMatchPages(bundle?.detail?.matches || [], loadDataFile, page);
  }
  return readMatchPages(await loadDataFile(files.matches), loadDataFile, page);
};

const loadPlayerHistory = async (cache, name) => {
  const playersIndex = await loadPlayersIndex(cache);
  const canonicalName = await resolvePlayerName(cache, name);
  if (!canonicalName) return null;
  const files = resolvePlayerFiles(playersIndex, canonicalName);
  if (!files) return null;
  if (files.bundle) {
    const bundle = await loadDataFile(files.bundle);
    return {
      wins_over_time: bundle?.extras?.wins_over_time || [],
      elo_history: bundle?.extras?.elo?.history || [],
      form: bundle?.extras?.form || { window: null, history: [], latest: null },
    };
  }
  return loadDataFile(files.history);
};

const comparePlayers = async (cache, a, b) => {
  const playersIndex = await loadPlayersIndex(cache);
  const canonicalA = await resolvePlayerName(cache, a);
  const canonicalB = await resolvePlayerName(cache, b);
  const pa = canonicalA ? playersIndex.players.find((p) => p.name === canonicalA) : null;
  const pb = canonicalB ? playersIndex.players.find((p) => p.name === canonicalB) : null;
  if (!pa || !pb) notFound("One or both players not found");
  const [matchesA, matchesB] = await Promise.all([
    loadPlayerMatches(cache, canonicalA),
    loadPlayerMatches(cache, canonicalB),
  ]);
  if (!matchesA || !matchesB) notFound("One or both players not found");

  const h2hMatches = (matchesA || [])
    .filter(
      (m) =>
        (m.winner_name === canonicalA && m.loser_name === canonicalB) ||
        (m.winner_name === canonicalB && m.loser_name === canonicalA)
    );
  const aWins = h2hMatches.filter((m) => m.winner_name === canonicalA).length;
  const bWins = h2hMatches.filter((m) => m.winner_name === canonicalB).length;
  const rackStats = h2hMatches.reduce(
    (acc, match) => {
      const parsed = parseRackScore(match.scores);
      if (!parsed) return acc;
      acc.scored_races += 1;
      if (match.winner_name === canonicalA) {
        acc.a_racks_won += parsed.winner_racks;
        acc.a_racks_lost += parsed.loser_racks;
        acc.b_racks_won += parsed.loser_racks;
        acc.b_racks_lost += parsed.winner_racks;
      } else {
        acc.b_racks_won += parsed.winner_racks;
        acc.b_racks_lost += parsed.loser_racks;
        acc.a_racks_won += parsed.loser_racks;
        acc.a_racks_lost += parsed.winner_racks;
      }
      return acc;
    },
    { scored_races: 0, a_racks_won: 0, a_racks_lost: 0, b_racks_won: 0, b_racks_lost: 0 }
  );
  const odds = compareOdds(pa, pb);

  const opponentRecord = (name, detail) => {
    const record = {};
    (detail || []).forEach((match) => {
      const opponent = match.winner_name === name ? match.loser_name : match.winner_name;
      if (!opponent) return;
      record[opponent] ||= { w: 0, l: 0 };
      if (match.winner_name === name) record[opponent].w += 1;
      else record[opponent].l += 1;
    });
    return record;
  };

  const recA = opponentRecord(canonicalA, matchesA);
  const recB = opponentRecord(canonicalB, matchesB);
  const common = Object.keys(recA)
    .filter((opponent) => opponent !== canonicalA && opponent !== canonicalB && recB[opponent])
    .sort();

  return {
    a: pa,
    b: pb,
    h2h: { a_wins: aWins, b_wins: bWins, matches: h2hMatches, odds },
    race_stats: {
      races_played: h2hMatches.length,
      scored_races: rackStats.scored_races,
      a_race_wins: aWins,
      b_race_wins: bWins,
      a_racks_won: rackStats.a_racks_won,
      a_racks_lost: rackStats.a_racks_lost,
      b_racks_won: rackStats.b_racks_won,
      b_racks_lost: rackStats.b_racks_lost,
      elo_odds: odds,
    },
    common_opponents: common.map((opponent) => ({
      opponent,
      a: recA[opponent],
      b: recB[opponent],
    })),
  };
};

const staticGet = async (path, config = {}) => {
  const cache = await loadCache();
  const params = config.params || {};

  if (path === "/sync/status") return { data: cache.sync_status };
  if (path === "/stats") return { data: cache.stats };
  if (path === "/seasons") return { data: await loadSeasonStandings(cache) };
  if (path === "/analytics/h2h-heatmap") return { data: await loadH2HHeatmap(cache) };
  if (path === "/analytics/recent-matches") return { data: await loadRecentMatches(cache) };
  if (path === "/analytics/rivalry-index") return { data: await loadRivalryIndex(cache) };
  if (path === "/analytics/tournament-duration-groups") return { data: await loadTournamentDurationGroups(cache) };
  if (path === "/analytics/single-tournament-overperformers") return { data: await loadSingleTournamentOverperformers(cache) };
  if (path === "/tournaments") return { data: (await loadTournamentsIndex(cache)).tournaments };
  if (path.startsWith("/tournaments/")) {
    const id = decodePathPart(path.split("/")[2]);
    return { data: (await loadTournamentDetail(cache, id)) || notFound("Tournament not found") };
  }
  if (path === "/players") {
    const playersIndex = await loadPlayersIndex(cache);
    const q = (params.q || "").toLowerCase();
    const players = q
      ? playersIndex.players.filter((p) =>
          p.name.toLowerCase().includes(q)
          || (p.nickname || "").toLowerCase().includes(q)
        )
      : playersIndex.players;
    return { data: players };
  }
  if (path === "/players/lookup") {
    return { data: await loadPlayerLookup(cache) };
  }
  if (path.startsWith("/players/") && path.endsWith("/extras")) {
    const name = decodePathPart(path.slice("/players/".length, -"/extras".length));
    const bundle = await loadPlayerBundle(cache, name);
    return { data: bundle?.extras || notFound("Player not found") };
  }
  if (path.startsWith("/players/") && path.endsWith("/matches")) {
    const name = decodePathPart(path.slice("/players/".length, -"/matches".length));
    return { data: (await loadPlayerMatches(cache, name, params.page ?? null)) || notFound("Player not found") };
  }
  if (path.startsWith("/players/") && path.endsWith("/history")) {
    const name = decodePathPart(path.slice("/players/".length, -"/history".length));
    return { data: (await loadPlayerHistory(cache, name)) || notFound("Player not found") };
  }
  if (path.startsWith("/players/") && path.endsWith("/claim-info")) {
    return { data: { claimed: false } };
  }
  if (path.startsWith("/players/")) {
    const name = decodePathPart(path.slice("/players/".length));
    const bundle = await loadPlayerBundle(cache, name);
    return { data: bundle?.detail || notFound("Player not found") };
  }
  if (path === "/leaderboard") {
    const metric = getLeaderboardMetric("wins");
    const sortedPlayers = [...(await loadPlayersIndex(cache)).players]
      .sort((left, right) => compareLeaderboardPlayers(metric, left, right));
    return { data: sortedPlayers.slice(0, params.limit || 25) };
  }
  if (path === "/search") {
    const [playerLookup, tournamentSearch] = await Promise.all([
      loadPlayerLookup(cache),
      loadTournamentSearchIndex(cache),
    ]);
    const q = (params.q || "").trim().toLowerCase();
    const limit = params.limit || 10;
    if (!q) return { data: { players: [], tournaments: [] } };
    return {
      data: {
        players: playerLookup
          .filter((p) =>
            p.name.toLowerCase().includes(q)
            || (p.nickname || "").toLowerCase().includes(q)
          )
          .slice(0, limit)
          .map(({ name, nickname, wins, losses, fargo }) => ({ name, nickname, wins, losses, fargo })),
        tournaments: tournamentSearch
          .filter((t) => (t.name || "").toLowerCase().includes(q))
          .slice(0, limit)
          .map(({ id, name, game, state }) => ({ id, name, game, state })),
      },
    };
  }
  if (path.startsWith("/compare/")) {
    const [, , a, b] = path.split("/");
    return { data: await comparePlayers(cache, decodePathPart(a), decodePathPart(b)) };
  }
  notFound();
};

const staticMutation = async () => {
  throw new Error("This static demo build does not support writes");
};

export const api = STATIC_DATA
  ? { get: staticGet, post: staticMutation, put: staticMutation, delete: staticMutation }
  : axios.create({ baseURL: API });

export const fetchStats = () => api.get("/stats").then((r) => r.data);
export const fetchSeasonStandings = () => api.get("/seasons").then((r) => r.data);
export const fetchH2HHeatmap = () => api.get("/analytics/h2h-heatmap").then((r) => r.data);
export const fetchRecentMatches = () => api.get("/analytics/recent-matches").then((r) => r.data);
export const fetchRivalryIndex = () => api.get("/analytics/rivalry-index").then((r) => r.data);
export const fetchTournamentDurationGroups = () => api.get("/analytics/tournament-duration-groups").then((r) => r.data);
export const fetchSingleTournamentOverperformers = () => api.get("/analytics/single-tournament-overperformers").then((r) => r.data);
export const fetchTournaments = () => api.get("/tournaments").then((r) => r.data);
export const fetchTournament = (id) => api.get(`/tournaments/${id}`).then((r) => r.data);
export const fetchPlayers = (q = "") =>
  api.get("/players", { params: q ? { q } : {} }).then((r) => r.data);
export const fetchPlayerLookup = () =>
  api.get("/players/lookup").then((r) => r.data);
export const fetchPlayer = (name) =>
  api.get(`/players/${encodeURIComponent(name)}`).then((r) => r.data);
export const fetchPlayerHistory = (name) =>
  api.get(`/players/${encodeURIComponent(name)}/history`).then((r) => r.data);
export const fetchLeaderboard = (limit = 25) =>
  api.get("/leaderboard", { params: { limit } }).then((r) => r.data);
export const fetchSyncStatus = () => api.get("/sync/status").then((r) => r.data);

export const fetchPlayerMatchPage = async (name, page = 0) => {
  const response = await api.get(`/players/${encodeURIComponent(name)}/matches`, { params: STATIC_DATA ? { page } : {} });
  if (STATIC_DATA) return response.data;
  return { ...(await readMatchPages(response.data, loadDataFile, page)), allMatches: response.data };
};
