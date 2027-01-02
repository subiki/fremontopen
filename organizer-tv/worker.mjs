import {eventOf,ident,settingsOf,project} from './projection.mjs';
import {dashboard,keySetup,signedIn,login,screen,style,screenScript} from './views.mjs';
import {qrSvg} from './qr.mjs';
const api='https://api.challonge.com';
const callback='/auth/challonge/callback';
const scopes=['me','tournaments:read','matches:read','participants:read'];
const sn='__Host-organizer_tv_session', tn='__Host-organizer_tv_oauth';
const enc=new TextEncoder(), dec=new TextDecoder();
const b64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
const un64=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0));
const rand=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
const validKey=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{43}$/.test(s);
const shortLink=value=>value&&typeof value.enabled==='boolean'&&typeof value.url==='string'&&/^https:\/\/qr\.subikistudios\.com\/\?tv[0-9]{6}$/.test(value.url)?{url:value.url,enabled:value.enabled}:null;

const digest=async s=>b64(await crypto.subtle.digest('SHA-256',enc.encode(s)));
const cookie=(name,value,age)=>name+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+age;
const getCookie=(req,name)=>{const a=(req.headers.get('Cookie')??'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(name+'='));return a.length===1?a[0].slice(name.length+1):''};
const headers={'Cache-Control':'private, no-store, max-age=0','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow','Strict-Transport-Security':'max-age=31536000',
 'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'"};
const response=(body,status=200,extra={},cookies=[])=>{const h=new Headers({...headers,...extra});for(const c of cookies)h.append('Set-Cookie',c);return new Response(body,{status,headers:h})};
const json=(body,status=200)=>response(JSON.stringify(body),status,{'Content-Type':'application/json; charset=utf-8'});
const html=(body,status=200,cookies=[])=>response(body,status,{'Content-Type':'text/html; charset=utf-8'},cookies);
// Organizer form navigations need an actual same-origin Origin header.
// A no-referrer page makes native POSTs send Origin: null (Fetch standard).
// Keep no-referrer on public display links, OAuth responses, and unauthenticated pages.
const organizerHtml=body=>response(body,200,{'Content-Type':'text/html; charset=utf-8','Referrer-Policy':'same-origin'});
const move=(location,cookies=[])=>response(null,303,{Location:location},cookies);
class Fault extends Error{constructor(code,message){super(message);this.code=code}}
const fail=(code,message)=>{throw new Fault(code,message)};
function originOf(env){
 try{const u=new URL(env.TV_ORIGIN);if(u.protocol!=='https:'||u.origin!==env.TV_ORIGIN||u.username||u.password||u.port||/(^|\.)fremontopen\.com$/i.test(u.hostname))return null;return u.origin}catch{return null}
}
const loginOnly=env=>env.TV_LIVE_ENABLED==='login';
const byKey=env=>env.TV_LIVE_ENABLED==='organizer-key';
const requested=env=>loginOnly(env)||byKey(env)?['me']:scopes;
const live=env=>(loginOnly(env)||byKey(env)||env.TV_LIVE_ENABLED==='1')&&typeof env.TV_OAUTH_CLIENT_ID==='string'&&!!env.TV_OAUTH_CLIENT_ID&&typeof env.TV_OAUTH_CLIENT_SECRET==='string'&&!!env.TV_OAUTH_CLIENT_SECRET&&(loginOnly(env)||(validKey(env.TV_TOKEN_KEY)&&un64(env.TV_TOKEN_KEY).length===32));
const numeric=(s,d,min,max)=>{const n=Number(s);return Number.isInteger(n)&&n>=min&&n<=max?n:d};
const tenantCap=e=>numeric(e.TV_TENANT_MONTHLY_CAP,60,1,2000);
const appCap=e=>numeric(e.TV_APP_MONTHLY_CAP,300,1,10000);
const interval=e=>numeric(e.TV_POLL_SECONDS,120,60,3600)*1000;
const q=(db,sql,...v)=>db.prepare(sql).bind(...v);
const first=(db,sql,...v)=>q(db,sql,...v).first();
const all=async(db,sql,...v)=>(await q(db,sql,...v).all()).results;
const run=(db,sql,...v)=>q(db,sql,...v).run();
const month=ms=>new Date(ms).toISOString().slice(0,7);
const parse=(x,fallback)=>{try{return JSON.parse(x)}catch{return fallback}};
async function cryptKey(env){return crypto.subtle.importKey('raw',un64(env.TV_TOKEN_KEY),'AES-GCM',false,['encrypt','decrypt'])}
async function seal(env,id,p){
 const iv=crypto.getRandomValues(new Uint8Array(12));
 return b64(iv)+'.'+b64(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode('organizer-tv:'+id)},await cryptKey(env),enc.encode(JSON.stringify(p))));
}
async function open(env,id,s){
 const [iv,body,extra]=String(s).split('.');if(!iv||!body||extra!==undefined)fail(401,'Reconnect Challonge');
 try{return JSON.parse(dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:un64(iv),additionalData:enc.encode('organizer-tv:'+id)},await cryptKey(env),un64(body))))}catch{fail(401,'Reconnect Challonge')}
}
async function charge(db,id,cap,stamp,amount=1){
 if(amount>cap)fail(429,'Request budget reached');
 const row=await first(db,'INSERT INTO usage(tenant,month,count) VALUES(?,?,?) ON CONFLICT(tenant,month) DO UPDATE SET count=count+excluded.count WHERE count+excluded.count<=? RETURNING count',id,month(stamp),amount,cap);
 if(!row)fail(429,'Request budget reached');
}
async function session(db,req,stamp){
 const value=getCookie(req,sn);if(!validKey(value))return null;
 return first(db,'SELECT s.tenant,s.csrf,s.id FROM sessions s WHERE s.id=? AND s.expires>?',await digest(value),stamp);
}
async function lease(db,id,stamp,fn){
 const token=rand();const row=await first(db,'UPDATE organizers SET lease=?,lease_until=? WHERE id=? AND lease_until<=? RETURNING *',token,stamp+300000,id,stamp);
 if(!row)fail(409,'Organizer busy; try again shortly');
 try{return await fn(row,token)}finally{await run(db,'UPDATE organizers SET lease=NULL,lease_until=0 WHERE id=? AND lease=?',id,token)}
}
async function form(req,origin,csrf){
 if(req.headers.get('Origin')!==origin||!/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers.get('Content-Type')??''))fail(403,'Request denied');
 const reader=req.body?.getReader();if(!reader)fail(400,'Missing form');
 let n=0,buf='';const decoder=new TextDecoder();
 for(;;){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>12000){await reader.cancel();fail(413,'Form too large')}buf+=decoder.decode(value,{stream:true})}
 const p=new URLSearchParams(buf+decoder.decode());
 if(p.getAll('csrf').length!==1||p.get('csrf')!==csrf)fail(403,'Request denied');
 return p;
}
function tokenShape(payload,stamp,previous,scopes){
 const access=payload?.access_token, refresh=payload?.refresh_token??previous?.refresh;
 const exp=Number(payload?.expires_in);
 const granted=String(payload?.scope??previous?.scope??'').split(/\s+/).filter(Boolean);
 if(typeof access!=='string'||!access||access.length>8192||typeof refresh!=='string'||!refresh||refresh.length>8192||
  !Number.isSafeInteger(exp)||exp<1||exp>31536000||String(payload?.token_type??'Bearer').toLowerCase()!=='bearer'||
  scopes.some(x=>!granted.includes(x))||granted.some(x=>!scopes.includes(x)))fail(401,'Challonge did not grant the requested read-only access');
 return {access,refresh,expires:stamp+exp*1000,scope:granted.join(' ')};
}
export function makeWorker(fetcher=(...a)=>fetch(...a),clock=()=>Date.now()){
 async function provider(env,id,path,options={}){
  if(!live(env))fail(503,'Challonge is not configured');
  // Count attempts, including errors, before the network call. Global cap also bounds pre-identity exchanges.
  if(id)await charge(env.TV_DB,id,tenantCap(env),clock());
  await charge(env.TV_DB,'*app*',appCap(env),clock());
  let r;
  try{r=await fetcher(api+path,{...options,redirect:'manual',signal:AbortSignal.timeout(8000)})}catch{fail(502,'Challonge unreachable')}
  if(!r.ok){if(r.status===401||r.status===403)fail(401,'Reconnect Challonge');if(r.status===429)fail(429,'Challonge rate limit');fail(502,'Challonge unavailable')}
  try{return await r.json()}catch{fail(502,'Invalid Challonge response')}
 }
 const authHeaders=t=>({'Authorization':'Bearer '+t,'Authorization-Type':'v2','Accept':'application/json','Content-Type':'application/vnd.api+json'});
 async function exchange(env,id,params,previous=null){
  const body=new URLSearchParams({...params,client_id:env.TV_OAUTH_CLIENT_ID,client_secret:env.TV_OAUTH_CLIENT_SECRET});
  return tokenShape(await provider(env,id,'/oauth/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','Accept':'application/json'},body}),clock(),previous,requested(env));
 }
 async function organizerGrant(env,row,client,secret){
  if(client===env.TV_OAUTH_CLIENT_ID)fail(400,'Use a separate tournament app, not the site login app.');
  const body=new URLSearchParams({grant_type:'client_credentials',client_id:client,client_secret:secret,scope:scopes.join(' ')});
  let grant;
  try{
   grant=await provider(env,row.id,'/oauth/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body});
  }catch(e){
   if(e instanceof Fault&&[401,502].includes(e.code))fail(422,'Could not obtain an app token. Check the Client ID and Client Secret in Challonge Connect.');
   throw e;
  }
  const ttl=Number(grant?.expires_in);
  if(typeof grant?.access_token!=='string'||!grant.access_token||grant.access_token.length>8192||
     String(grant.token_type??'bearer').toLowerCase()!=='bearer')fail(502,'Invalid Challonge app token response');
  const token={kind:'app',client,secret,access:grant.access_token,expires:clock()+(Number.isFinite(ttl)&&ttl>0?Math.min(ttl,86400):0)*1000};
  let profile;
  try{profile=await get(env,row.id,token,'/me.json')}catch(e){
   if(e instanceof Fault&&[401,502].includes(e.code))fail(422,'Challonge issued an app token but could not verify its owner.');
   throw e;
  }
  if(profile?.data?.type!=='user'||ident(profile.data.id)!==row.subject)fail(403,'The app owner must match the signed-in Challonge account.');
  return token;
 }
 async function tokens(env,row,leaseId){
  if(!row.connected||!row.credentials)fail(401,'Reconnect Challonge');
  let token=await open(env,row.id,row.credentials);
  if(byKey(env)){
   if(token.kind!=='app'||!token.client||!token.secret)fail(409,'Use Replace credentials to connect a Challonge app.');
   if(!token.access||token.expires<=clock()+60000){
    token=await organizerGrant(env,row,token.client,token.secret);
    const saved=await first(env.TV_DB,'UPDATE organizers SET credentials=? WHERE id=? AND lease=? RETURNING id',await seal(env,row.id,token),row.id,leaseId);
    if(!saved)fail(409,'Organizer changed');
   }
   return token;
  }
  if(token.kind==='v1'||token.kind==='app')fail(401,'Reconnect Challonge');
  if(token.expires<=clock()+60000){
   token=await exchange(env,row.id,{grant_type:'refresh_token',refresh_token:token.refresh},token);
   const result=await first(env.TV_DB,'UPDATE organizers SET credentials=? WHERE id=? AND lease=? RETURNING id',await seal(env,row.id,token),row.id,leaseId);
   if(!result)fail(409,'Organizer changed');
  }
  return token;
 }
 async function get(env,id,token,path,params={}){
  const search=new URLSearchParams(params);
  return provider(env,id,'/v2.1'+path+(search.size?'?'+search:''),{method:'GET',headers:authHeaders(token.access)});
 }
 async function list(env,id,token,path,params={}){
  const out=[],seen=new Set();
  for(let page=1;page<=3;page++){
   const p=await get(env,id,token,path,{...params,page:String(page),per_page:'100'});
   if(!Array.isArray(p?.data))fail(502,'Invalid Challonge collection');
   for(const x of p.data){const rid=ident(x?.id);if(!rid||seen.has(rid))fail(502,'Inconsistent Challonge collection');seen.add(rid);out.push(x)}
   if(!p.links?.next&&p.data.length<100)return out;
   if(!p.data.length)fail(502,'Incomplete Challonge collection');
  }
  fail(502,'Too many collection pages for this pilot');
 }
 async function markError(env,id,leaseId,e){
   const disconnected=!byKey(env)&&e instanceof Fault&&e.code===401;
   const limited=e instanceof Fault&&e.code===429;
   await run(env.TV_DB,'UPDATE organizers SET status=?,connected=CASE WHEN ? THEN 0 ELSE connected END,credentials=CASE WHEN ? THEN NULL ELSE credentials END,auto=CASE WHEN ? THEN 0 ELSE auto END,next_due=? WHERE id=? AND lease=?',
    disconnected?'disconnected':e instanceof Fault&&e.code===429?'budget':'stale',+disconnected,+disconnected,+(disconnected||limited),clock()+interval(env),id,leaseId);
 }
 async function refresh(env,row,leaseId){
  if(!row.selected)fail(409,'Choose an event first');
  if(!live(env))fail(503,'Challonge is not configured');
  if(row.next_due>clock())fail(429,'Wait until the next refresh window');
  try{
   const event=parse(row.events,[]).find(x=>x.id===row.selected);if(!event)fail(409,'Load your tournaments again');
   const token=await tokens(env,row,leaseId), base='/tournaments/'+event.id, params=event.community?{community_id:event.community}:{};
   const payload=await get(env,row.id,token,base+'.json',params);
   const current=eventOf(payload?.data);
   // If visibility changes, immediately remove the public selection and stored snapshot.
   if(!current||current.id!==event.id){
    await run(env.TV_DB,'DELETE FROM snapshots WHERE tenant=? AND event=?',row.id,event.id);
    await run(env.TV_DB,'UPDATE organizers SET selected=NULL,auto=0,status=? WHERE id=? AND lease=?','waiting',row.id,leaseId);
    fail(409,'Event is no longer verified public');
   }
   const participants=await list(env,row.id,token,base+'/participants.json',params),
     matches=await list(env,row.id,token,base+'/matches.json',params),
     stations=byKey(env)?[]:await list(env,row.id,token,base+'/stations.json',params);
   const snapshot=project(current,participants,matches,stations,settingsOf({... (byKey(env)?{tableCount:4}:{}),...parse(row.settings,{})}),clock());
   const stamp=clock();
   // Publish only while the same tenant, selected event and collector lease still match.
   const saved=await first(env.TV_DB,'INSERT INTO snapshots(tenant,event,payload,updated) SELECT id,?,?,? FROM organizers WHERE id=? AND selected=? AND lease=? ON CONFLICT(tenant,event) DO UPDATE SET payload=excluded.payload,updated=excluded.updated RETURNING event',event.id,JSON.stringify(snapshot),stamp,row.id,event.id,leaseId);
   if(!saved)fail(409,'Organizer changed');
   await run(env.TV_DB,'UPDATE organizers SET status=?,next_due=?,auto=CASE WHEN ? THEN 0 ELSE auto END WHERE id=? AND lease=?','ready',stamp+interval(env),+(snapshot.phase==='complete'),row.id,leaseId);
  }catch(e){await markError(env,row.id,leaseId,e);throw e}
 }
 const errorResponse=e=>response(e instanceof Fault?e.message:'Request unavailable',e instanceof Fault?e.code:503,{'Content-Type':'text/plain; charset=utf-8'});
 async function handle(req,env){
   const url=new URL(req.url), origin=originOf(env), db=env.TV_DB, stamp=clock(), path=url.pathname;
   if(!origin||!db||url.origin!==origin)return response('Not found',404);
   if(req.method==='GET'&&path==='/organizer.css')return response(style,200,{'Content-Type':'text/css; charset=utf-8'});
   if(req.method==='GET'&&path==='/screen.js')return response(screenScript,200,{'Content-Type':'text/javascript; charset=utf-8'});
   const screenPath=/^\/screen\/([A-Za-z0-9_-]{43})(?:\/(snapshot|qr))?$/.exec(path);
   if(screenPath){
     if(req.method!=='GET')return response('Method not allowed',405,{Allow:'GET'});
     const row=await first(db,'SELECT id,selected,connected,status FROM organizers WHERE display=?',screenPath[1]);
     if(!row)return response('Not found',404);
     if(!screenPath[2])return html(screen());
     const snapshot=row.selected?await first(db,'SELECT payload,updated FROM snapshots WHERE tenant=? AND event=?',row.id,row.selected):null;
     const data=snapshot?parse(snapshot.payload,null):null;
     if(screenPath[2]==='qr'){
       if(!data?.event?.bracket)return response('Not found',404);
       const svg=qrSvg(data.event.bracket);return svg?response(svg,200,{'Content-Type':'image/svg+xml; charset=utf-8'}):response('Not found',404);
     }
     return json({status:!row.connected?'disconnected':!data?'waiting':row.status!=='ready'||stamp-snapshot.updated>interval(env)*2+30000?'stale':'live',snapshot:data});
   }
   if(req.method==='GET'&&path==='/auth/challonge/start'){
    if(!live(env))fail(503,'Organizer sign-in is not configured');
    const state=rand(), browser=rand();
    await run(db,'DELETE FROM oauth_states WHERE expires<=?',stamp);
    await run(db,'INSERT INTO oauth_states(state,browser,expires) VALUES(?,?,?)',await digest(state),await digest(browser),stamp+300000);
    const query=new URLSearchParams({client_id:env.TV_OAUTH_CLIENT_ID,redirect_uri:origin+callback,response_type:'code',scope:requested(env).join(' '),state});
    return move(api+'/oauth/authorize?'+query,[cookie(tn,browser,300)]);
   }
   if(req.method==='GET'&&path===callback){
    const clear=[cookie(tn,'',0)];
    try{
     if(!live(env))fail(503,'Organizer sign-in is not configured');
     const state=url.searchParams.get('state'), code=url.searchParams.get('code'), browser=getCookie(req,tn);
     if(!validKey(state)||!validKey(browser)||url.searchParams.getAll('state').length!==1||url.searchParams.getAll('code').length!==1||!code||code.length>2048||url.searchParams.has('error'))fail(403,'Sign-in denied');
     const valid=await first(db,'DELETE FROM oauth_states WHERE state=? AND browser=? AND expires>? RETURNING state',await digest(state),await digest(browser),stamp);
     if(!valid)fail(403,'Sign-in denied');
     const token=await exchange(env,null,{grant_type:'authorization_code',code,redirect_uri:origin+callback});
     const profile=await get(env,null,token,'/me.json'),subject=ident(profile?.data?.id);
     if(profile?.data?.type!=='user'||!subject)fail(403,'Sign-in denied');
     await run(db,'INSERT INTO organizers(id,subject,display) VALUES(?,?,?) ON CONFLICT(subject) DO NOTHING',rand(),subject,rand());
     const organizer=await first(db,'SELECT id FROM organizers WHERE subject=?',subject);
     const value=rand(), sessionId=await digest(value);
     // Cache only the account label for this session. Identity remains the immutable subject.
     const username=profile.data.attributes?.username;
     await run(db,'CREATE TABLE IF NOT EXISTS session_names (session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE, username TEXT NOT NULL)');
     const prior=await session(db,req,stamp);
     await lease(db,organizer.id,clock(),async(row,leaseId)=>{
       // The two pre-identity attempts are app-capped and charged to the organizer only after resolving identity.
       await charge(db,row.id,tenantCap(env),clock(),2);
       if(!loginOnly(env)&&!byKey(env))await run(db,'UPDATE organizers SET credentials=?,connected=1,status=?,auto=0 WHERE id=? AND lease=?',await seal(env,row.id,token),'stale',row.id,leaseId);
       if(prior)await run(db,'DELETE FROM sessions WHERE id=?',prior.id);
       await run(db,'DELETE FROM sessions WHERE expires<=?',stamp);
       await run(db,'INSERT INTO sessions(id,tenant,csrf,expires) VALUES(?,?,?,?)',sessionId,row.id,rand(),stamp+43200000);
       if(typeof username==='string'&&username.trim())await run(db,'INSERT INTO session_names(session_id,username) VALUES(?,?)',sessionId,username.trim().slice(0,128));
     });
     return move('/organizer',[...clear,cookie(sn,value,43200)]);
    }catch(e){return response(e instanceof Fault&&e.code===503?'Sign-in unavailable':'Sign-in denied; return to the organizer dashboard',e instanceof Fault?e.code:503,{},clear)}
   }
   if(req.method==='GET'&&path==='/organizer/short-qr'){
    const s=await session(db,req,stamp);if(!s)fail(401,'Sign in required');
    if(!env.QR_TV)fail(503,'Short links unavailable');
    const row=await first(db,'SELECT display FROM organizers WHERE id=?',s.tenant);
    if(!row)fail(404,'Not found');
    let link;
    try{link=shortLink(await env.QR_TV.read(row.display))}catch{fail(503,'Short link unavailable')}
    if(!link?.enabled)fail(404,'Short link unavailable');
    const svg=qrSvg(link.url);
    return response(svg,200,{'Content-Type':'image/svg+xml; charset=utf-8'});
   }
   if(req.method==='GET'&&(path==='/'||path==='/organizer')){
    const s=await session(db,req,stamp);if(!s)return html(login(live(env)));
    const row=await first(db,'SELECT id,subject,display,connected,events,selected,settings,status,auto,next_due FROM organizers WHERE id=?',s.tenant);
    if(!row)return html(login(live(env)));
    const hasNames=await first(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='session_names'");
    const label=hasNames?await first(db,'SELECT username FROM session_names WHERE session_id=?',s.id):null;
    row.account=label?.username?'@'+label.username:'Challonge ID '+row.subject+' (sign out and back in to see your username)';
    if(byKey(env)&&!row.connected)return organizerHtml(keySetup(s.csrf,row.account));
    if(loginOnly(env))return organizerHtml(signedIn(s.csrf,row.account));
    const used=await first(db,'SELECT count FROM usage WHERE tenant=? AND month=?',s.tenant,month(stamp));
    let short=null,shortUnavailable=false;
    if(env.QR_TV){
      try{short=shortLink(await env.QR_TV.read(row.display))}catch{shortUnavailable=true}
    }
    return organizerHtml(dashboard(origin,row,s.csrf,used?.count??0,tenantCap(env),env.TV_AUTO_POLL_ENABLED==='1',stamp,byKey(env),{available:!!env.QR_TV,link:short,unavailable:shortUnavailable}));
   }
   if(req.method==='POST'&&path==='/organizer/action'){
    const s=await session(db,req,stamp);if(!s)fail(401,'Sign in required');
    const p=await form(req,origin,s.csrf), action=p.get('action');
    if(action==='logout'){await run(db,'DELETE FROM sessions WHERE id=?',s.id);return move('/organizer',[cookie(sn,'',0)])}
    if(loginOnly(env))fail(403,'Tournament actions disabled');
    await lease(db,s.tenant,stamp,async(row,lock)=>{
      // An organizer is obtained only from the authenticated server session, never a submitted tenant ID.
      if(byKey(env)&&action==='remove-key'){
       if(p.get('confirm')!=='yes')fail(400,'Confirm removal');
       await run(db,'UPDATE organizers SET credentials=NULL,connected=0,auto=0,status=? WHERE id=? AND lease=?','disconnected',row.id,lock);
       return;
      }
      if(byKey(env)&&(action==='connect-key'||action==='replace-key')){
       if(Boolean(row.connected)!==(action==='replace-key'))fail(409,'Reload before changing credentials');
       const fields=['client_id','client_secret'];
       const values=fields.map(field=>p.get(field)?.trim());
       if(fields.some((field,i)=>p.getAll(field).length!==1||!values[i]||!/^[!-~]{1,1024}$/.test(values[i])))fail(400,'Enter the Client ID and Client Secret.');
       const token=await organizerGrant(env,row,...values);
       const saved=await first(db,'UPDATE organizers SET credentials=?,connected=1,auto=0,status=? WHERE id=? AND lease=? RETURNING id',await seal(env,row.id,token),'waiting',row.id,lock);
       if(!saved)fail(409,'Please try again');
       return;
      }
      if(!byKey(env)&&action==='disconnect'){
       await run(db,'UPDATE organizers SET credentials=NULL,connected=0,auto=0,status=? WHERE id=? AND lease=?','disconnected',row.id,lock);
       await run(db,'DELETE FROM sessions WHERE tenant=?',row.id);return;
      }
      if(action==='short-link'){
       if(!row.connected)fail(401,'Reconnect Challonge');
       if(!env.QR_TV)fail(503,'Short links are not configured; use the full TV link');
       try{
        if(!shortLink(await env.QR_TV.ensure(row.display)))throw Error('Invalid short link');
       }catch{fail(503,'Short link unavailable; use the full TV link or retry')}
       return;
      }
      if(action==='rotate'){await run(db,'UPDATE organizers SET display=? WHERE id=? AND lease=?',rand(),row.id,lock);return}
      if(action==='unpublish'){await run(db,'UPDATE organizers SET selected=NULL,auto=0,status=? WHERE id=? AND lease=?','waiting',row.id,lock);await run(db,'DELETE FROM snapshots WHERE tenant=?',row.id);return}
      if(!row.connected)fail(401,'Reconnect Challonge');
      if(action==='list'){
       try{
        const token=await tokens(env,row,lock), events=(await list(env,row.id,token,'/tournaments.json')).map(eventOf).filter(Boolean);
        const selected=events.some(x=>x.id===row.selected)?row.selected:null;
        await run(db,'UPDATE organizers SET events=?,selected=?,auto=CASE WHEN ? IS NULL THEN 0 ELSE auto END WHERE id=? AND lease=?',JSON.stringify(events),selected,selected,row.id,lock);
        if(!selected&&row.selected)await run(db,'DELETE FROM snapshots WHERE tenant=? AND event=?',row.id,row.selected);
       }catch(e){await markError(env,row.id,lock,e);throw e}
       return;
      }
      if(action==='select'){
       const id=ident(p.get('event'));
       if(!id||!parse(row.events,[]).some(x=>x.id===id))fail(404,'Event not in your tournament list');
       let settings;try{settings=settingsOf({tableCount:byKey(env)?Number(p.get('tableCount')??4):null,raceA:Number(p.get('raceA')),raceB:Number(p.get('raceB')),breakRule:p.get('breakRule'),aliases:JSON.parse(p.get('aliases')||'{}')})}catch{fail(400,'Check race lengths and table count (1–32)')}
       await run(db,'UPDATE organizers SET selected=?,settings=?,auto=?,status=?,next_due=0 WHERE id=? AND lease=?',id,JSON.stringify(settings),+(p.get('auto')==='1'&&env.TV_AUTO_POLL_ENABLED==='1'),'waiting',row.id,lock);
       // A switch does not show a previous cached event; first refresh must revalidate visibility.
       await run(db,'DELETE FROM snapshots WHERE tenant=? AND event=?',row.id,id);
       return;
      }
      if(action==='refresh'){await refresh(env,row,lock);return}
      fail(400,'Unknown action');
    });
    return move('/organizer',action==='disconnect'?[cookie(sn,'',0)]:[]);
   }
   return response('Not found',404);
 }
 return {async fetch(req,env){try{return await handle(req,env)}catch(e){return errorResponse(e)}},
 async scheduled(_event,env){
   if(loginOnly(env)||!originOf(env)||!env.TV_DB||!live(env)||env.TV_AUTO_POLL_ENABLED!=='1')return;
   const due=await all(env.TV_DB,'SELECT id FROM organizers WHERE auto=1 AND connected=1 AND selected IS NOT NULL AND next_due<=? AND lease_until<=? ORDER BY next_due LIMIT 5',clock(),clock());
   for(const x of due){try{await lease(env.TV_DB,x.id,clock(),async(row,token)=>{if(row.auto&&row.connected&&row.next_due<=clock())await refresh(env,row,token)})}catch{}}
 }};
}
export default makeWorker();

