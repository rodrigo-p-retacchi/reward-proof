import {expect,it} from "vitest";
import {timeline} from "./scenario-timeline.js";
it("moves between exact balances and leaves rejected state intact",()=>{
 const base={passed:true,reason:"checked",balance:10n,bitmap:"00",label:"Fund"};
 const {panel,stop}=timeline([base,{...base,passed:false,label:"Reject"}]);
 const [back,next]=panel.querySelectorAll("button");next!.click();
 expect(panel.textContent).toContain("✗ checked");expect(panel.textContent).toContain("10 → 10");
 back!.click();expect(panel.textContent).toContain("1 / 2");stop();
});
