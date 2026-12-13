import { restoreScenario, scenarioHash } from "./scenario-url.js";
import { timeline } from "./scenario-timeline.js";
import { builder } from "./scenario-builder.js";
import { el } from "./dom.js";
import { example, presets, stepsFor, type Preset } from "./scenario-presets.js";
import { split } from "./scenario-engine.js";
import { formatAda } from "./format.js";

export function mountScenarios(app: HTMLElement) {
  const editor = el("div");
  const output = el("section",{className:"card"});
  const choices = el("div",{className:"scenario-choices"});
  const page = el("main",{className:"page"},[el("a",{href:"./",textContent:"Back to campaign"}),el("h1",{textContent:"Scenario lab"}),choices,editor,output]);
  const tour=el("aside",{className:"card"},[el("h2",{textContent:"Explore a campaign offline"}),
    el("p",{textContent:"1. Choose a preset. 2. Move through its checks. 3. Edit an attribution example to compare both roots."})]);
  const dismiss=el("button",{className:"btn small",textContent:"Got it"});
  dismiss.onclick=()=>{tour.remove();localStorage.setItem("scenario-tour","seen");};
  tour.append(dismiss);
  if(localStorage.getItem("scenario-tour")!=="seen")page.insertBefore(tour,choices);
  app.replaceChildren(page);
  const restored=restoreScenario(location.hash);
  let active:Preset=restored.id;
  let scenario=restored.model;
  let step=restored.step;
  const share=el("button",{className:"btn secondary small",textContent:"Copy scenario link"});
  share.onclick=()=>{void navigator.clipboard.writeText(location.href).then(()=>share.textContent="Link copied",()=>share.textContent="Copy the address bar link");};
  page.insertBefore(share,choices);
  let playback: ReturnType<typeof timeline> | undefined;
  function render() {
    playback?.stop();
    const steps=stepsFor(active,scenario);
    output.replaceChildren(el("h2",{textContent:presets[active]}));
    const comparison=el("div",{className:"scenario-comparison"});
    output.append(comparison);
    for (const version of [1,2] as const) {
      const {leaves,tree}=split(scenario,version);
      comparison.append(el("section",{className:"card"},[el("h3",{textContent:`Attribution v${version}`}),
        el("p",{className:"hash",textContent:tree?.root ?? "No eligible rewards. Add a mint or choose the late-minter preset."}),
        ...leaves.map(leaf=>el("div",{},[el("span",{textContent:`Holder ${Number(BigInt("0x"+leaf.pkh))}: ${formatAda(leaf.amount)} ADA`}),el("progress",{max:scenario.budget,value:Number(leaf.amount),ariaLabel:"Budget share"})]))]));
    }
    playback=timeline(steps,step,index=>{step=index;history.replaceState(null,"",scenarioHash(active,scenario,step));});
    output.prepend(playback.panel);
    output.append(el("p",{textContent:`${steps.length-1} steps · ${steps.filter(s=>!s.passed).length} rejected`}));
  }
  function setup() {
    editor.replaceChildren(...(active==="late" || active==="transfer" ? [builder(scenario,render)] : []));
    render();
  }
  for (const [key,goal] of Object.entries(presets)) {
    const button=el("button",{className:"btn secondary",textContent:key});
    button.onclick=()=>{active=key as Preset;scenario=example(active);step=0;setup();};
    choices.append(el("div",{},[button,el("p",{textContent:goal})]));
  }
  setup();
}
