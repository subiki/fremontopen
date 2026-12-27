// One stable URL; register verified event records as part of weekly bracket setup.
export const FALLBACK={slug:"4bs8ball122626",starts_at:"2026-12-26T12:00:00-08:00",ball:8,race_a:2,race_b:2,break_rule:"Loser breaks"};
export function validEvent(e){
  return e&&typeof e.slug==="string"&&/^4bs(?:8|9)ball\d{6}$/.test(e.slug)&&
    Number.isFinite(Date.parse(e.starts_at))&&[8,9].includes(e.ball)&&e.slug.startsWith("4bs"+e.ball)&&
    [e.race_a,e.race_b].every(n=>Number.isInteger(n)&&n>0&&n<=99)&&
    typeof e.break_rule==="string"&&e.break_rule.length<=50;
}
export function selectEvent(manifest,now=Date.now(),requested=null){
  if(manifest?.schema!==1||!Array.isArray(manifest.events)||!manifest.events.every(validEvent)||
    new Set(manifest.events.map(e=>e.slug)).size!==manifest.events.length)return null;
  if(requested)return manifest.events.find(e=>e.slug===requested)||null;
  return [...manifest.events].filter(e=>Date.parse(e.starts_at)<=now)
    .sort((a,b)=>Date.parse(b.starts_at)-Date.parse(a.starts_at))[0]||null;
}
export const snapshotName=e=>"live-"+e.slug+".json";
export const bracketUrl=e=>"https://fremontopen.challonge.com/"+e.slug;
