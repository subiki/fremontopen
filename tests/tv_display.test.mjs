import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {roundLabel,matchLabel,bracketSide,matchRace,tablePresentation,isValid,freshness,nextMatches,readMode,nextView,displayName,eventConfig,bracketProgress,SNAPSHOT,TOURNAMENT} from "../frontend/public/tv/tv.mjs";
const data={schema:1,tournament:TOURNAMENT,as_of:"2026-12-26T21:00:00Z",refresh_seconds:300,phase:"active",
tables:[1,2,3,4].map(i=>({table:"Table "+i,status:"available",match:null})),ready:[]};
test("only first-party static snapshot",()=>assert.equal(SNAPSHOT,"live-4bs8ball122626.json"));
test("valid snapshot, correct tournament and exactly four tables",()=>{assert.ok(isValid(data));assert.ok(!isValid({...data,tournament:"other"}));assert.ok(!isValid({...data,tables:data.tables.slice(0,3)}));});
test("freshness expires and shows completion",()=>{assert.equal(freshness(data,Date.parse("2026-12-26T21:05:00Z")),"Updated");assert.equal(freshness(data,Date.parse("2026-12-26T21:07:00Z")),"Stale");assert.equal(freshness({...data,phase:"complete"},Date.parse(data.as_of)),"Finished");});
test("round label preserves winners and losers",()=>{assert.equal(roundLabel(-2),"Losers round 2");assert.equal(roundLabel(3),"Winners round 3");});
test("top four available matches only; no rotating or invented slots",()=>{assert.deepEqual(nextMatches([0,1,2,3,4,5]),[0,1,2,3]);assert.deepEqual(nextMatches([8,9]),[8,9]);assert.deepEqual(nextMatches([]),[]);});

test("view modes selected once and cycle alternates without fetch or navigation",()=>{
 assert.equal(readMode(""),"cycle");assert.equal(readMode("?view=next"),"tables");assert.equal(readMode("?view=cycle"),"cycle");
 assert.equal(readMode("?view=bogus"),"cycle");assert.equal(nextView("cycle","tables"),"standings");assert.equal(nextView("cycle","next"),"tables");assert.equal(nextView("tables","next"),"tables");
});
test("strip trailing payment marks only",()=>{assert.equal(displayName("Jason Lambert*"),"Jason Lambert");assert.equal(displayName("Player ** "),"Player");assert.equal(displayName("A*B"),"A*B");assert.equal(displayName("Eric Horne"),"Eric Horne");});

test("race rules in shared TV header",()=>{const html=readFileSync(new URL("../frontend/public/tv/index.html",import.meta.url),"utf8");assert.ok(html.includes("RACE 2&ndash;2"));assert.ok(html.includes("A side 2 &bull; B side 2 &bull; Loser breaks"));});

test("player badge uses live rank, not seed",()=>{const js=readFileSync(new URL("../frontend/public/tv/tv.mjs",import.meta.url),"utf8");assert.ok(js.includes("String(p.rank)"));assert.ok(!js.includes("String(p.seed)"));});

test("9-ball event controls ball and race",()=>{const e={ball:9,race_a:3,race_b:2,break_rule:"Loser breaks"};assert.deepEqual(eventConfig({event:e}),e);assert.equal(eventConfig({}).ball,8);});
test("progress counts completed matches safely",()=>{assert.deepEqual(bracketProgress({progress:{completed:7,total:29}}),{percent:24,completed:7,total:29});assert.equal(bracketProgress({progress:{completed:30,total:29}}),null);assert.equal(bracketProgress({}),null);});

test("numeric match number matches official station play order, not bracket letter",()=>{
 assert.equal(matchLabel({match:"M",round:3,order:22}),"Winners round 3 • Match #22");
 assert.equal(matchLabel({match:"X",round:-3,order:20}),"Losers round 3 • Match #20");
 assert.equal(matchLabel({match:"V",round:-2,order:16}),"Losers round 2 • Match #16");
 assert.equal(matchLabel({match:"M",round:3,order:null}),"Winners round 3 • Match number unavailable");
});

test("fire and ice use verified bracket side, never rank or queue position",()=>{
 assert.equal(bracketSide(1),"bracket-a");
 assert.equal(bracketSide(4),"bracket-a");
 assert.equal(bracketSide(-1),"bracket-b");
 assert.equal(bracketSide(-5),"bracket-b");
 for(const bad of [0,null,undefined,"2",1.5])assert.equal(bracketSide(bad),"");
});

test("each match has its own side and configured race to win",()=>{
 const event={ball:9,race_a:4,race_b:3,break_rule:"Loser breaks"};
 assert.equal(matchRace({round:3},event),"A SIDE · RACE TO 4");
 assert.equal(matchRace({round:-2},event),"B SIDE · RACE TO 3");
 assert.equal(matchRace({round:0},event),"SIDE TBD · RACE TBD");
 assert.equal(matchRace({round:1},{race_a:null}),"A SIDE · RACE TBD");
});

test("tables removed from tournament rotation are open for casual play only",()=>{
 assert.deepEqual(tablePresentation({status:"waiting",match:null,reason:"not_listed"}),{style:"free-play",badge:"OPEN PLAY",message:"Open to play",detail:"Outside tournament rotation"});
 assert.equal(tablePresentation({status:"available",match:null}).message,"Awaiting next match");
 assert.equal(tablePresentation({status:"waiting",match:null}).badge,"waiting");
 assert.equal(tablePresentation({status:"assigned",reason:"not_listed",match:{}}).badge,"assigned");
});

import {historyName,indexHistory,lifetimeHeadToHead,makeHistoryLoader} from "../frontend/public/tv/history.mjs";
const histA={name:"Player A",elo_rating:1560,races_won:393,races_lost:357};
const histB={name:"Player B",elo_rating:1660,races_won:122,races_lost:94};
const histIndex={players:[histA,histB],files:{"Player A":{detail:"data/players/aaaaaaaaaaaa/detail.json"},"Player B":{detail:"data/players/bbbbbbbbbbbb/detail.json"}}};
const histAd={player:{name:"Player A"},head_to_head:[{opponent:"Player B",wins:3,losses:6}]};
const histBd={player:{name:"Player B"},head_to_head:[{opponent:"Player A",wins:6,losses:3}]};
test("published ELO and race records resolve exact normalized names only",()=>{
 const i=indexHistory(histIndex);
 assert.deepEqual(i.get(historyName(" PLAYER A* ")),{name:"Player A",elo:1560,wins:393,losses:357,appearances:null,top4:null,detail:"/data/players/aaaaaaaaaaaa/detail.json"});
 assert.equal(i.get(historyName("Player")),undefined);
 const duplicate=indexHistory({...histIndex,players:[histA,{...histA,name:"PLAYER A"},histB]});
 assert.equal(duplicate.get("player a"),null);
 assert.equal(indexHistory({...histIndex,files:{"Player A":{detail:"https://example.invalid/a"}}}).get("player a").detail,null);
});
test("lifetime records are top/bottom, reciprocal and never guessed",()=>{
 const i=indexHistory(histIndex),a=i.get("player a"),b=i.get("player b");
 assert.deepEqual(lifetimeHeadToHead(a,b,histAd,histBd),{a:3,b:6});
 assert.deepEqual(lifetimeHeadToHead(b,a,histBd,histAd),{a:6,b:3});
 assert.equal(lifetimeHeadToHead(a,b,histAd,null),null);
 assert.equal(lifetimeHeadToHead(a,b,histAd,{...histBd,head_to_head:[]}),null);
 assert.deepEqual(lifetimeHeadToHead(a,b,{...histAd,head_to_head:[]},{...histBd,head_to_head:[]}),{a:0,b:0});
});
test("archive uses one index and cached player detail files, no provider API",async()=>{
 const seen=[];
 const loader=makeHistoryLoader(async path=>{seen.push(path);return path.endsWith("players-index.json")?histIndex:path.includes("aaaaaaaaaaaa")?histAd:histBd;});
 const a=await loader([{name:"Player A"},{name:"Player B"}]);
 const b=await loader([{name:"Player B"},{name:"Player A"}]);
 assert.deepEqual(a.h2h,{a:3,b:6});assert.deepEqual(b.h2h,{a:6,b:3});assert.equal(seen.length,3);
 assert.ok(seen.every(p=>p.startsWith("/data/")));
});

import {standingsRows,standingsColumns,elapsedLabel,todayRecord,eventDate} from "../frontend/public/tv/tv.mjs";
test("full roster only, rank sorted with ties, balanced columns",()=>{
 const standings=Array.from({length:15},(_,i)=>({name:"Player "+(i+1),rank:i<2?1:i+1})).reverse();
 const rows=standingsRows({standings,participant_count:15});
 assert.equal(rows.length,15);assert.equal(rows[0].rank,1);assert.equal(rows[1].rank,1);
 assert.deepEqual(standingsColumns(rows).columns.map(c=>c.length),[8,7]);
 assert.deepEqual(standingsColumns(Array.from({length:32},(_,i)=>i)).columns.map(c=>c.length),[16,16]);
 assert.equal(standingsColumns(Array.from({length:40},(_,i)=>i)).shown,32);
 assert.deepEqual(standingsRows({standings:standings.slice(0,2),participant_count:15}),[]);
 assert.equal(nextView("cycle","standings"),"tables");assert.equal(readMode("?view=standings"),"standings");
});
test("career standings use the shared archive index, not detail files or provider calls",async()=>{
 const seen=[];const loader=makeHistoryLoader(async path=>{seen.push(path);return {...histIndex,players:[{...histA,tournaments_played:82,top_4_finishes:30},histB]};});
 const [a,b]=await loader.roster([{name:"Player A*"}, {name:"Unmatched"}]);
 assert.equal(a.appearances,82);assert.equal(a.top4,30);assert.equal(b,null);
 await loader.roster([{name:"Player A"}]);assert.deepEqual(seen,["/data/players-index.json"]);
});

import {effectiveMode} from "../frontend/public/tv/tv.mjs";
test("completed event locks every mode to standings and retains pagination",()=>{
 for(const mode of ["tables","next","cycle","standings"]){
  assert.equal(effectiveMode(mode,{...data,phase:"complete"}),"standings");
  assert.equal(effectiveMode(mode,data),mode);
  assert.equal(effectiveMode(mode,null),mode);
 }
 assert.equal(effectiveMode("cycle",{...data,tournament:"different",phase:"complete"}),"cycle");
 const html=readFileSync(new URL("../frontend/public/tv/index.html",import.meta.url),"utf8");
 assert.ok(html.includes('href="https://fremontopen.challonge.com/4bs8ball122626"'));
 assert.ok(html.includes('id="full-bracket"'));
});

import {verifiedEvent,verifiedFinalRows} from "../frontend/public/tv/verified-standings.mjs";
test("Dec 26 manual verified final placements override inaccurate provisional ranks only on full matching final roster",()=>{
  const standings=verifiedEvent.rows.map(([name],i)=>({name,rank:i+1}));
  const final={...data,phase:"complete",participant_count:15,standings};
  const rows=standingsRows(final);
  assert.deepEqual(rows.slice(0,4).map(p=>[p.name,p.rank]),[["Campbell Jackson",1],["Jason Lambert",2],["Dani Casper",3],["Paul Alexander",4]]);
  assert.equal(rows.filter(p=>p.rank===5).length,2);
  assert.equal(verifiedFinalRows({...final,phase:"active"}),null);
  assert.equal(verifiedFinalRows({...final,tournament:"next-week"}),null);
  assert.equal(verifiedFinalRows({...final,rank_source:"challonge-final"}),null);
  assert.equal(verifiedFinalRows({...final,standings:standings.slice(1)}),null);
  assert.equal(verifiedFinalRows({...final,standings:standings.map((p,i)=>i===0?{...p,name:"Other"}:p)}),null);
});

import {FALLBACK,selectEvent,snapshotName,bracketUrl} from "../frontend/public/tv/events.mjs";
test("weekly registry selects only registered latest event and retains stable URL",()=>{
 const next={...FALLBACK,slug:"4bs9ball010227",starts_at:"2027-01-02T12:00:00-08:00",ball:9,race_a:3,race_b:2};
 const registry={schema:1,events:[FALLBACK,next]};
 assert.equal(selectEvent(registry,Date.parse("2027-01-01T12:00:00-08:00")).slug,FALLBACK.slug);
 assert.equal(selectEvent(registry,Date.parse("2027-01-02T13:00:00-08:00")).slug,next.slug);
 assert.equal(selectEvent(registry,Date.now(),"bad"),null);
 assert.equal(snapshotName(next),"live-4bs9ball010227.json");
 assert.equal(bracketUrl(next),"https://fremontopen.challonge.com/4bs9ball010227");
 assert.equal(eventDate(next),"Sat, Jan 2, 2027");
 assert.ok(isValid({...data,tournament:next.slug},next.slug));
 assert.equal(effectiveMode("cycle",{...data,tournament:next.slug,phase:"complete"},next.slug),"standings");
});
test("today race stats and observed clocks never invent missing values",()=>{
 assert.equal(todayRecord({today_wins:4,today_losses:2}),"4-2");
 assert.equal(todayRecord({today_wins:null,today_losses:null}),"-");
 const at=Date.parse("2026-12-26T21:05:00Z");
 assert.equal(elapsedLabel("2026-12-26T21:00:00Z",at,at),"5m");
 assert.equal(elapsedLabel(null,at,at),"");
 assert.equal(elapsedLabel("2026-12-26T21:06:00Z",at,at),"");
 assert.equal(todayRecord(verifiedFinalRows({...data,phase:"complete",participant_count:15,standings:verifiedEvent.rows.map(([name,rank])=>({name,rank}))})[1]),"4-2");
});

test("all referenced UI controls exist and only two slide panels",()=>{
 const html=readFileSync(new URL("../frontend/public/tv/index.html",import.meta.url),"utf8");
 const script=readFileSync(new URL("../frontend/public/tv/tv.mjs",import.meta.url),"utf8");
 const ids=[...script.matchAll(/\bel\("([^"]+)"\)/g)].map(m=>m[1]);
 for(const id of new Set(ids))assert.ok(html.includes('id="'+id+'"'),"missing "+id);
 assert.ok(!html.includes('id="large-view"'));
 assert.ok(html.includes('id="event-date"'));
 assert.ok(html.includes('id="released-tables"'));
 assert.ok(html.includes('id="standings-rows-right"'));
});

import {PREVIEW_EVENT,PREVIEW_NAMES,createPreviewSnapshot} from "../frontend/public/tv/preview-fixture.mjs";
test("preview is a separate 16-player synthetic bracket with no duplicated players",()=>{
 const d=createPreviewSnapshot(Date.parse("2026-12-26T23:00:00Z"));
 assert.ok(isValid(d,PREVIEW_EVENT.slug));
 assert.equal(d.participant_count,16);
 assert.equal(d.tables.length,4);assert.equal(d.ready.length,4);
 const matches=[...d.tables.map(t=>t.match),...d.ready];
 assert.equal(new Set(matches.flatMap(m=>m.players.map(p=>p.name))).size,16);
 assert.equal(d.tables.filter(t=>t.match.round>0).length,2);
 assert.equal(d.ready.filter(m=>m.round<0).length,2);
 assert.equal(d.standings.reduce((sum,p)=>sum+p.today_wins,0),8);
 assert.equal(d.standings.reduce((sum,p)=>sum+p.today_losses,0),8);
 assert.equal(d.progress.completed,8);
 assert.ok(!isValid(d,TOURNAMENT));
 const archive=JSON.parse(readFileSync(new URL("../frontend/public/data/players-index.json",import.meta.url),"utf8"));
 assert.ok(PREVIEW_NAMES.every(n=>archive.players.some(p=>p.name===n)));
});
test("preview page opt-in only, named simulation and not indexed; Join links live",()=>{
 const preview=readFileSync(new URL("../frontend/public/tv/preview.html",import.meta.url),"utf8");
 const live=readFileSync(new URL("../frontend/public/tv/index.html",import.meta.url),"utf8");
 const join=readFileSync(new URL("../frontend/src/pages/Info.jsx",import.meta.url),"utf8");
 assert.ok(preview.includes('data-tv-preview="true"') && preview.includes("SIMULATED PREVIEW") && preview.includes("noindex,nofollow"));
 assert.ok(!live.includes("data-tv-preview"));
 assert.ok(join.includes('label: "TV Dashboard"')&&join.includes('href: "/tv/"'));
});

test("active slide header geometry is shared and preview has the real QR",()=>{
 const preview=readFileSync(new URL("../frontend/public/tv/preview.html",import.meta.url),"utf8");
 const live=readFileSync(new URL("../frontend/public/tv/index.html",import.meta.url),"utf8");
 const css=readFileSync(new URL("../frontend/public/tv/story.css",import.meta.url),"utf8");
 const js=readFileSync(new URL("../frontend/public/tv/tv.mjs",import.meta.url),"utf8");
 for(const html of [preview,live]){
   assert.ok(html.includes('class="view-descriptor" hidden'));
   assert.ok(html.includes('id="bracket-shortcut"'));
   assert.ok(html.includes('class="bracket-qr" src="bracket-qr.svg"'));
   assert.ok(!html.includes('<a hidden id="bracket-shortcut"'));
 }
 assert.ok(preview.includes('href="/tv/bracket.html"'));
 assert.ok(!css.includes('.board[data-view="standings"] .banner '));
 assert.ok(!css.includes('.board[data-view="standings"] .bracket-qr'));
 assert.ok(!css.includes('[data-tv-preview] #bracket-shortcut {display:none'));
 assert.ok(js.includes('el("bracket-shortcut").hidden=false'));
 assert.ok(preview.indexOf("preview-nav")>preview.indexOf("<footer>"));
});

import {matchPrediction} from "../frontend/public/tv/race-prediction.mjs";
const raceEvent={race_a:3,race_b:2};
test("prediction matches Fremont Open race-level ELO compare formula",()=>{
 const a={elo:1600},b={elo:1400};
 assert.deepEqual(matchPrediction({round:2},raceEvent,[a,b]),{favorite:"top",percent:76,basis:"Fremont Open match ELO"});
 assert.deepEqual(matchPrediction({round:-1},raceEvent,[b,a]),{favorite:"bottom",percent:76,basis:"Fremont Open match ELO"});
 for(const gap of [1,20,100,200,400,800]){
   const a={elo:1500+gap},b={elo:1500};
   const percent=Math.round(100/(1+Math.pow(10,(b.elo-a.elo)/400)));
   const first=matchPrediction({round:1},raceEvent,[a,b]);
   const second=matchPrediction({round:-1},raceEvent,[b,a]);
   if(percent===50){assert.equal(first,null);assert.equal(second,null);continue;}
   assert.equal(first.percent,percent);
   assert.equal(second.percent,percent);
   assert.equal(first.favorite,"top");
   assert.equal(second.favorite,"bottom");
 }
});
test("known A/B race is required; match ELO is not compounded for longer races",()=>{
 const a={elo:1650},b={elo:1500};
 const first=matchPrediction({round:1},raceEvent,[a,b]);
 assert.deepEqual(first,matchPrediction({round:-1},raceEvent,[a,b]));
 assert.deepEqual(first,matchPrediction({round:1},{race_a:9},[a,b]));
 assert.equal(matchPrediction({round:0},raceEvent,[a,b]),null);
 assert.equal(matchPrediction({round:1},{race_b:2},[a,b]),null);
 for(const race_a of [null,0,-1,2.5,100,"3"])assert.equal(matchPrediction({round:1},{race_a},[a,b]),null);
});
test("no made-up ratings, mixed rating sources, or forced ties",()=>{
 const a={elo:1500,fargo:500},b={elo:1500,fargo:600};
 assert.equal(matchPrediction({round:1},raceEvent,[a,b]),null);
 for(const bad of [null,{}, {elo:0},{elo:"1500"},{elo:NaN},{fargo:600}])assert.equal(matchPrediction({round:1},raceEvent,[a,bad]),null);
 assert.equal(matchPrediction({round:1},raceEvent,[]),null);
});
test("prediction is rendered on both match groups, with no printed percentage or layout shift",()=>{
  const js=readFileSync(new URL("../frontend/public/tv/tv.mjs",import.meta.url),"utf8");
  const css=readFileSync(new URL("../frontend/public/tv/story.css",import.meta.url),"utf8");
  assert.ok(js.includes("appendPrediction(card,t.match)")&&js.includes("appendPrediction(card,m)"));
  assert.ok(js.includes('fill.style.width=p.percent+"%"')&&js.includes('track.setAttribute("aria-label"'));
  assert.ok(css.includes(".race-prediction{position:absolute")&&css.includes("height:2px"));
  assert.ok(css.includes(".race-prediction.bottom{justify-content:flex-end}"));
});
