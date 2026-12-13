import {el} from "./dom.js";
import type {EventKind,Scenario} from "./scenario-engine.js";

export function builder(model:Scenario, changed:()=>void) {
  const panel=el("section",{className:"card"});
  const eventList=el("div");
  function numeric(label:string, value:number,min:number,max:number,apply:(n:number)=>void) {
    const input=el("input",{type:"number",value:String(value),min:String(min),max:String(max),step:"1",className:"field"});
    input.oninput=()=>{if(input.checkValidity() && Number.isSafeInteger(input.valueAsNumber)){ apply(input.valueAsNumber); changed(); }};
    return el("label",{},[label,input]);
  }
  function list() {
    eventList.replaceChildren();
    model.events.forEach((event,index)=>{
      const row=el("fieldset",{},[el("legend",{textContent:`Event ${index+1}`})]);
      const kind=el("select",{ariaLabel:"Event type"},["mint","transfer","burn"].map(k=>el("option",{value:k,textContent:k,selected:k===event.kind})));
      const receiver=numeric("Recipient holder",event.receiver+1,1,model.holders,n=>event.receiver=n-1);
      receiver.hidden=event.kind!=="transfer";
      kind.onchange=()=>{event.kind=kind.value as EventKind;receiver.hidden=event.kind!=="transfer";changed();};
      const position=el("output",{textContent:String(event.slot)});
      const slider=el("input",{type:"range",min:"0",max:String(model.end),value:String(event.slot),ariaLabel:`Slot for event ${index+1}`});
      slider.oninput=()=>{event.slot=Number(slider.value);position.textContent=slider.value;changed();};
      const remove=el("button",{className:"btn secondary small",textContent:"Remove event"});
      remove.onclick=()=>{model.events.splice(index,1);list();changed();};
      row.append(kind,numeric("Holder",event.holder+1,1,model.holders,n=>event.holder=n-1),receiver,
        numeric("LP",event.quantity,1,1_000_000,n=>event.quantity=n),el("label",{},["Slot ",position,slider]),remove);
      eventList.append(row);
    });
  }
  const addHolder=el("button",{className:"btn secondary",textContent:`Add holder (${model.holders})`});
  addHolder.onclick=()=>{if(model.holders>=500)return;model.holders++;addHolder.textContent=`Add holder (${model.holders})`;list();changed();};
  const addEvent=el("button",{className:"btn secondary",textContent:"Add event"});
  addEvent.onclick=()=>{if(model.events.length>=500)return; model.events.push({kind:"mint",holder:model.holders-1,receiver:0,quantity:1,slot:0});list();changed();};
  panel.append(el("h2",{textContent:"Build a split"}),numeric("Budget (lovelace)",model.budget,1,Number.MAX_SAFE_INTEGER,n=>model.budget=n),
    numeric("Last slot (window starts at 0)",model.end,1,1_000_000,n=>{model.end=n;for(const event of model.events)event.slot=Math.min(n,event.slot);list();}),
    addHolder,addEvent,eventList);
  list();
  return panel;
}
