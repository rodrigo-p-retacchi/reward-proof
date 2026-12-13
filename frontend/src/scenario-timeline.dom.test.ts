import {expect,it} from "vitest";
import {timeline} from "./scenario-timeline.js";
it("moves between steps and leaves rejected state intact",()=>{
 const base={passed:true,reason:"checked",balance:10n,bitmap:"00",label:"Fund"};
 const {panel,stop}=timeline([base,{...base,passed:false,label:"Reject"}]);
 const [back,next]=panel.querySelectorAll("button");next!.click();
 expect(panel.textContent).toContain("✗ checked");
 // Only values that changed are shown; the balance did not change here.
 expect(panel.textContent).toContain("No balance or LP change in this step.");
 back!.click();expect(panel.textContent).toContain("1 / 2");stop();
});
it("shows a balance change as before → after in ADA",()=>{
 const base={passed:true,reason:"checked",balance:20_000_000n,bitmap:"00",label:"Fund"};
 const {panel,stop}=timeline([base,{...base,label:"Claim",balance:10_000_000n,bitmap:"80"}],0,()=>{},{leafNames:["Alice","Bob"]});
 panel.querySelectorAll("button")[1]!.click();
 expect(panel.querySelector(".step-change")!.textContent).toBe("Campaign balance20.00 ADA → 10.00 ADA");
 const dots=[...panel.querySelectorAll(".claim-dot")];
 expect(dots.map(d=>d.classList.contains("filled"))).toEqual([true,false]);
 expect(dots[0]!.classList.contains("new")).toBe(true);
 stop();
});
