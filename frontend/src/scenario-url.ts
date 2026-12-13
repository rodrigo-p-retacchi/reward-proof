import {example,presets,type Preset} from "./scenario-presets.js";
import type {Scenario} from "./scenario-engine.js";

const integer=(value:unknown,min:number,max:number):value is number=>Number.isSafeInteger(value) && Number(value)>=min && Number(value)<=max;
export function scenarioHash(id:Preset,model:Scenario,step:number) {
  const args = new URLSearchParams({preset:id,step:String(step)});
  if ((id==="late" || id==="transfer") && JSON.stringify(model)!==JSON.stringify(example(id))) args.set("model",JSON.stringify(model));
  return "#"+args.toString();
}
export function restoreScenario(hash:string) {
  const args=new URLSearchParams(hash.slice(1));
  const given=args.get("preset") ?? "";
  const id=Object.hasOwn(presets,given) ? given as Preset : "late";
  const step=Number(args.get("step"));
  const result={id,step:integer(step,0,501)?step:0,model:example(id)};
  const raw=args.get("model");
  if (!raw || raw.length>100000 || (id!=="late" && id!=="transfer")) return result;
  try {
    const m=JSON.parse(raw);
    if (!m || !integer(m.budget,1,Number.MAX_SAFE_INTEGER) || !integer(m.end,1,1000000) || !integer(m.holders,1,500) || !Array.isArray(m.events) || m.events.length>500) return result;
    for(const e of m.events) if(!e || !["mint","burn","transfer"].includes(e.kind) || !integer(e.slot,0,m.end) ||
      !integer(e.quantity,1,1000000) || !integer(e.holder,0,m.holders-1) || !integer(e.receiver,0,m.holders-1)) return result;
    result.model=m;
  } catch { return result; }
  return result;
}
