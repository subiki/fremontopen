import {test} from "node:test";
import assert from "node:assert/strict";
import {roundLabel,isValid,freshness,queuePage,SNAPSHOT,TOURNAMENT} from "../frontend/public/tv/tv.mjs";
const data={schema:1,tournament:TOURNAMENT,as_of:"2026-12-26T21:00:00Z",refresh_seconds:300,phase:"active",
tables:[1,2,3,4].map(i=>({table:"Table "+i,status:"available",match:null})),ready:[]};
test("only first-party static snapshot",()=>assert.equal(SNAPSHOT,"live-4bs8ball122626.json"));
test("valid snapshot, correct tournament and exactly four tables",()=>{
 assert.ok(isValid(data));assert.ok(!isValid({...data,tournament:"other"}));assert.ok(!isValid({...data,tables:data.tables.slice(0,3)}));
});
test("freshness expires and shows completion",()=>{
 assert.equal(freshness(data,Date.parse("2026-12-26T21:05:00Z")),"Updated");
 assert.equal(freshness(data,Date.parse("2026-12-26T21:07:00Z")),"Stale");
 assert.equal(freshness({...data,phase:"complete"},Date.parse(data.as_of)),"Finished");
});
test("round label preserves winners and losers",()=>{assert.equal(roundLabel(-2),"Losers round 2");assert.equal(roundLabel(3),"Winners round 3");});
test("queue rotates through no more than four matches",()=>{
 const rows=[0,1,2,3,4,5];assert.deepEqual(queuePage(rows,0).items,[0,1,2,3]);assert.deepEqual(queuePage(rows,1).items,[4,5]);assert.deepEqual(queuePage(rows,2).items,[0,1,2,3]);
});
