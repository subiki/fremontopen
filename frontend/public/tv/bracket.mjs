import {FALLBACK,selectEvent,bracketUrl} from "./events.mjs?v=1";
let event=FALLBACK;
try{
  const response=await fetch("events.json",{cache:"no-store"});
  if(response.ok)event=selectEvent(await response.json())||FALLBACK;
}catch{}
const link=document.getElementById("bracket-link");
link.href=bracketUrl(event);
document.getElementById("notice").textContent="Opening "+event.ball+"-ball tournament.";
window.location.replace(link.href);
