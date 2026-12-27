import {FALLBACK,selectEvent,snapshotName,bracketUrl} from "./events.mjs?v=1";
import {verifiedFinalRows} from "./verified-standings.mjs?v=2";
import {makeHistoryLoader,historyPairKey} from "./history.mjs?v=2";
import {matchPrediction} from "./race-prediction.mjs?v=1";
// The TV polls only Fremont Open's same-origin sanitized static snapshot.
// All provider REST traffic is collected centrally; no iframe, no credentials.
export const TOURNAMENT = "4bs8ball122626";
export const SNAPSHOT = "live-" + TOURNAMENT + ".json";
export const CYCLE = 10000;
export const PAGE_SIZE = 4;
const names = ["Table 1","Table 2","Table 3","Table 4"];

export function roundLabel(round) {
  if (!Number.isInteger(round) || round === 0) return "Round unknown";
  return (round < 0 ? "Losers" : "Winners") + " round " + Math.abs(round);
}

// The official station queue displays suggested_play_order as its numeric
// match number. The snapshot already contains that field as order.
export function bracketSide(round) {
  return !Number.isInteger(round) || round===0 ? "" : round>0 ? "bracket-a" : "bracket-b";
}

export function matchRace(m, event) {
  const side=bracketSide(m?.round);
  const race=side==="bracket-a" ? event?.race_a : side==="bracket-b" ? event?.race_b : null;
  const label=side==="bracket-a" ? "A SIDE" : side==="bracket-b" ? "B SIDE" : "SIDE TBD";
  return label + " · " + (Number.isInteger(race) && race>0 && race<=99 ? "RACE TO "+race : "RACE TBD");
}

export function matchLabel(m) {
  const n=m?.order;
  return roundLabel(m?.round) + " • " + (Number.isSafeInteger(n) && n>0 ? "Match #"+n : "Match number unavailable");
}

export function tablePresentation(t) {
  if(t.status==="waiting" && t.reason==="not_listed" && t.match===null)
    return {style:"free-play",badge:"OPEN PLAY",message:"Open to play",detail:"Outside tournament rotation"};
  if(t.status==="available")
    return {style:"available",badge:"AVAILABLE",message:"Awaiting next match",detail:"Tournament table"};
  return {style:t.status,badge:t.status,message:"Waiting for verified match",detail:""};
}

export function isValid(data, tournament=TOURNAMENT) {
  const pair = row => row && Array.isArray(row.players) && row.players.length === 2 &&
    row.players.every(p => p && typeof p.name === "string" && p.name.trim().length > 0);
  return data && data.schema === 1 && data.tournament === tournament &&
    Number.isFinite(Date.parse(data.as_of)) && Array.isArray(data.tables) &&
    data.tables.length === 4 && data.tables.every((t,i) => t.table === names[i] &&
      ["assigned","available","waiting"].includes(t.status) &&
      (t.status === "assigned" ? pair(t.match) : t.match === null)) &&
    Array.isArray(data.ready) && data.ready.every(pair);
}

export function freshness(data, now=Date.now(),tournament=TOURNAMENT) {
  if (!isValid(data,tournament)) return "Connecting";
  const age = (now - Date.parse(data.as_of))/1000;
  if (age < -60) return "Stale";
  if (data.phase === "complete") return "Finished";
  return age > Math.max(60, Number(data.refresh_seconds || 300)+90) ? "Stale" : "Updated";
}

export function displayName(name) { return name.replace(/\s*\*+\s*$/, "").trim() || "Unknown player"; }

export function eventConfig(data) {
  const e=data?.event;
  if(e && [8,9].includes(e.ball) && [e.race_a,e.race_b].every(n=>Number.isInteger(n)&&n>0&&n<=99) && typeof e.break_rule==="string" && e.break_rule.length<=50) return e;
  return {ball:8,race_a:2,race_b:2,break_rule:"Loser breaks"};
}
export function bracketProgress(data) {
  const p=data?.progress;
  if(!p || !Number.isInteger(p.completed) || !Number.isInteger(p.total) || p.total<=0 || p.completed<0 || p.completed>p.total) return null;
  return {percent:Math.round(100*p.completed/p.total),completed:p.completed,total:p.total};
}
export function nextMatches(ready) { return ready.slice(0,PAGE_SIZE); }
export function readMode(search) {
  const value = new URLSearchParams(search).get("view");
  return value==="next"?"tables":["tables","standings","cycle"].includes(value)?value:"cycle";
}
export function nextView(mode,current) {
  return mode==="cycle" ? (current==="tables"?"standings":"tables") : mode;
}

// Completed snapshots override every requested live view, including fixed URLs.
export function effectiveMode(mode,data,tournament=TOURNAMENT){
  return isValid(data,tournament)&&data.phase==="complete"?"standings":mode;
}
export const STANDINGS_LIMIT=32;
export function eventDate(event){
  return new Date(event.starts_at).toLocaleDateString("en-US",{timeZone:"America/Los_Angeles",weekday:"short",month:"short",day:"numeric",year:"numeric"});
}
export function standingsRows(data){
  if(!Array.isArray(data?.standings)||data.standings.length!==data.participant_count||
     !data.standings.every(p=>typeof p?.name==="string"&&p.name.trim()&&
       (p.rank===null||(Number.isSafeInteger(p.rank)&&p.rank>0))))return [];
  return [...(verifiedFinalRows(data)||data.standings)].sort((a,b)=>(a.rank??Infinity)-(b.rank??Infinity)||a.name.localeCompare(b.name));
}
export function standingsColumns(rows){
  const shown=rows.slice(0,STANDINGS_LIMIT), split=Math.ceil(shown.length/2);
  return {columns:[shown.slice(0,split),shown.slice(split)],shown:shown.length,total:rows.length,rows:split};
}
export function elapsedLabel(iso,now=Date.now(),asOf=now){
  const time=Date.parse(iso);
  if(!Number.isFinite(time)||time>asOf||!Number.isFinite(asOf))return "";
  const minutes=Math.max(0,Math.floor((Math.min(now,asOf)-time)/60000));
  return minutes<1?"<1m":minutes+"m";
}
export function todayRecord(p){
  return [p?.today_wins,p?.today_losses].every(n=>Number.isSafeInteger(n)&&n>=0)
    ? p.today_wins+"-"+p.today_losses : "-";
}

function init(doc, win) {
  const el = id => doc.getElementById(id);
  const preview=doc.documentElement.dataset.tvPreview==="true";
  let snapshot = null, selected=FALLBACK, manifestCheck=0, previewFixture=null;
  const requested=new URLSearchParams(win.location.search).get("event");
  const mode=readMode(win.location.search);
  let view=mode==="cycle"?"tables":mode;
  let rankArchive=new Map(), rankPending=false, rankRetry=0;
  let busy = false;
  let lastSignature = "";
  const archive=new Map(), pending=new Set(), retryAfter=new Map();
  const loadHistory=makeHistoryLoader(async path=>{
    const res=await win.fetch(path,{cache:"default"});
    if(!res.ok)throw new Error("Historical stats unavailable");
    return res.json();
  });
  function statsFor(m){return archive.get(historyPairKey(m.players));}
  function updateHistory(){
    const matches=[...snapshot.tables.filter(t=>t.match).map(t=>t.match),...nextMatches(snapshot.ready)];
    for(const m of matches){
      const key=historyPairKey(m.players);
      if(archive.has(key)||pending.has(key)||(retryAfter.get(key)||0)>Date.now())continue;
      pending.add(key);
      loadHistory(m.players).then(stats=>{
        archive.set(key,stats);
        if(snapshot){renderTables();renderQueue();fitPlayerNames();}
      }).catch(()=>retryAfter.set(key,Date.now()+60000)).finally(()=>pending.delete(key));
    }
  }
  const node = (tag, cls, value) => {
    const n=doc.createElement(tag); if(cls)n.className=cls; if(value!==undefined)n.textContent=value; return n;
  };
  function player(p,history) {
    const n=node("div","player");
    if(Number.isInteger(p.rank) && p.rank>0){const badge=node("span","seed",String(p.rank));badge.setAttribute("aria-label","Current rank "+p.rank);n.append(badge);}
    n.append(node("span","name",displayName(p.name)));
    const box=node("span","player-history");
    box.append(node("strong","elo-value","ELO "+(history?.elo??"—")),
      node("span","career-races",history?.wins!==null&&history?.wins!==undefined&&history?.losses!==null&&history?.losses!==undefined
        ? history.wins+"–"+history.losses+" W–L" : "W–L —"));
    n.append(box);
    return n;
  }
  function pair(m, cls) {
    const n=node("div",cls);
    const stats=statsFor(m);
    n.append(player(m.players[0],stats?.players[0]),node("span","vs","vs"),player(m.players[1],stats?.players[1]));
    return n;
  }
  function predictionBar(m) {
    const p=matchPrediction(m,snapshot?.event,statsFor(m)?.players);
    if(!p)return null;
    const track=node("div","race-prediction "+p.favorite);
    track.setAttribute("role","img");
    const favorite=m.players[p.favorite==="top"?0:1];
    track.setAttribute("aria-label",displayName(favorite.name)+": estimated pre-match win chance "+p.percent+"%, "+p.basis);
    const fill=node("span","race-prediction-fill");
    fill.style.width=p.percent+"%";
    track.append(fill);
    return track;
  }
  function appendPrediction(card,m) {
    const bar=predictionBar(m);
    if(bar)card.append(bar);
  }
  function meta(m, position=null) {
    const label=node("div","match-meta match-info");
    const race=node("strong","side-race",matchRace(m,eventConfig(snapshot)));
    const number=Number.isSafeInteger(m?.order)&&m.order>0 ? "#"+m.order : "#?";
    const round=Number.isInteger(m?.round)&&m.round!==0 ? "R"+Math.abs(m.round) : "R?";
    const detail=node("span","match-id",round+" · "+number);
    detail.setAttribute("aria-label",matchLabel(m));
    if(position!==null)label.append(node("span","queue-position",position+"."));
    const h=statsFor(m)?.h2h;
    const h2h=node("span","h2h",h?"H2H "+h.a+"–"+h.b:"H2H —");
    h2h.setAttribute("aria-label",h?"Lifetime head-to-head races: top player "+h.a+", bottom player "+h.b:"Lifetime head-to-head unavailable");
    label.append(race,detail,h2h);
    const observed=elapsedLabel(m.observed_since,Date.now(),Date.parse(snapshot.as_of));
    if(observed)label.append(node("span","match-time",(position===null?"Assigned ":"Ready ")+(observed.startsWith("<")?"":"≥ ")+observed));

    return label;
  }
  function renderTables() {
    const out=el("tables");
    const released=snapshot.tables.filter(t=>t.reason==="not_listed"&&t.status==="waiting"&&!t.match);
    const active=snapshot.tables.filter(t=>!released.includes(t));
    el("released-tables").hidden=!released.length;
    el("released-tables").textContent=released.length?"OPEN TO PLAY: "+released.map(t=>t.table).join("  |  "):"";
    out.dataset.count=String(active.length);
    out.replaceChildren(...active.map(t=>{
      const presentation=tablePresentation(t);
      const card=node("article","table-card "+presentation.style+" "+bracketSide(t.match?.round));
      const title=node("div","table-title");
      title.append(node("span","",t.table),node("span","badge",presentation.badge));
      card.append(title);
      if(t.match){card.append(pair(t.match,"players"),meta(t.match));appendPrediction(card,t.match);}
      else {
        const empty=node("div","empty table-empty");
        empty.append(node("strong","empty-title",presentation.message));
        if(presentation.detail)empty.append(node("span","empty-detail",presentation.detail));
        card.append(empty);
      }
      return card;
    }));
    if(!active.length)out.append(node("p","empty","No tournament tables in rotation"));
  }
  function renderQueue() {
    const items=nextMatches(snapshot.ready);
    el("combined-view").classList.toggle("queue-sparse",items.length<=2);
    const message=snapshot.phase==="pre-start"?"Waiting for tournament start":snapshot.phase==="complete"?"Tournament complete":"No unassigned ready matches";
    el("queue-count").textContent=snapshot.ready.length?"("+snapshot.ready.length+")":"";
    const queue=el("queue");queue.replaceChildren();
    if(!items.length){queue.append(node("p","empty",message));}
    else items.forEach((m,i)=>{
      const card=node("article","next-card "+(i===0?"first":"")+" "+bracketSide(m.round));
      card.append(meta(m,i+1),pair(m,"next-pair"));appendPrediction(card,m);queue.append(card);
    });
    el("more").textContent=snapshot.ready.length>PAGE_SIZE?"Showing the next four of "+snapshot.ready.length:"Ready matches ordered by official play order";
  }
  // Size both names in every card consistently, including long player names.
  // Only measure visible TV view; mobile keeps the normal wrapping layout.
  function fitPlayerNames(){
    for(const panel of [el("combined-view")]){
      panel.style.removeProperty("--player-size");
      if(panel.hidden || !win.matchMedia("(min-width: 751px) and (orientation: landscape)").matches)continue;
      const rows=[...panel.querySelectorAll(".player")];
      if(!rows.length)continue;
      const cards=[...panel.querySelectorAll(".table-card,.next-card,.large-card")];
      const fits=()=>rows.every(r=>{
        const n=r.querySelector(".name");
        return n.scrollWidth<=n.clientWidth+1;
      }) && cards.every(c=>c.scrollHeight<=c.clientHeight+1);
      let size=Math.floor(parseFloat(win.getComputedStyle(rows[0]).fontSize));
      while(size>20 && !fits()){
        panel.style.setProperty("--player-size",--size+"px");
      }
    }
  }
  function renderStandings(){
    const all=standingsRows(snapshot), layout=standingsColumns(all);
    const board=el("rank-columns");
    board.style.setProperty("--row-count",Math.max(1,layout.rows));
    board.dataset.dense=layout.rows>12?"true":"false";
    el("standings-page").textContent=all.length?(layout.shown===layout.total?layout.total+" players":"Top "+layout.shown+" of "+layout.total):"";
    const bodies=[el("standings-rows"),el("standings-rows-right")];
    bodies.forEach((body,index)=>{
      body.replaceChildren();
      const rows=layout.columns[index];
      body.closest("table").hidden=index===1&&!rows.length;
      if(!rows.length&&index===0){const cell=node("td","rank-empty","Waiting for verified full tournament standings");cell.colSpan=7;const tr=node("tr");tr.append(cell);body.append(tr);return;}
      for(const p of rows){
        const stats=rankArchive.get(p.name);
        const side=snapshot?.phase==="complete"?"":p.today_losses===0?"A":p.today_losses===1?"B":p.today_losses>=2?"OUT":"";
        const row=node("tr",(p.rank!==null&&p.rank<=4?"leading ":"")+(side==="A"?"rank-a":side==="B"?"rank-b":side==="OUT"?"rank-out":""));
        const rank=node("td","rank-number",p.rank??"-");
        if(side){const badge=node("small","rank-side",side==="OUT"?"X":side);badge.setAttribute("aria-label",side==="OUT"?"Eliminated":side+" side");rank.append(badge);}
        row.append(rank,node("th","rank-name",displayName(p.name)),
          node("td","rank-stat today-stat",todayRecord(p)),
          node("td","rank-stat",stats?.appearances??"-"),node("td","rank-stat",stats?.elo??"-"),
          node("td","rank-stat",stats?.wins!=null&&stats?.losses!=null?stats.wins+"-"+stats.losses:"-"),
          node("td","rank-stat",stats?.top4??"-"));
        row.children[1].scope="row";body.append(row);
      }
      if(index===1&&rows.length&&rows.length<layout.rows){
        const filler=node("tr","rank-filler");filler.setAttribute("aria-hidden","true");
        const cell=node("td");cell.colSpan=7;filler.append(cell);body.append(filler);
      }
    });
    fitStandingsNames();
  }
  function fitStandingsNames(){
    const board=el("rank-columns");
    board.style.removeProperty("--rank-name-size");
    if(el("standings-view").hidden||!win.matchMedia("(min-width:751px) and (orientation:landscape)").matches)return;
    const cells=[...board.querySelectorAll(".rank-name")];
    if(!cells.length)return;
    let size=Math.floor(parseFloat(win.getComputedStyle(cells[0]).fontSize));
    while(size>13&&cells.some(c=>c.scrollWidth>c.clientWidth+1)){
      board.style.setProperty("--rank-name-size",--size+"px");
    }
  }
  function updateStandings(){
    const rows=standingsRows(snapshot).slice(0,STANDINGS_LIMIT);
    if(rankPending||Date.now()<rankRetry||!rows.some(p=>!rankArchive.has(p.name)))return;
    rankPending=true;
    loadHistory.roster(rows).then(stats=>{
      rows.forEach((p,i)=>rankArchive.set(p.name,stats[i]));
      renderStandings();
    }).catch(()=>rankRetry=Date.now()+60000).finally(()=>rankPending=false);
  }
  function renderView(){
    const finished=effectiveMode(mode,snapshot,selected.slug)==="standings"&&snapshot?.phase==="complete";
    el("full-bracket").hidden=!finished;
    el("full-bracket").href=bracketUrl(selected);
    el("bracket-shortcut").href=preview?"/tv/bracket.html":bracketUrl(selected);
    el("bracket-shortcut").hidden=false;
    doc.querySelector(".board").dataset.view=view;
    el("race-info").hidden=finished;
    el("result-heading").hidden=!finished;
    el("standings-heading").textContent=finished?"Tournament results":"Tournament rankings";
    const official=finished&&(snapshot.rank_source==="challonge-final"||verifiedFinalRows(snapshot)!==null);
    el("rank-caption").textContent=finished
      ? (official?"Official Challonge placements. Career stats from Fremont Open archive.":"Provisional bracket placements; official placements in full bracket. Career stats from Fremont Open archive.")
      : (preview?"SIMULATED event results. A = winners; B = losers. Career stats from Fremont Open archive.":"A = winners side; B = losers side; X = eliminated. Ranks provisional. Career stats from Fremont Open archive.");

    el("combined-view").hidden=view!=="tables";
    el("standings-view").hidden=view!=="standings";
    el("view-label").textContent=view==="standings"?(finished?"Tournament complete":"Tournament rankings"):"Tables & up next";
    if(view==="standings")renderStandings();
    fitPlayerNames();fitStandingsNames();
  }
  function renderBanner(){
    const e=eventConfig(snapshot||{event:selected}), p=bracketProgress(snapshot);
    el("event-date").textContent=eventDate(selected);
    el("bracket-shortcut").setAttribute("href",preview?"/tv/bracket.html":bracketUrl(selected));
    el("full-bracket").setAttribute("href",bracketUrl(selected));
    el("heading").textContent=e.ball+"-BALL";
    el("ball-number").textContent=e.ball;
    el("game-ball").classList.toggle("nine",e.ball===9);
    el("race-title").textContent="RACE "+e.race_a+"\u2013"+e.race_b;
    el("race-rules").textContent="A side "+e.race_a+" \u2022 B side "+e.race_b+" \u2022 "+e.break_rule;
    const bar=el("bracket-progress");
    if(!p){bar.removeAttribute("value");el("progress-label").textContent="Tournament progress";el("progress-percent").textContent="--%";}
    else{bar.value=p.percent;el("progress-label").textContent="Bracket progress: "+p.completed+"/"+p.total+" matches";el("progress-percent").textContent=p.percent+"%";}
  }
  function setStatus() {
    renderBanner();
    const status=el("status");
    if(preview){status.textContent="SIMULATED PREVIEW";status.className="status stale";el("as-of").textContent="Hypothetical results; real career stats";el("tournament-count").textContent=snapshot?snapshot.participant_count+" sample players":"";return;}
    const label=freshness(snapshot,Date.now(),selected.slug);
    status.textContent=label==="Stale"?"STALE":label==="Finished"?"COMPLETE":label==="Updated"?"LIVE":label;
    status.className="status "+(label==="Stale"?"stale":label==="Updated"||label==="Finished"?"fresh":"");
    if(snapshot){el("as-of").textContent="Last verified "+new Date(snapshot.as_of).toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit",timeZone:"America/Los_Angeles"})+" PT";el("tournament-count").textContent=snapshot.participant_count+" registered";}
  }
  async function check() {
    if(busy)return;busy=true;
    try{
      if(preview){
        if(!previewFixture)previewFixture=await import("./preview-fixture.mjs?v=1");
        if(!snapshot){selected=previewFixture.PREVIEW_EVENT;snapshot=previewFixture.createPreviewSnapshot();renderView();renderTables();renderQueue();renderStandings();updateHistory();updateStandings();}
        setStatus();return;
      }
      if(Date.now()>=manifestCheck){
        manifestCheck=Date.now()+60000;
        try{
          const manifest=await win.fetch("events.json",{cache:"no-store"});
          if(manifest.ok){
            const choice=selectEvent(await manifest.json(),Date.now(),requested);
            if(choice&&choice.slug!==selected.slug){
              selected=choice;snapshot=null;lastSignature="";view=mode==="standings"?"standings":"tables";
              el("tables").replaceChildren(node("p","empty","Waiting for "+choice.ball+"-ball tournament"));
              el("queue").replaceChildren();el("released-tables").hidden=true;
              el("as-of").textContent="No verified snapshot yet";el("tournament-count").textContent="";
              renderView();setStatus();
            }else if(choice){selected=choice;}
          }
        }catch{}
      }
      const response=await win.fetch(snapshotName(selected)+"?v="+Date.now(),{cache:"no-store"});
      if(!response.ok)throw new Error("No snapshot");
      const data=await response.json();
      if(!isValid(data,selected.slug))throw new Error("Invalid snapshot");
      const signature=JSON.stringify([data.tables,data.ready,data.phase,data.event,data.standings,data.rank_source]);
      const wasComplete=snapshot?.phase==="complete";
      snapshot=data;
      if(effectiveMode(mode,snapshot,selected.slug)==="standings"&&snapshot.phase==="complete"){
        if(!wasComplete){view="standings";renderView();}
      }else if(wasComplete){view=mode==="cycle"?"tables":mode;renderView();}
      updateStandings();
      if(signature!==lastSignature){renderStandings();if(data.phase!=="complete"){renderTables();renderQueue();fitPlayerNames();}lastSignature=signature;}
      if(data.phase!=="complete")updateHistory();
    }catch(e){console.warn("TV update failed",e);if(!snapshot){el("status").textContent="Waiting for first verified snapshot";el("status").className="status stale";renderBanner();return;}}
    finally{busy=false;}
    setStatus();
  }
  const full=el("fullscreen");
  if(!doc.fullscreenEnabled)full.hidden=true;
  full.addEventListener("click",async()=>{try{if(doc.fullscreenElement)await doc.exitFullscreen();else await doc.documentElement.requestFullscreen();}catch{full.textContent="Use browser full screen";}});
  doc.addEventListener("fullscreenchange",()=>{full.setAttribute("aria-pressed",String(Boolean(doc.fullscreenElement)));full.textContent=doc.fullscreenElement?"⛶ Exit full screen":"⛶ Full screen";});
  renderView();check();win.setInterval(check,CYCLE);win.setInterval(()=>{if(snapshot)setStatus();},15000);
  win.setInterval(()=>{
    const currentMode=effectiveMode(mode,snapshot,selected.slug);
    if(currentMode!=="cycle")return;
    let next=nextView(currentMode,view);
    if(next==="standings"&&!standingsRows(snapshot).length)next="tables";
    view=next;renderView();
  },20000);
  // Keyboard navigation across the two slides, unless results have completed.
  doc.addEventListener("keydown",event=>{
    if(!["ArrowLeft","ArrowRight"].includes(event.key)||!snapshot||snapshot.phase==="complete"||mode!=="cycle"||!standingsRows(snapshot).length)return;
    event.preventDefault();view=nextView("cycle",view);renderView();
  });
  win.addEventListener("resize",()=>{fitPlayerNames();fitStandingsNames();});win.addEventListener("online",check);doc.addEventListener("visibilitychange",()=>{if(!doc.hidden)check();});
}
if(typeof document!=="undefined")init(document,window);
