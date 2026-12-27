// Read only already-published, same-origin Fremont Open archive files.
// Exact normalized canonical names only; ambiguous/missing names are unrated.
export function historyName(name) {
  return typeof name==="string" ? name.normalize("NFKC").replace(/\s*\*+\s*$/,"").trim().replace(/\s+/g," ").toLowerCase() : "";
}
const validCount=n=>Number.isSafeInteger(n)&&n>=0;
export function indexHistory(data) {
  if(!Array.isArray(data?.players)||!data.files||typeof data.files!=="object")throw new Error("Invalid archive");
  const index=new Map();
  for(const p of data.players){
    const key=historyName(p?.name);
    if(!key)continue;
    if(index.has(key)){index.set(key,null);continue;}
    const path=data.files[p.name]?.detail;
    index.set(key,{name:p.name,elo:Number.isSafeInteger(p.elo_rating)&&p.elo_rating>0?p.elo_rating:null,
      wins:validCount(p.races_won)?p.races_won:null,losses:validCount(p.races_lost)?p.races_lost:null,
      appearances:validCount(p.tournaments_played)?p.tournaments_played:null,
      top4:validCount(p.top_4_finishes)?p.top_4_finishes:null,
      detail:typeof path==="string"&&/^data\/players\/[0-9a-f]{12}\/detail\.json$/.test(path)?"/"+path:null});
  }
  return index;
}
export function lifetimeHeadToHead(a,b,ad,bd){
  if(!a||!b||historyName(a.name)===historyName(b.name))return null;
  if(historyName(ad?.player?.name)!==historyName(a.name)||historyName(bd?.player?.name)!==historyName(b.name)||
     !Array.isArray(ad.head_to_head)||!Array.isArray(bd.head_to_head))return null;
  const ar=ad.head_to_head.filter(x=>historyName(x.opponent)===historyName(b.name));
  const br=bd.head_to_head.filter(x=>historyName(x.opponent)===historyName(a.name));
  if(!ar.length&&!br.length)return {a:0,b:0};
  if(ar.length!==1||br.length!==1)return null;
  const [x]=ar,[y]=br;
  if(![x.wins,x.losses,y.wins,y.losses].every(validCount)||x.wins!==y.losses||x.losses!==y.wins)return null;
  return {a:x.wins,b:x.losses};
}
export const historyPairKey=players=>JSON.stringify(players.map(p=>historyName(p.name)));
export function makeHistoryLoader(fetchJson){
  let indexPromise=null;
  const details=new Map();
  const detail=p=>{
    if(!p?.detail)return Promise.resolve(null);
    if(!details.has(p.detail)){
      const promise=fetchJson(p.detail).catch(e=>{details.delete(p.detail);return null;});
      details.set(p.detail,promise);
    }
    return details.get(p.detail);
  };
  const getIndex=()=>{
    if(!indexPromise)indexPromise=fetchJson("/data/players-index.json").then(indexHistory).catch(e=>{indexPromise=null;throw e;});
    return indexPromise;
  };
  const load=async players=>{
    const index=await getIndex();
    const [a,b]=players.map(p=>index.get(historyName(p.name))||null);
    const [ad,bd]=await Promise.all([detail(a),detail(b)]);
    return {players:[a,b],h2h:lifetimeHeadToHead(a,b,ad,bd)};
  };
  load.roster=async players=>{const index=await getIndex();return players.map(p=>index.get(historyName(p.name))||null);};
  return load;
}
