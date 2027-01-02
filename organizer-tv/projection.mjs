// Derived from the production snapshot's read-only projection, with no archive imports.
export const ident = value => /^(?:[1-9][0-9]{0,19})$/.test(String(value??'')) ? String(value) : null;
export const text = (v,n=100) => typeof v==='string' ? v.trim().slice(0,n) : '';
const number = v => typeof v==='number' && Number.isSafeInteger(v) ? v : typeof v==='string' && /^-?\d{1,9}$/.test(v) ? Number(v) : null;
const attrs = x => x?.attributes ?? {};
const rel=(x,side)=>ident(x?.relationships?.[side]?.data?.id)??ident(attrs(x).relationships?.[side]?.data?.id)??ident(attrs(x)[side+'_id']);
export function eventOf(record){
  const a=attrs(record), id=ident(record?.id), name=text(a.name,120);
  if(!id||!name||a.private!==false)return null;
  let bracket=null;
  const supplied=a.full_challonge_url??a.full_url??a.challonge_url;
  const slug=text(a.url,100);
  try{
    const u=new URL(supplied??('https://challonge.com/'+slug));
    if(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&
      /^(?:[a-z0-9-]+\.)?challonge\.com$/.test(u.hostname)&&/^\/[A-Za-z0-9_-]{1,100}\/?$/.test(u.pathname))bracket=u.href;
  }catch{}
  if(!bracket)return null;
  const community=text(a.community?.subdomain??a.community_id??'',80);
  // Never guess a community or add manage scope: only use a provider-returned safe locator.
  if(community&&!/^[A-Za-z0-9_-]+$/.test(community))return null;
  return {id,name,bracket,community,date:text(a.starts_at??a.start_at,30),format:text(a.tournament_type,40),game:text(a.game_name,40),state:text(a.state,30)};
}
export function settingsOf(x={}){
 if(!x||typeof x!=='object'||Array.isArray(x))throw Error('invalid settings');
 const race=v=>{if(!Number.isInteger(v)||v<1||v>99)throw Error('invalid race');return v};
 const rules=['Loser breaks','Winner breaks','Alternate breaks','Not specified'];
 const breakRule=x.breakRule??'Not specified';if(!rules.includes(breakRule))throw Error('invalid break rule');
 const aliases=x.aliases??{};if(!aliases||typeof aliases!=='object'||Array.isArray(aliases)||Object.keys(aliases).length>32)throw Error('invalid aliases');
 const safe=Object.create(null);
 for(const [k,v] of Object.entries(aliases)){if(!k||k.length>100||typeof v!=='string'||!v.trim()||v.length>60||['__proto__','constructor','prototype'].includes(k))throw Error('invalid station alias');safe[k]=v.trim()}
 const raceA=race(x.raceA??2),raceB=race(x.raceB??2);
 const tableCount=x.tableCount??null;
 if(tableCount!==null&&(!Number.isInteger(tableCount)||tableCount<1||tableCount>32))throw Error('invalid table count');
 return {raceA,raceB,breakRule,aliases:safe,tableCount};
}
export function project(event,participants,matches,stations,settings,stamp){
 const players=new Map(), rows=new Map(), occupied=new Set(), assigned=new Set();
 for(const record of participants){
   const p=attrs(record), id=ident(record.id), name=text(p.name,100).replace(/\s*\*+\s*$/,'').trim();
   if(!id||!name||players.has(id))throw Error('invalid roster');
   players.set(id,{name,seed:number(p.seed),rank:number(p.final_rank),wins:0,losses:0});
 }
 let completed=0;
 for(const record of matches){
   const a=attrs(record), id=ident(record.id), state=text(a.state,20);
   if(!id||rows.has(id)||!['open','pending','complete'].includes(state))throw Error('invalid match');
   const p1=rel(record,'player1'),p2=rel(record,'player2'),pids=[p1,p2];
   const both=p1&&p2&&p1!==p2&&players.has(p1)&&players.has(p2);
   if(state==='open'&&!both)throw Error('unresolved open match');
   if(state==='complete'){
      completed++;
      const winner=rel(record,'winner');
      if(both&&pids.includes(winner)){players.get(winner).wins++;players.get(pids.find(x=>x!==winner)).losses++}
   }
   const round=number(a.round), order=number(a.suggested_play_order);
   const score=text(a.scores_csv??a.score,40);
   rows.set(id,{underway:Boolean(a.underway_at||a.underwayAt),state,pids:both?pids:[],order,round,match:String(order??a.identifier??id).slice(0,20),score: /^[\d,\- ]{1,40}$/.test(score)?score:''});
 }
 const matchView=r=>({match:r.match,round:r.round,side:r.round===null?'':r.round<0?'B':'A',
   race:r.round===null?null:r.round<0?settings.raceB:settings.raceA,score:r.score,
   players:r.pids.map(id=>({name:players.get(id).name}))});
 const tables=[],names=new Set();
 const count=settings.tableCount;
 if(count){
   for(const [id,r] of rows){
    if(!r.underway||r.state!=='open')continue;
    assigned.add(id);for(const pid of r.pids)occupied.add(pid);
    tables.push({name:'In progress',status:'assigned',match:matchView(r)});
   }
 }
 for(const station of count?[]:stations){
   const p=attrs(station),raw=text(p.name,100),name=settings.aliases[raw]??raw;
   if(!name||names.has(name))throw Error('invalid station');
   names.add(name);
   const mid=ident(p.match_id)??rel(station,'match');
   const r=mid?rows.get(mid):null;
   if(mid&&(!r||assigned.has(mid)))throw Error('invalid assignment');
   if(mid){assigned.add(mid);for(const pid of r.pids)occupied.add(pid)}
   tables.push({name,status:!mid?'available':r.state==='open'&&r.pids.length?'assigned':'waiting',match:r?.state==='open'&&r.pids.length?matchView(r):null});
 }
 const started=completed>0||assigned.size>0||[...rows.values()].some(x=>x.state==='open');
 const complete=event.state==='complete'||event.state==='completed'||(rows.size>0&&completed===rows.size);
 const ready=[...rows.entries()].filter(([id,r])=>started&&!complete&&!assigned.has(id)&&r.pids.length===2&&!r.pids.some(x=>occupied.has(x))&&(r.state==='open'||(!count&&r.state==='pending'&&r.order!==null)))
 .sort((a,b)=>(a[1].order??1e9)-(b[1].order??1e9)||Math.abs(a[1].round??1e9)-Math.abs(b[1].round??1e9));
 if(count){
   for(let i=0;i<ready.length&&tables.length<count;){
    const [,r]=ready.splice(i,1)[0];
    if(r.pids.some(pid=>occupied.has(pid)))continue;
    for(const pid of r.pids)occupied.add(pid);
    tables.push({name:'Ready to play',status:'ready',match:matchView(r)});
   }
   for(let i=ready.length-1;i>=0;i--)if(ready[i][1].pids.some(pid=>occupied.has(pid)))ready.splice(i,1);
 }
 const validRanks=complete&&players.size>0&&[...players.values()].every(p=>Number.isInteger(p.rank)&&p.rank>=1&&p.rank<=players.size)&&[...players.values()].filter(p=>p.rank===1).length===1;
 const standings=[...players.values()].map(p=>({name:p.name,rank:validRanks?p.rank:null,wins:p.wins,losses:p.losses})).sort((a,b)=>(a.rank??1e9)-(b.rank??1e9)||b.wins-a.wins||a.losses-b.losses||a.name.localeCompare(b.name));
 return {schema:1,event:{name:event.name,bracket:event.bracket,date:event.date,game:event.game,format:event.format},
  asOf:new Date(stamp).toISOString(),phase:complete?'complete':started?'active':'pre-start',progress:{completed,total:rows.size},
  rules:{raceA:settings.raceA,raceB:settings.raceB,breakRule:settings.breakRule},
  tableCount:count,tables:tables.slice(0,32),ready:ready.slice(0,4).map(([,r])=>matchView(r)),readyCount:ready.length,standings:standings.slice(0,32)};
}

