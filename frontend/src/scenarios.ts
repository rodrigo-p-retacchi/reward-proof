import { el } from "./dom.js";
import { example, presets, stepsFor, type Preset } from "./scenario-presets.js";
import { split } from "./scenario-engine.js";
import { formatAda } from "./format.js";

export function mountScenarios(app: HTMLElement) {
  const output = el("section",{className:"card"});
  const choices = el("div",{className:"scenario-choices"});
  const page = el("main",{className:"page"},[el("a",{href:"./",textContent:"Back to campaign"}),el("h1",{textContent:"Scenario lab"}),choices,output]);
  app.replaceChildren(page);
  let active:Preset="late";
  let scenario=example(active);
  function render() {
    const steps=stepsFor(active,scenario);
    output.replaceChildren(el("h2",{textContent:presets[active]}));
    for (const version of [1,2] as const) {
      const {leaves,tree}=split(scenario,version);
      output.append(el("section",{className:"card"},[el("h3",{textContent:`Attribution v${version}`}),
        el("p",{className:"hash",textContent:tree?.root ?? "No eligible rewards"}),
        ...leaves.map(leaf=>el("p",{textContent:`Holder ${Number(BigInt("0x"+leaf.pkh))}: ${formatAda(leaf.amount)} ADA`}))]));
    }
    output.append(el("p",{textContent:`${steps.length-1} steps · ${steps.filter(s=>!s.passed).length} rejected`}));
  }
  for (const [key,goal] of Object.entries(presets)) {
    const button=el("button",{className:"btn secondary",textContent:key});
    button.onclick=()=>{active=key as Preset;scenario=example(active);render();};
    choices.append(el("div",{},[button,el("p",{textContent:goal})]));
  }
  render();
}
