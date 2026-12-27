// Match-level ELO from Fremont Open's own published archive.
// Same expected-score formula as frontend/src/lib/api.js and backend/players_extras.py.
// Local ELO is already trained on completed races; do not compound rack odds.
const validRating=n=>Number.isSafeInteger(n)&&n>0;
const validRace=n=>Number.isSafeInteger(n)&&n>0&&n<=99;
export function matchPrediction(match,event,players){
  if(!Array.isArray(players)||players.length!==2||
     !Number.isSafeInteger(match?.round)||match.round===0)return null;
  const race=match.round>0?event?.race_a:event?.race_b;
  if(!validRace(race))return null;
  const [a,b]=players;
  if(!validRating(a?.elo)||!validRating(b?.elo))return null;
  const probability=1/(1+Math.pow(10,(b.elo-a.elo)/400));
  const percent=Math.round(100*Math.max(probability,1-probability));
  if(percent===50)return null;
  return {favorite:probability>.5?"top":"bottom",percent,basis:"Fremont Open match ELO"};
}
