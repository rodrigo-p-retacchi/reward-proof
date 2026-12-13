import {expect,it} from "vitest";
import {example,stepsFor,presets,type Preset} from "./scenario-presets.js";
it.each(Object.keys(presets) as Preset[])("runs %s without a provider", id=>{
  const steps=stepsFor(id,example(id));
  expect(steps.length).toBeGreaterThan(1);
  if(id==="throughput"){expect(steps.length).toBe(501);expect(steps.at(-1)?.balance).toBe(0n);}
  if(id==="double" || id==="veto")expect(steps.at(-1)?.passed).toBe(false);
  if(id==="double")expect(steps.at(-1)?.reason).toContain("unclaimed leaf");
  if(id==="quorum")expect(steps.map(s=>s.passed)).toEqual([true,false,true]);
});
