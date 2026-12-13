import {expect,it} from "vitest";
import {example,stepsFor,presets,throughputEstimate,type Preset} from "./scenario-presets.js";
it.each(Object.keys(presets) as Preset[])("runs %s without a provider", id=>{
  const steps=stepsFor(id,example(id));
  expect(steps.length).toBeGreaterThan(1);
  if(id==="throughput"){
    expect(steps.length).toBe(501);
    expect(steps.at(-1)?.balance).toBe(0n);
    expect(steps[0]?.sentence).toContain("500 holders");
    expect(steps[0]?.sentence).toContain("16,000 holders");
  }
  if(id==="double" || id==="veto")expect(steps.at(-1)?.passed).toBe(false);
  if(id==="double")expect(steps.at(-1)?.reason).toContain("unclaimed leaf");
  if(id==="quorum")expect(steps.map(s=>s.passed)).toEqual([true,false,true]);
  if(id==="dispute"){
    expect(steps.map(s=>s.passed)).toEqual([true,true,false,true,true]);
    expect(steps[2]?.label).toContain("Claim blocked");
  }
});

it("estimates throughput speedup for 500 and 16,000 holders with N=1 vs N=16", () => {
  expect(throughputEstimate(500, 1).blocks).toBe(500);
  expect(throughputEstimate(500, 16).blocks).toBe(32);
  expect(throughputEstimate(16_000, 1).blocks).toBe(16_000);
  expect(throughputEstimate(16_000, 16).blocks).toBe(1_000);
});
