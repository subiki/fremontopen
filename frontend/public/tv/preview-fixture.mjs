/* UI-only fixture: real public player names, entirely hypothetical event and results.
   No provider requests, no real tournament IDs, no data writes. */
export const PREVIEW_EVENT={slug:"ui-preview-16",starts_at:"2026-12-26T13:00:00-08:00",ball:9,race_a:3,race_b:2,break_rule:"Loser breaks"};
export const PREVIEW_NAMES=[
 "Jason Lambert","Dani Casper","Paul Alexander","Campbell Jackson",
 "Lauren Hargrave","Rob Blanding","Dave Koch","Mis Taamu",
 "Harry Kinoshita","John Rahkonen","Travis Wilson","Tyrell James",
 "Eric Horne","Fred Pennington","Tyler Karas","Jen Ackley"
];
// Eight initial A-side races have been simulated. Their winners are the first
// eight players; the remaining eight have one loss. All 16 remain eligible.
export function createPreviewSnapshot(now=Date.now()){
 const standings=PREVIEW_NAMES.map((name,i)=>({name,rank:i<8?1:9,today_wins:i<8?1:0,today_losses:i<8?0:1}));
 const pair=(a,b,round,order,minutes)=>({order,round,players:[standings[a],standings[b]],observed_since:new Date(now-minutes*60000).toISOString()});
 const matches=[
   pair(0,1,2,9,12),pair(8,9,-1,13,8),
   pair(2,3,2,10,5),pair(10,11,-1,14,3),
   pair(4,5,2,11,10),pair(12,13,-1,15,9),
   pair(6,7,2,12,7),pair(14,15,-1,16,5)
 ];
 return {schema:1,tournament:PREVIEW_EVENT.slug,event:PREVIEW_EVENT,as_of:new Date(now).toISOString(),
  refresh_seconds:300,phase:"active",participant_count:16,progress:{completed:8,total:30},
  standings,tables:matches.slice(0,4).map((match,i)=>({table:"Table "+(i+1),status:"assigned",match})),
  ready:matches.slice(4),rank_source:"synthetic-preview"};
}
