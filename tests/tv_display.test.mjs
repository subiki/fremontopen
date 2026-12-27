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
 assert.equal(readMode(""),"tables");assert.equal(readMode("?view=next"),"next");assert.equal(readMode("?view=cycle"),"cycle");
 assert.equal(readMode("?view=bogus"),"tables");assert.equal(nextView("cycle","tables"),"next");assert.equal(nextView("cycle","next"),"tables");assert.equal(nextView("tables","next"),"tables");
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
