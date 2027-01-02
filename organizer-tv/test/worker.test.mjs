import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {makeWorker} from '../worker.mjs';
import {qrMatrix,qrSvg} from '../qr.mjs';
import {eventOf,project,settingsOf} from '../projection.mjs';
const origin='https://organizer-stage.example.invalid',scope='me tournaments:read matches:read participants:read';
const rec=(id,attributes,type='tournament')=>({id:String(id),type,attributes});
const evt=(id,name,extra={})=>rec(id,{name,private:false,url:'event-'+id,starts_at:'2026-12-27T12:00:00Z',game_name:'8-ball',tournament_type:'double elimination',state:'underway',...extra});
class D1{
 constructor(){this.db=new DatabaseSync(':memory:');this.db.exec(readFileSync(new URL('../schema.sql',import.meta.url),'utf8'))}
 prepare(sql){return {bind:(...args)=>({first:async()=>this.db.prepare(sql).get(...args)??null,all:async()=>({results:this.db.prepare(sql).all(...args)}),run:async()=>this.db.prepare(sql).run(...args)})}}
 close(){this.db.close()}
}
function fixture(overrides={}){
 const db=new D1();let stamp=Date.parse('2026-12-27T12:00:00Z');const calls=[], control={private:false,revoked:false,scope,expires:3600};
 const env={TV_DB:db,TV_ORIGIN:origin,TV_OAUTH_CLIENT_ID:'mock-client',TV_OAUTH_CLIENT_SECRET:'mock-secret',TV_TOKEN_KEY:Buffer.alloc(32,42).toString('base64url'),TV_LIVE_ENABLED:'1',TV_TENANT_MONTHLY_CAP:'60',TV_APP_MONTHLY_CAP:'300',TV_AUTO_POLL_ENABLED:'0',TV_POLL_SECONDS:'120',...overrides};
 const fetcher=async(u,o)=>{
  const url=new URL(u);assert.equal(url.origin,'https://api.challonge.com');assert.equal(o.redirect,'manual');calls.push({path:url.pathname,method:o.method,auth:o.headers?.Authorization});
  if(url.pathname==='/oauth/token'){
   if(o.body.get('grant_type')==='client_credentials'){
    assert.equal(o.method,'POST');assert.equal(o.body.get('scope'),scope);
    const id=o.body.get('client_id');
    if(o.body.get('client_secret')!=='secret-'+id)return new Response(null,{status:401});
    return Response.json({access_token:'app-'+id,token_type:'Bearer',expires_in:3600});
   }
   assert.equal(o.method,'POST');assert.equal(o.body.get('client_id'),'mock-client');assert.equal(o.body.get('client_secret'),'mock-secret');
   const who=o.body.get('grant_type')==='refresh_token'?o.body.get('refresh_token').split('-')[1]:o.body.get('code');
   if(o.body.get('grant_type')==='authorization_code')assert.equal(o.body.get('redirect_uri'),env.TV_ORIGIN+'/auth/challonge/callback');
   if(!['alice','bob'].includes(who))return new Response(null,{status:401});
   return Response.json({access_token:'token-'+who,refresh_token:'refresh-'+who,expires_in:control.expires,token_type:'Bearer',scope:control.scope});
  }
  assert.equal(o.method,'GET');assert.equal(o.headers['Authorization-Type'],'v2');
  const who=o.headers.Authorization.split('-')[1];assert(['alice','bob'].includes(who));if(control.revoked)return new Response(null,{status:401});
  if(url.pathname==='/v2.1/me.json')return Response.json({data:rec(who==='alice'?1:2,{email:'private@example.invalid',username:who},'user')});
  const own=who==='alice'?[evt(101,'Alice Cup'),evt(102,'Alice Second'),evt(999,'Private',{private:true})]:[evt(101,'Bob Cup'),evt(202,'Bob Second')];
  if(url.pathname==='/v2.1/tournaments.json')return Response.json({data:own});
  const m=/^\/v2\.1\/tournaments\/(\d+)(?:\/(participants|matches|stations))?\.json$/.exec(url.pathname);
  if(!m)throw Error('unexpected request');
  const e=own.find(x=>x.id===m[1]);if(!e)return new Response(null,{status:404});
  if(!m[2])return Response.json({data:control.private?evt(e.id,e.attributes.name,{private:true}):e});
  const prefix=e.attributes.name;
  if(m[2]==='participants')return Response.json({data:[rec(1,{name:prefix+' Player A*',seed:1,email:'secret@example.invalid',misc:'private-field'},'participant'),rec(2,{name:prefix+' Player B',seed:2},'participant'),rec(3,{name:prefix+' Player C',seed:3},'participant'),rec(4,{name:prefix+' Player D',seed:4},'participant')]});
  if(m[2]==='matches')return Response.json({data:[rec(11,{state:'open',player1_id:1,player2_id:2,round:1,suggested_play_order:1,scores_csv:'1-0'},'match'),rec(12,{state:'open',player1_id:3,player2_id:4,round:-1,suggested_play_order:2},'match')]});
  return Response.json({data:[rec(1,{name:'Table Alpha',match_id:11,stream_url:'private stream'},'station'),rec(2,{name:'Table Beta',match_id:null},'station')]});
 };
 const worker=makeWorker(fetcher,()=>stamp);
 const req=(path,{method='GET',cookie='',originHeader,form,hostname=origin}={})=>worker.fetch(new Request(hostname+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(originHeader!==undefined?{Origin:originHeader}:{}),...(form?{'Content-Type':'application/x-www-form-urlencoded'}:{})},...(form?{body:new URLSearchParams(form)}:{})}),env);
 const take=(r,name)=>r.headers.getSetCookie().find(x=>x.startsWith(name+'='))?.split(';')[0]??'';
 async function begin(){const r=await req('/auth/challonge/start');assert.equal(r.status,303);const u=new URL(r.headers.get('Location'));assert.equal(u.origin,'https://api.challonge.com');assert.equal(u.searchParams.get('redirect_uri'),origin+'/auth/challonge/callback');assert.equal(u.searchParams.get('scope'),env.TV_LIVE_ENABLED!=='1'?'me':scope);assert.match(r.headers.get('Set-Cookie'),/Secure; HttpOnly; SameSite=Lax/);return {state:u.searchParams.get('state'),cookie:take(r,'__Host-organizer_tv_oauth')}}
 async function finish(x,who='alice'){return req('/auth/challonge/callback?state='+x.state+'&code='+who,{cookie:x.cookie})}
 async function sign(who='alice'){const r=await finish(await begin(),who);assert.equal(r.status,303,await r.text());const cookie=take(r,'__Host-organizer_tv_session');assert(cookie);const page=await (await req('/organizer',{cookie})).text();return {cookie,csrf:page.match(/name="csrf" value="([^"]+)"/)[1],screen:page.match(/https:\/\/organizer-stage\.example\.invalid(\/screen\/[A-Za-z0-9_-]{43})/)[1]}}
 const action=(s,action,other={},options={})=>req('/organizer/action',{method:'POST',cookie:s.cookie,originHeader:origin,form:{csrf:s.csrf,action,...other},...options});
 const select=(s,id,more={})=>action(s,'select',{event:String(id),raceA:'3',raceB:'2',breakRule:'Loser breaks',aliases:'{"Table Alpha":"Table 1"}',...more});
 const snap=async path=>(await req(path+'/snapshot')).json();
 return {take,db,env,calls,control,req,begin,finish,sign,action,select,snap,worker,advance:n=>stamp+=n};
}
test('missing credentials and wrong origin fail closed; production route untouched',async()=>{
 const f=fixture({TV_LIVE_ENABLED:'0'});assert.equal((await f.req('/auth/challonge/start')).status,503);assert.equal((await f.req('/tv')).status,404);
 assert.equal((await f.req('/organizer',{hostname:'https://fremontopen.com'})).status,404);
 assert.equal(f.calls.length,0);f.db.close();
});
test('state bound to browser, single use, expiration and exact redirect',async()=>{
 const f=fixture(),a=await f.begin(),b=await f.begin();
 assert.equal((await f.finish({...a,cookie:b.cookie})).status,403);assert.equal(f.calls.length,0);
 assert.equal((await f.finish(a)).status,303);assert.equal((await f.finish(a)).status,403);assert.equal(f.calls.length,2);
 const c=await f.begin();f.advance(301000);assert.equal((await f.finish(c)).status,403);assert.equal(f.calls.length,2);f.db.close();
});
test('write scope rejected, no session issued',async()=>{
 const f=fixture();f.control.scope=scope+' tournaments:write';const r=await f.finish(await f.begin());assert.equal(r.status,401);assert(!r.headers.getSetCookie().some(x=>x.startsWith('__Host-organizer_tv_session=')));assert.equal(f.calls.length,1);f.db.close()
});
test('tenant isolation, stable event switch, public guest reads and no private data',async()=>{
 const f=fixture(),a=await f.sign(),b=await f.sign('bob');assert.notEqual(a.screen,b.screen);
 assert.equal((await f.action(a,'list')).status,303);assert.equal((await f.action(b,'list')).status,303);
 assert.equal((await f.select(a,202)).status,404);assert.equal((await f.select(a,999)).status,404);assert.equal((await f.select(b,102)).status,404);
 assert.equal((await f.select(a,101)).status,303);assert.equal((await f.select(b,101)).status,303);
 assert.equal((await f.action(a,'refresh')).status,303);assert.equal((await f.action(b,'refresh')).status,303);
 let x=await f.snap(a.screen),y=await f.snap(b.screen);assert.equal(x.status,'live');assert.equal(y.status,'live');
 assert.equal(x.snapshot.event.name,'Alice Cup');assert.equal(y.snapshot.event.name,'Bob Cup');
 assert.equal(x.snapshot.tables[0].name,'Table 1');assert.equal(x.snapshot.tables[0].match.players[0].name,'Alice Cup Player A');assert.equal(x.snapshot.ready[0].side,'B');assert.equal(x.snapshot.ready[0].race,2);
 assert(!JSON.stringify(x).includes('Bob'));assert(!JSON.stringify(x).includes('private-field'));assert(!JSON.stringify(x).includes('example.invalid'));assert(!JSON.stringify(x).includes('token-alice'));
 assert(!JSON.stringify(x).includes('@alice'));
 assert(!(await (await f.req(a.screen)).text()).includes('@alice'));
 const before=f.calls.length;for(let n=0;n<5;n++)assert.equal((await f.req(a.screen+'/snapshot')).status,200);assert.equal(f.calls.length,before);
 const tv=await f.req(a.screen);assert.equal(tv.status,200);assert.equal(tv.headers.getSetCookie().length,0);assert.match(await tv.text(),/no TV sign-in/);
 const qr=await f.req(a.screen+'/qr');assert.equal(qr.status,200);assert.equal(qr.headers.get('Content-Type'),'image/svg+xml; charset=utf-8');
 assert.equal((await f.select(a,102)).status,303);assert.equal((await f.snap(a.screen)).snapshot,null);assert.equal((await f.action(a,'refresh')).status,303);
 assert.equal((await f.snap(a.screen)).snapshot.event.name,'Alice Second');assert.equal((await f.snap(b.screen)).snapshot.event.name,'Bob Cup');
 const again=await f.sign('alice');assert.equal(again.screen,a.screen);
 assert.equal((await f.action(a,'rotate')).status,303);assert.equal((await f.req(a.screen)).status,404);
 const newScreen=(await (await f.req('/organizer',{cookie:a.cookie})).text()).match(/https:\/\/organizer-stage\.example\.invalid(\/screen\/[A-Za-z0-9_-]{43})/)[1];assert.notEqual(newScreen,a.screen);assert.equal((await f.snap(newScreen)).snapshot.event.name,'Alice Second');
 const stored=f.db.db.prepare('SELECT credentials FROM organizers').all();assert(stored.every(x=>!x.credentials.includes('token-')&&!x.credentials.includes('refresh-')));
 f.db.close()
});
test('CSRF, anonymous writes, session expiry, disconnect and stale last snapshot',async()=>{
 const f=fixture(),a=await f.sign();
 assert.equal((await f.action(a,'list',{}, {originHeader:'https://elsewhere.invalid'})).status,403);
 assert.equal((await f.action(a,'list',{csrf:'bad'})).status,403);
 assert.equal((await f.action(a,'list',{}, {cookie:''})).status,401);
 assert.equal((await f.action(a,'list')).status,303);assert.equal((await f.select(a,101)).status,303);assert.equal((await f.action(a,'refresh')).status,303);
 f.advance(300000);assert.equal((await f.snap(a.screen)).status,'stale');
 assert.equal((await f.action(a,'disconnect')).status,303);assert.equal((await f.snap(a.screen)).status,'disconnected');
 assert.equal((await f.snap(a.screen)).snapshot.event.name,'Alice Cup');assert.equal((await f.action(a,'refresh')).status,401);
 const next=await f.sign();assert.equal(next.screen,a.screen);f.advance(43200001);assert.equal((await f.action(next,'list')).status,401);f.db.close()
});
test('refresh rotation, rate limit, budget includes attempts, no fallback',async()=>{
 const f=fixture({TV_TENANT_MONTHLY_CAP:'9'});f.control.expires=30;
 const a=await f.sign();assert.equal((await f.action(a,'list')).status,303);assert(f.calls.filter(x=>x.path==='/oauth/token').length>=2);
 assert.equal((await f.select(a,101)).status,303);assert.equal((await f.action(a,'refresh')).status,303);
 const before=f.calls.length;assert.equal((await f.action(a,'refresh')).status,429);assert.equal(f.calls.length,before);
 f.advance(121000);assert.equal((await f.action(a,'refresh')).status,429);
 const usage=f.db.db.prepare("SELECT count FROM usage WHERE tenant!='*app*'").get();assert.equal(usage.count,9);assert(f.calls.every(x=>x.path==='/oauth/token'||x.auth==='Bearer token-alice'));
 assert.equal((await f.snap(a.screen)).status,'stale');f.db.close()
});
test('private visibility change clears public snapshot; public TV never logs in',async()=>{
 const f=fixture(),a=await f.sign();await f.action(a,'list');await f.select(a,101);await f.action(a,'refresh');f.advance(121000);f.control.private=true;
 assert.equal((await f.action(a,'refresh')).status,409);assert.equal((await f.snap(a.screen)).snapshot,null);f.db.close()
});
test('collector opt-in and concurrency, no call on guest poll or default schedule',async()=>{
 const f=fixture(),a=await f.sign();await f.action(a,'list');await f.select(a,101,{auto:'1'});const before=f.calls.length;
 await f.worker.scheduled(null,f.env);assert.equal(f.calls.length,before);
 f.env.TV_AUTO_POLL_ENABLED='1';await f.select(a,101,{auto:'1'});
 await Promise.all([f.worker.scheduled(null,f.env),f.worker.scheduled(null,f.env)]);
 assert.equal(f.calls.length,before+4);assert.equal((await f.snap(a.screen)).status,'live');f.db.close()
});
test('auth failure disconnects and keeps last snapshot; unpublish clears it',async()=>{
 const f=fixture(),a=await f.sign();await f.action(a,'list');await f.select(a,101);await f.action(a,'refresh');f.advance(121000);f.control.revoked=true;
 assert.equal((await f.action(a,'refresh')).status,401);assert.equal((await f.snap(a.screen)).status,'disconnected');assert((await f.snap(a.screen)).snapshot);
 assert.equal((await f.action(a,'unpublish')).status,303);assert.equal((await f.snap(a.screen)).snapshot,null);f.db.close()
});
test('QR matrix and strict public URL projection',()=>{
 const m=qrMatrix('https://challonge.com/test');assert.equal(m.length,37);assert(m.every(r=>r.length===37));assert.equal(m[0][0],true);assert.match(qrSvg('https://challonge.com/test'),/<svg/);assert.equal(qrMatrix('x'.repeat(107)),null);
 assert.equal(eventOf(evt(1,'Private',{private:true})),null);assert.equal(eventOf(evt(1,'Unsafe',{full_challonge_url:'https://evil.invalid/x'})),null);
 assert.throws(()=>settingsOf({raceA:0}));assert.throws(()=>settingsOf({aliases:JSON.parse('{"__proto__":"x"}')}));
});

test('global app cap stops upstream requests and sign-out revokes session',async()=>{
 const f=fixture({TV_APP_MONTHLY_CAP:'2'}),a=await f.sign();assert.equal(f.calls.length,2);
 assert.equal((await f.action(a,'list')).status,429);assert.equal(f.calls.length,2);
 assert.equal((await f.action(a,'logout')).status,303);
 assert.equal((await f.action(a,'list')).status,401);assert.equal(f.calls.length,2);f.db.close()
});
test('invalid origin/production origin and invalid display reject without upstream',async()=>{
 const f=fixture();assert.equal((await f.req('/screen/'+'x'.repeat(43))).status,404);
 f.env.TV_ORIGIN='https://www.fremontopen.com';assert.equal((await f.req('/auth/challonge/start',{hostname:f.env.TV_ORIGIN})).status,404);assert.equal(f.calls.length,0);f.db.close();
});

test('identity-only login discards tokens and blocks tournament requests',async()=>{
 const f=fixture({TV_LIVE_ENABLED:'login',TV_TOKEN_KEY:''});
 f.control.scope='me';
 const r=await f.finish(await f.begin());
 assert.equal(r.status,303);
 const cookie=f.take(r,'__Host-organizer_tv_session');
 const page=await (await f.req('/organizer',{cookie})).text();
 assert.match(page,/Signed in as .*\x40alice/);
 const a={cookie,csrf:page.match(/name="csrf" value="([^"]+)"/)[1]};
 assert.equal(f.db.db.prepare('SELECT credentials FROM organizers').get().credentials,null);
 assert.equal((await f.action(a,'list')).status,403);
 assert.equal((await f.action(a,'logout')).status,303);
 assert.equal(f.calls.length,2);
 f.db.close();
});

test('organizer app ownership, encrypted storage, re-login, authenticated reads and removal',async()=>{
 const f=fixture({TV_LIVE_ENABLED:'organizer-key'});f.control.scope='me';
 async function enter(){
  const cookie=f.take(await f.finish(await f.begin()),'__Host-organizer_tv_session');
  const page=await (await f.req('/organizer',{cookie})).text();
  assert(!page.includes('secret-alice'));
  return {cookie,page,csrf:page.match(/name="csrf" value="([^"]+)"/)[1]};
 }
 const creds=id=>({client_id:id,client_secret:'secret-'+id});
 const a=await enter();assert.match(a.page,/Client ID/);assert.match(a.page,/Client Secret/);
 assert.equal((await f.action(a,'connect-key',creds('mock-client'))).status,400);
 assert.equal((await f.action(a,'connect-key',{...creds('alice'),client_secret:'wrong'})).status,422);assert.match(a.page,/Verify and save/);assert.match(a.page,/@alice/);
 const stored=()=>f.db.db.prepare('SELECT credentials FROM organizers').get().credentials;
 assert.equal((await f.action(a,'connect-key',creds('bob'))).status,403);
 assert.equal(stored(),null);
 assert.equal((await f.action(a,'connect-key',creds('alice'))).status,303);
 assert(stored()&&!stored().includes('secret-alice')&&!stored().includes('app-alice'));
 await f.action(a,'logout');
 const b=await enter();assert(!b.page.includes('Verify and save'));assert.match(b.page,/@alice/);
 assert.equal((await f.action(b,'list')).status,303);
 assert.equal(f.calls.at(-1).auth,'Bearer app-alice');
 assert.match(b.page,/Replace credentials/);
 const original=stored();
 assert.equal((await f.action(b,'replace-key',creds('bob'))).status,403);
 assert.equal(stored(),original);
 assert.equal((await f.action(b,'replace-key',creds('alice-new'))).status,303);
 assert.equal((await f.action(b,'list')).status,303);
 assert.equal(f.calls.at(-1).auth,'Bearer app-alice-new');
 f.advance(3610000);
 const start=f.calls.length;
 assert.equal((await f.action(b,'list')).status,303);
 assert.deepEqual(f.calls.slice(start).map(x=>x.path),['/oauth/token','/v2.1/me.json','/v2.1/tournaments.json']);
 assert.equal(f.calls.at(-1).auth,'Bearer app-alice-new');
 assert.equal((await f.select(b,101,{tableCount:'0'})).status,400);
 assert.equal((await f.select(b,101,{tableCount:'1'})).status,303);
 assert.equal((await f.action(b,'refresh')).status,303);
 assert(!f.calls.some(c=>c.path.endsWith('/stations.json')));
 const snap=(await f.snap('/screen/'+f.db.db.prepare('SELECT display FROM organizers').get().display)).snapshot;
 assert.equal(snap.tableCount,1);assert.equal(snap.tables.length,1);assert.equal(snap.ready.length,1);
 assert.equal(snap.tables[0].name,'Ready to play');
 assert(f.calls.slice(-3).every(c=>c.auth==='Bearer app-alice-new'));
 assert.equal((await f.action(b,'remove-key')).status,400);
 assert(stored());
 assert.equal((await f.action(b,'remove-key',{confirm:'yes'})).status,303);
 assert.match(await (await f.req('/organizer',{cookie:b.cookie})).text(),/Verify and save/);
 assert.equal(stored(),null);f.db.close();
});
test('station-free capacity gives underway matches priority over suggested order',()=>{
 const players=[1,2,3,4].map(i=>rec(i,{name:'Player '+i},'participant'));
 const matches=[1,2].map(i=>rec(i,{player1_id:2*i-1,player2_id:2*i,state:'open',suggested_play_order:i,underway_at:i===2?'2026-01-01T00:00:00Z':null},'match'));
 const snap=project({state:'underway'},players,matches,[],settingsOf({tableCount:1}),Date.now());
 assert.equal(snap.tables[0].name,'In progress');assert.equal(snap.tables[0].match.match,'2');
 assert.equal(snap.ready[0].match,'1');assert(!/elo|appearances/i.test(JSON.stringify(snap)));
});

// Native same-origin form navigations send Origin: null under no-referrer.
// Preserve the actual origin on organizer pages only; reject all untrusted POSTs.
test('organizer form referrer policy supports native save and logout without weakening CSRF',async()=>{
 const f=fixture({TV_LIVE_ENABLED:'organizer-key'});f.control.scope='me';
 const cookie=f.take(await f.finish(await f.begin()),'__Host-organizer_tv_session');
 const page=await f.req('/organizer',{cookie});
 const body=await page.text(), csrf=body.match(/name="csrf" value="([^"]+)"/)[1];
 assert.equal(page.headers.get('Referrer-Policy'),'same-origin');
 const a={cookie,csrf}, creds={client_id:'alice',client_secret:'secret-alice'};
 const before=f.calls.length;
 for(const originHeader of ['null',undefined,'https://elsewhere.invalid']){
   assert.equal((await f.action(a,'connect-key',creds,{originHeader})).status,403);
   assert.equal((await f.action(a,'logout',{},{originHeader})).status,403);
 }
 assert.equal((await f.action(a,'connect-key',{...creds,csrf:'invalid'})).status,403);
 assert.equal(f.calls.length,before);
 assert.equal(f.db.db.prepare('SELECT credentials FROM organizers').get().credentials,null);
 assert.equal((await f.action(a,'connect-key',creds)).status,303);
 const dashboard=await f.req('/organizer',{cookie});
 assert.equal(dashboard.headers.get('Referrer-Policy'),'same-origin');
 const display=f.db.db.prepare('SELECT display FROM organizers').get().display;
 assert.equal((await f.req('/screen/'+display)).headers.get('Referrer-Policy'),'no-referrer');
 assert.equal((await f.action(a,'logout')).status,303);
 assert.equal((await f.action(a,'list')).status,401);
 assert.equal((await f.req('/organizer')).headers.get('Referrer-Policy'),'no-referrer');
 f.db.close();
});
test('identity-only and OAuth organizer dashboards retain same-origin policy',async()=>{
 for(const mode of ['login','1']){
   const f=fixture({TV_LIVE_ENABLED:mode});
   if(mode==='login')f.control.scope='me';
   const cookie=f.take(await f.finish(await f.begin()),'__Host-organizer_tv_session');
   const page=await f.req('/organizer',{cookie});
   assert.equal(page.headers.get('Referrer-Policy'),'same-origin');
   const a={cookie,csrf:(await page.text()).match(/name="csrf" value="([^"]+)"/)[1]};
   assert.equal((await f.action(a,'logout')).status,303);
   f.db.close();
 }
});

test('short links are session-bound, idempotent, unchanged by selection and revoked on reset',async()=>{
 const links=new Map(),ensures=[];
 const f=fixture({TV_LIVE_ENABLED:'organizer-key',QR_TV:{
   async read(display){return links.get(display)??null},
   async ensure(display){ensures.push(display);if(!links.has(display))links.set(display,{url:'https://qr.subikistudios.com/?tv'+String(links.size+1).padStart(6,'0'),enabled:true});return links.get(display)}
 }});
 f.control.scope='me';
 async function signAndConnect(who){
   const cookie=f.take(await f.finish(await f.begin(),who),'__Host-organizer_tv_session');
   const page=await (await f.req('/organizer',{cookie})).text();
   const s={cookie,csrf:page.match(/name="csrf" value="([^"]+)"/)[1]};
   assert.equal((await f.action(s,'connect-key',{client_id:who,client_secret:'secret-'+who})).status,303);
   return s;
 }
 const a=await signAndConnect('alice'),b=await signAndConnect('bob');
 const current=async s=>{const page=await(await f.req('/organizer',{cookie:s.cookie})).text();return {page,display:page.match(/\/screen\/([A-Za-z0-9_-]{43})/)[1],short:page.match(/https:\/\/qr\.subikistudios\.com\/\?tv\d{6}/)?.[0]}};
 const ad=(await current(a)).display,bd=(await current(b)).display;
 assert.notEqual(ad,bd);
 const upstream=f.calls.length;
 assert.equal((await f.action(a,'short-link',{display:bd},{originHeader:'https://elsewhere.invalid'})).status,403);
 assert.equal((await f.action(a,'short-link',{csrf:'bad'})).status,403);
 assert.equal((await f.req('/organizer/action',{method:'POST',originHeader:origin,form:{action:'short-link'}})).status,401);
 assert.equal((await f.action(a,'short-link',{display:bd})).status,303);
 assert.deepEqual(ensures,[ad]);assert.equal(f.calls.length,upstream);
 const aLink=(await current(a)).short;assert.match(aLink,/tv000001$/);
 assert.equal((await current(b)).short,undefined);
 assert.equal((await f.action(b,'short-link')).status,303);
 assert.match((await current(b)).short,/tv000002$/);
 assert.equal((await f.action(a,'short-link')).status,303);
 assert.equal((await current(a)).short,aLink);
 const image=await f.req('/organizer/short-qr',{cookie:a.cookie});
 assert.equal(image.status,200);assert.equal(await image.text(),qrSvg(aLink));
 assert.equal((await f.req('/organizer/short-qr')).status,401);
 assert.equal((await f.action(a,'list')).status,303);
 assert.equal((await f.select(a,101,{tableCount:'4'})).status,303);
 assert.equal((await current(a)).short,aLink);
 assert.equal((await f.action(a,'unpublish')).status,303);
 assert.equal((await current(a)).short,aLink);
 assert.equal((await f.action(a,'rotate')).status,303);
 assert.equal((await f.req('/screen/'+ad)).status,404);
 assert.equal((await current(a)).short,undefined);
 assert.equal((await f.action(a,'short-link')).status,303);
 assert.notEqual((await current(a)).short,aLink);
 assert.match((await current(b)).short,/tv000002$/);
 f.db.close();
});
test('QR service outage or unexpected URL never breaks the direct display link',async()=>{
 const f=fixture({QR_TV:{async read(){throw Error('offline')},async ensure(){return {url:'https://evil.invalid/',enabled:true}}}});
 const a=await f.sign();
 const before=f.calls.length;
 assert.match(await(await f.req('/organizer',{cookie:a.cookie})).text(),/Short link service temporarily unavailable/);
 assert.equal((await f.action(a,'short-link')).status,503);
 assert.equal((await f.req(a.screen)).status,200);
 assert.equal(f.calls.length,before);
 f.db.close();
});
