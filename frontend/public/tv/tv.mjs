import {verifiedFinalRows} from "./verified-standings.mjs?v=1";
import {makeHistoryLoader,historyPairKey} from "./history.mjs?v=2";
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

export function isValid(data) {
  const pair = row => row && Array.isArray(row.players) && row.players.length === 2 &&
    row.players.every(p => p && typeof p.name === "string" && p.name.trim().length > 0);
  return data && data.schema === 1 && data.tournament === TOURNAMENT &&
    Number.isFinite(Date.parse(data.as_of)) && Array.isArray(data.tables) &&
    data.tables.length === 4 && data.tables.every((t,i) => t.table === names[i] &&
      ["assigned","available","waiting"].includes(t.status) &&
      (t.status === "assigned" ? pair(t.match) : t.match === null)) &&
    Array.isArray(data.ready) && data.ready.every(pair);
}

export function freshness(data, now=Date.now()) {
  if (!isValid(data)) return "Connecting";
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
  return ["tables","next","standings","cycle"].includes(value) ? value : "tables";
}
export function nextView(mode,current) {
  return mode==="cycle" ? ({tables:"standings",standings:"next",next:"tables"}[current]||"tables") : mode;
}

// Completed snapshots override every requested live view, including fixed URLs.
export function effectiveMode(mode,data){
  return isValid(data)&&data.phase==="complete"?"standings":mode;
}
export const STANDINGS_PAGE_SIZE=6;
export function standingsRows(data){
  if(!Array.isArray(data?.standings)||data.standings.length!==data.participant_count||
     !data.standings.every(p=>typeof p?.name==="string"&&p.name.trim()&&
       (p.rank===null||(Number.isSafeInteger(p.rank)&&p.rank>0))))return [];
  return [...(verifiedFinalRows(data)||data.standings)].sort((a,b)=>(a.rank??Infinity)-(b.rank??Infinity)||a.name.localeCompare(b.name));
}
export function standingsPage(rows,page){
  const pages=Math.max(1,Math.ceil(rows.length/STANDINGS_PAGE_SIZE));
  const index=((page%pages)+pages)%pages;
  return {rows:rows.slice(index*STANDINGS_PAGE_SIZE,(index+1)*STANDINGS_PAGE_SIZE),index,pages};
}

function init(doc, win) {
  const el = id => doc.getElementById(id);
  let snapshot = null;
  const mode=readMode(win.location.search);
  let view=mode==="cycle"?"tables":mode;
  let rankPage=0, rankSeen=mode==="standings", rankArchive=new Map(), rankPending=false, rankRetry=0;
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
    return label;
  }
  function renderTables() {
    const out=el("tables");out.replaceChildren(...snapshot.tables.map(t=>{
      const presentation=tablePresentation(t);
      const card=node("article","table-card "+presentation.style+" "+bracketSide(t.match?.round));
      const title=node("div","table-title");
      title.append(node("span","",t.table),node("span","badge",presentation.badge));
      card.append(title);
      if(t.match)card.append(pair(t.match,"players"),meta(t.match));
      else {
        const empty=node("div","empty table-empty");
        empty.append(node("strong","empty-title",presentation.message));
        if(presentation.detail)empty.append(node("span","empty-detail",presentation.detail));
        card.append(empty);
      }
      return card;
    }));
  }
  function renderQueue() {
    const items=nextMatches(snapshot.ready);
    el("combined-view").classList.toggle("queue-sparse",items.length<=2);
    const message=snapshot.phase==="pre-start"?"Waiting for tournament start":snapshot.phase==="complete"?"Tournament complete":"No unassigned ready matches";
    el("queue-count").textContent=snapshot.ready.length?"("+snapshot.ready.length+")":"";
    const queue=el("queue"), large=el("large-queue");queue.replaceChildren();large.replaceChildren();
    if(!items.length){queue.append(node("p","empty",message));large.append(node("p","large-empty",message));}
    else items.forEach((m,i)=>{
      const card=node("article","next-card "+(i===0?"first":"")+" "+bracketSide(m.round));
      card.append(meta(m,i+1),pair(m,"next-pair"));queue.append(card);
      const big=node("article","large-card "+(i===0?"first":"")+" "+bracketSide(m.round));
      const body=node("div","large-main");body.append(meta(m),pair(m,"large-pair"));
      big.append(node("div","large-rank",String(i+1)),body);large.append(big);
    });
    el("more").textContent=snapshot.ready.length>PAGE_SIZE?"Showing the next four of "+snapshot.ready.length:"Ready matches ordered by official play order";
  }
  // Size both names in every card consistently, including long player names.
  // Only measure visible TV view; mobile keeps the normal wrapping layout.
  function fitPlayerNames(){
    for(const panel of [el("combined-view"),el("large-view")]){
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
    const rows=standingsRows(snapshot), page=standingsPage(rows,rankPage);
    const body=el("standings-rows");
    el("standings-page").textContent=rows.length?"Page "+(page.index+1)+" of "+page.pages+"  |  "+rows.length+" players":"";
    body.replaceChildren();
    if(!rows.length){body.append(node("tr","",undefined));const cell=node("td","rank-empty","Waiting for verified full tournament standings");cell.colSpan=6;body.firstChild.append(cell);return;}
    for(const p of page.rows){
      const stats=rankArchive.get(p.name);
      const row=node("tr",p.rank!==null&&p.rank<=4?"leading":"");
      const rank=node("td","rank-number",p.rank??"-");
      row.append(rank,node("th","rank-name",displayName(p.name)),
        node("td","rank-stat",stats?.appearances??"-"),node("td","rank-stat",stats?.elo??"-"),
        node("td","rank-stat",stats?.wins!=null&&stats?.losses!=null?stats.wins+"-"+stats.losses:"-"),
        node("td","rank-stat",stats?.top4??"-"));
      row.children[1].scope="row";body.append(row);
    }
  }
  function updateStandings(){
    const rows=standingsRows(snapshot);
    if(rankPending||Date.now()<rankRetry||!rows.some(p=>!rankArchive.has(p.name)))return;
    rankPending=true;
    loadHistory.roster(rows).then(stats=>{
      rows.forEach((p,i)=>rankArchive.set(p.name,stats[i]));
      renderStandings();
    }).catch(()=>rankRetry=Date.now()+60000).finally(()=>rankPending=false);
  }
  function renderView(){
    const finished=effectiveMode(mode,snapshot)==="standings"&&snapshot?.phase==="complete";
    el("full-bracket").hidden=!finished;
    el("race-info").hidden=finished;
    el("result-heading").hidden=!finished;
    el("standings-heading").textContent=finished?"Tournament results":"Tournament rankings";
    const official=finished&&(snapshot.rank_source==="challonge-final"||verifiedFinalRows(snapshot)!==null);
    el("rank-caption").textContent=finished
      ? (official?"Official Challonge placements. Career stats from Fremont Open archive.":"Provisional bracket placements; official placements in full bracket. Career stats from Fremont Open archive.")
      : "Provisional bracket position: A side tied first; B side tied behind A. Career stats from Fremont Open archive.";

    el("combined-view").hidden=view!=="tables";
    el("large-view").hidden=view!=="next";
    el("standings-view").hidden=view!=="standings";
    el("view-label").textContent=view==="standings"?(finished?"Tournament complete":"Tournament rankings"):view==="next"?"UP NEXT":"Tables & up next";
    if(view==="standings")renderStandings();
    fitPlayerNames();
  }
  function renderBanner(){
    const e=eventConfig(snapshot), p=bracketProgress(snapshot);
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
    const label=freshness(snapshot);
    status.textContent=label==="Stale"?"STALE – check tournament":label;
    status.className="status "+(label==="Stale"?"stale":label==="Updated"||label==="Finished"?"fresh":"");
    if(snapshot){el("as-of").textContent="Last verified "+new Date(snapshot.as_of).toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit",timeZone:"America/Los_Angeles"})+" PT";el("tournament-count").textContent=snapshot.participant_count+" registered";}
  }
  async function check() {
    if(busy)return;busy=true;
    try{
      const response=await win.fetch(SNAPSHOT+"?v="+Date.now(),{cache:"no-store"});
      if(!response.ok)throw new Error("No snapshot");
      const data=await response.json();
      if(!isValid(data))throw new Error("Invalid snapshot");
      const signature=JSON.stringify([data.tables,data.ready,data.phase,data.event,data.standings,data.rank_source]);
      const wasComplete=snapshot?.phase==="complete";
      snapshot=data;
      if(effectiveMode(mode,snapshot)==="standings"&&snapshot.phase==="complete"){
        if(!wasComplete){view="standings";rankPage=0;rankSeen=true;renderView();}
      }else if(wasComplete){view=mode==="cycle"?"tables":mode;rankPage=0;rankSeen=view==="standings";renderView();}
      if(signature!==lastSignature){lastSignature=signature;renderTables();renderQueue();renderStandings();fitPlayerNames();}
      updateHistory();updateStandings();
    }catch(e){if(!snapshot){el("status").textContent="Waiting for first verified snapshot";el("status").className="status stale";return;}}
    finally{busy=false;}
    setStatus();
  }
  const full=el("fullscreen");
  if(!doc.fullscreenEnabled)full.hidden=true;
  full.addEventListener("click",async()=>{try{if(doc.fullscreenElement)await doc.exitFullscreen();else await doc.documentElement.requestFullscreen();}catch{full.textContent="Use browser full screen";}});
  doc.addEventListener("fullscreenchange",()=>{full.setAttribute("aria-pressed",String(Boolean(doc.fullscreenElement)));full.textContent=doc.fullscreenElement?"⛶ Exit full screen":"⛶ Full screen";});
  renderView();check();win.setInterval(check,CYCLE);win.setInterval(()=>{if(snapshot)setStatus();},15000);
  win.setInterval(()=>{
    const currentMode=effectiveMode(mode,snapshot);
    if(currentMode!=="cycle"&&currentMode!=="standings")return;
    let next=nextView(currentMode,view);
    if(currentMode==="cycle"&&next==="standings"&&!standingsRows(snapshot).length)next="next";
    if(next==="standings"){if(rankSeen)rankPage++;rankSeen=true;}
    view=next;renderView();
  },20000);
  win.addEventListener("resize",fitPlayerNames);win.addEventListener("online",check);doc.addEventListener("visibilitychange",()=>{if(!doc.hidden)check();});
}
if(typeof document!=="undefined")init(document,window);
