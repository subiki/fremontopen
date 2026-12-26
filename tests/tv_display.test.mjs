import {test} from "node:test";
import assert from "node:assert/strict";
import {parseTournament, parseTheme, moduleURL, describeTournament, DEFAULT_TOURNAMENT} from "../frontend/public/tv/tv.mjs";

test("today points to exact tournament and native live bracket", () => {
  const u = new URL(moduleURL(DEFAULT_TOURNAMENT));
  assert.equal(u.origin,"https://fremontopen.challonge.com");
  assert.equal(u.pathname,"/4bs8ball122626/module");
  assert.equal(u.searchParams.get("show_live_status"),"1");
  assert.equal(u.searchParams.get("scale_to_fit"),"1");
  assert.equal(u.searchParams.get("tab"),null);
});
test("standings and provider theme supported", () => {
  const u = new URL(moduleURL(DEFAULT_TOURNAMENT,"standings","123"));
  assert.equal(u.searchParams.get("tab"),"standings");
  assert.equal(u.searchParams.get("theme"),"123");
  assert.equal(u.searchParams.get("show_standings"),"1");
});
test("accept only service-specific slugs and URLs", () => {
  assert.equal(parseTournament("https://fremontopen.challonge.com/4bs8ball122626/module?show_live_status=1"),DEFAULT_TOURNAMENT);
  assert.equal(parseTournament("other_tournament"),"other_tournament");
  for (const invalid of ["https://evil.example/abc","https://fremontopen.challonge.com.evil.example/a","javascript:alert(1)","../admin","https://fremontopen.challonge.com/a/admin","https://name@fremontopen.challonge.com/a","",null]) assert.equal(parseTournament(invalid),null);
});
test("theme is numeric and cannot add arbitrary query params", () => {
  for (const invalid of ["-1","0","x","1&foo=evil","12345678901"]) assert.equal(parseTheme(invalid),"");
});
test("selected date is parseable and impossible dates are not presented as dates", () => {
  assert.deepEqual(describeTournament(DEFAULT_TOURNAMENT),{name:"8-ball tournament",date:"December 26, 2026"});
  assert.equal(describeTournament("4bs9ball023126").date,"Custom tournament");
});
