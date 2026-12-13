import {it,expect} from "vitest";
import {example} from "./scenario-presets.js";
import {restoreScenario,scenarioHash} from "./scenario-url.js";
it("restores edited inputs and the current step",()=>{
 const model=example("transfer");model.events[0]!.slot=31;
 expect(restoreScenario(scenarioHash("transfer",model,2))).toEqual({id:"transfer",model,step:2});
});
it("recovers from invalid links and keeps large preset links short",()=>{
 expect(restoreScenario("#preset=constructor&model=%7B").model).toEqual(example("late"));
 expect(scenarioHash("throughput",example("throughput"),500).length).toBeLessThan(80);
});
