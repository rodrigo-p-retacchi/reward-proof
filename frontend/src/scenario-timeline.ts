import {el} from "./dom.js";
import type {Step} from "./scenario-presets.js";

export function timeline(steps:Step[], initial=0, moved=(index:number)=>{}) {
  let index=Math.max(0,Math.min(initial,steps.length-1));
  let timer:ReturnType<typeof setInterval>|undefined;
  const previous=el("button",{className:"btn secondary",textContent:"Back"});
  const next=el("button",{className:"btn secondary",textContent:"Next"});
  const play=el("button",{className:"btn",textContent:"Play"});
  const current=el("div",{ariaLive:"polite"});
  const panel=el("section",{className:"card"},[el("h2",{textContent:"Step through"}),previous,next,play,current]);
  function stop(){clearInterval(timer);timer=undefined;play.textContent="Play";}
  function show(){
    const step=steps[index]!,before=steps[Math.max(0,index-1)]!;
    previous.disabled=index===0;next.disabled=index===steps.length-1;play.disabled=next.disabled;
    if(next.disabled)stop();
    current.replaceChildren(el("h3",{textContent:`${index+1} / ${steps.length} · ${step.label}`}),
      el("p",{textContent:`${step.passed ? "✓" : "✗"} ${step.reason}`}),
      el("p",{textContent:`Campaign balance: ${before.balance} → ${step.balance} lovelace`}),
      el("p",{className:"hash",textContent:`Claim bitmap: ${before.bitmap} → ${step.bitmap}`}));
    moved(index);
  }
  previous.onclick=()=>{stop();index--;show();};
  next.onclick=()=>{index++;show();};
  play.onclick=()=>{if(timer){stop();return;}play.textContent="Pause";timer=setInterval(()=>{index++;show();},900);};
  show();
  return {panel,stop};
}
