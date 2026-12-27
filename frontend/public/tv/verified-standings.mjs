// One-time manual transcription of the official completed standings page,
// verified 2026-12-26 5:19 PM PT. No automated scraping or additional API calls.
// Use only for this complete snapshot and exact full roster; later collector
// snapshots with authoritative final_rank fields take precedence.
export const verifiedEvent={
  tournament:"4bs8ball122626",
  source:"https://fremontopen.challonge.com/4bs8ball122626/standings",
  rows:[
    ["Campbell Jackson",1,5,0],["Jason Lambert",2,4,2],["Dani Casper",3,5,2],["Paul Alexander",4,3,2],
    ["Lauren Hargrave",5,2,2],["Rob Blanding",5,3,2],["Dave Koch",7,2,2],["Mis Taamu",7,1,2],
    ["Harry Kinoshita",9,1,2],["John Rahkonen",9,1,2],["Travis Wilson",9,1,2],["Tyrell James",9,0,2],
    ["Eric Horne",13,0,2],["Fred Pennington",13,0,2],["Tyler Karas",13,0,2]
  ]
};
export function verifiedFinalRows(data){
  if(data?.phase!=="complete"||data.tournament!==verifiedEvent.tournament||
     data.rank_source==="challonge-final"||!Array.isArray(data.standings)||
     data.participant_count!==verifiedEvent.rows.length||
     data.standings.length!==verifiedEvent.rows.length)return null;
  const names=new Set(data.standings.map(p=>p?.name));
  if(names.size!==verifiedEvent.rows.length||!verifiedEvent.rows.every(([name])=>names.has(name)))return null;
  return verifiedEvent.rows.map(([name,rank,today_wins,today_losses])=>({name,rank,today_wins,today_losses}));
}
