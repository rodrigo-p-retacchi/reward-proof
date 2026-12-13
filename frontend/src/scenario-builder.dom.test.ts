import {expect,it} from "vitest";
import {builder} from "./scenario-builder.js";
import {example} from "./scenario-presets.js";
it("updates the modeled event slot on drag",()=>{
  const model=example("late");let changes=0;
  const panel=builder(model,()=>changes++);
  const slider=panel.querySelector<HTMLInputElement>("[type=range]")!;
  slider.value="25";slider.dispatchEvent(new Event("input"));
  expect(model.events[0]!.slot).toBe(25);expect(changes).toBe(1);
});
