import "./lab.css";
import type { CampaignClient } from "./client.js";
import { createDeployReviewDialog } from "./deploy-review.js";
import { loadDeployment } from "./deployment.js";
import { restoreScenario, scenarioHash } from "./scenario-url.js";
import { timeline } from "./scenario-timeline.js";
import { builder } from "./scenario-builder.js";
import { el } from "./dom.js";
import { example, presets, stepsFor, titles, type Preset } from "./scenario-presets.js";
import { split, type Scenario } from "./scenario-engine.js";
import { campaignHref, OVERVIEW_HREF } from "./nav.js";
import { ada, holderName, holderOfKey } from "./lab-format.js";
import { flash, reveal } from "./lab-flash.js";
import { resultPanel } from "./lab-result.js";

type LabCampaign = {
  id: string;
  label: string;
  preset: Preset;
  model: Scenario;
  step: number;
};

const PRESET_ORDER = Object.keys(presets) as Preset[];
export const LAB_BANNER = "Simulation. Nothing here touches the chain.";
export const LAB_INTRO = "Try the protocol with made-up numbers. Nothing here touches the chain.";
export const INTRO_KEY = "lab-intro";

/** The three examples the intro offers, each answering one question a newcomer has. */
export const INTRO_EXAMPLES: { preset: Preset; title: string; question: string }[] = [
  { preset: "late", title: "Early vs late holder", question: "Who earns more: the holder who came early or the one who came late?" },
  { preset: "dispute", title: "A holder disputes the split", question: "What happens to claims and to the bond when someone says the split is wrong?" },
  { preset: "throughput", title: "16,000 holders claiming at once", question: "How long do 16,000 claims take with one output, and with 16 shards?" },
];

export type ScenariosOptions = {
  client?: CampaignClient;
};

export function mountScenarios(app: HTMLElement, options: ScenariosOptions = {}) {
  document.body.classList.add("lab-mode");

  // Top: banner, title and the simulated campaign controls.
  const campaignSelect = el("select", { className: "campaign-select lab-select", ariaLabel: "Simulated campaign" });
  const newCampaignButton = el("button", { type: "button", className: "btn secondary small", textContent: "New campaign" });
  const share = el("button", { type: "button", className: "btn secondary small", textContent: "Copy scenario link" });
  const deployButton = el("button", { type: "button", className: "btn small", textContent: "Deploy to preprod" });
  const campaignBar = el("div", { className: "campaign-bar lab-bar" }, [
    el("span", { className: "label", textContent: "Simulated campaign" }),
    campaignSelect,
    newCampaignButton,
    share,
    ...(options.client?.createCampaign ? [deployButton] : []),
  ]);

  // Left: presets. Center: the story. Right: the result.
  const choices = el("div", { className: "scenario-choices", role: "group", ariaLabel: "Scenario presets" });
  const left = el("nav", { className: "lab-presets", ariaLabel: "Presets" }, [el("h2", { textContent: "All examples" }), choices]);

  // Intro: what this is, three steps, three examples. Dismissed once, it stays hidden.
  const introClose = el("button", { type: "button", className: "btn secondary small intro-close", textContent: "Hide intro" });
  const exampleCards = INTRO_EXAMPLES.map((item) => {
    const card = el("button", { type: "button", className: "intro-example" }, [
      el("span", { className: "intro-example-title", textContent: item.title }),
      el("span", { className: "intro-example-question", textContent: item.question }),
    ]);
    card.dataset.preset = item.preset;
    return card;
  });
  const intro = el("section", { className: "lab-intro", id: "lab-intro", ariaLabelledby: "lab-intro-title" } as Partial<HTMLElement>, [
    el("div", { className: "intro-head" }, [el("h2", { id: "lab-intro-title", textContent: LAB_INTRO }), introClose]),
    el("ol", { className: "intro-steps" }, [
      el("li", { textContent: "Pick an example" }),
      el("li", { textContent: "Change the numbers" }),
      el("li", { textContent: "See who gets paid and why" }),
    ]),
    el("div", { className: "intro-examples" }, exampleCards),
  ]);
  const whatIsThis = el("button", { type: "button", className: "link-button", textContent: "What is this?" });
  whatIsThis.setAttribute("aria-controls", "lab-intro");
  const showIntro = (shown: boolean) => {
    intro.hidden = !shown;
    whatIsThis.hidden = shown;
    whatIsThis.setAttribute("aria-expanded", String(shown));
  };
  showIntro(localStorage.getItem(INTRO_KEY) !== "hidden");
  introClose.onclick = () => {
    localStorage.setItem(INTRO_KEY, "hidden");
    showIntro(false);
    whatIsThis.focus();
  };
  whatIsThis.onclick = () => {
    localStorage.removeItem(INTRO_KEY);
    showIntro(true);
    reveal(intro);
    introClose.focus();
  };

  const storyCampaign = el("p", { className: "story-campaign" });
  const storyTitle = el("h2", { className: "story-title" });
  const storyGoal = el("p", { className: "story-goal" });
  const storyCount = el("p", { className: "story-count label" });
  const editor = el("div", { className: "lab-editor" });
  const preview = el("p", { className: "builder-preview" });
  const stepsHost = el("div", { className: "lab-steps-host" });
  const center = el("section", { className: "lab-story" }, [
    el("header", { className: "story-head" }, [storyCampaign, storyTitle, storyGoal, storyCount]),
    editor,
    preview,
    stepsHost,
  ]);
  const result = resultPanel();

  const page = el("main", { className: "page lab" }, [
    el("div", { className: "lab-banner", role: "note" }, [el("span", { className: "lab-badge", textContent: "Simulation" }), LAB_BANNER]),
    el("div", { className: "lab-top" }, [
      el("a", { href: campaignHref(location.search), textContent: "Back to campaign" }),
      el("h1", { textContent: "Scenario lab: see who gets paid, and why" }),
      whatIsThis,
    ]),
    intro,
    campaignBar,
    el("div", { className: "lab-grid" }, [left, center, result.panel]),
  ]);
  app.replaceChildren(page);

  const restored = restoreScenario(location.hash);
  let nextNumber = 1;
  const campaigns: LabCampaign[] = [
    { id: `lab-${nextNumber++}`, label: "Simulated campaign 1", preset: restored.id, model: restored.model, step: restored.step },
  ];
  let currentIndex = 0;
  const activeCampaign = () => campaigns[currentIndex]!;

  function syncUrl(): void {
    const current = activeCampaign();
    const params = new URLSearchParams(location.search);
    params.set("mode", "scenarios");
    // `campaign` belongs to the on-chain campaign page; the lab uses its own key.
    params.set("lab", current.id);
    history.replaceState(null, "", `${location.pathname}?${params.toString()}${scenarioHash(current.preset, current.model, current.step)}`);
  }

  function renderCampaignSelector(): void {
    const current = activeCampaign();
    campaignSelect.replaceChildren(
      ...campaigns.map((entry) =>
        el("option", { value: entry.id, textContent: `${entry.label} · ${titles[entry.preset]}`, selected: entry.id === current.id }),
      ),
    );
    campaignSelect.value = current.id;
  }

  share.onclick = () => {
    void navigator.clipboard.writeText(location.href).then(
      () => (share.textContent = "Link copied"),
      () => (share.textContent = "Copy the address bar link"),
    );
  };

  const presetButtons = new Map<Preset, HTMLButtonElement>();
  for (const key of PRESET_ORDER) {
    const button = el("button", { type: "button", className: "preset" }, [
      el("span", { className: "preset-title", textContent: titles[key] }),
      el("span", { className: "preset-goal", textContent: presets[key] }),
    ]);
    button.dataset.preset = key;
    button.onclick = () => {
      const current = activeCampaign();
      if (current.preset === key) return;
      current.preset = key;
      current.model = example(key);
      current.step = 0;
      setup(true);
    };
    presetButtons.set(key, button);
    choices.append(button);
  }

  for (const card of exampleCards) {
    card.onclick = () => {
      presetButtons.get(card.dataset.preset as Preset)?.click();
      reveal(result.panel);
      flash(result.panel.querySelector(".result-answer"));
    };
  }

  const makeReal = el("button", { type: "button", className: "btn small", textContent: "Make it real: Deploy to preprod" });
  makeReal.onclick = () => deployButton.click();
  result.exits.replaceChildren(
    ...(options.client?.createCampaign ? [makeReal] : []),
    el("a", { className: "btn secondary small", href: OVERVIEW_HREF, textContent: "Back to overview" }),
  );

  let playback: ReturnType<typeof timeline> | undefined;

  function previewText(model: Scenario): string {
    const { leaves } = split(model, 2);
    if (leaves.length === 0) return "v2 split: no eligible rewards yet.";
    const parts = leaves.slice(0, 4).map((leaf) => `${holderName(holderOfKey(leaf.pkh))} ${ada(leaf.amount)}`);
    return `v2 split now: ${parts.join(" · ")}${leaves.length > 4 ? ` · +${leaves.length - 4} more` : ""}`;
  }

  /** Rebuild the step list below the builder and refresh the result. */
  function renderSteps() {
    playback?.stop();
    const current = activeCampaign();
    const steps = stepsFor(current.preset, current.model);
    current.step = Math.min(current.step, steps.length - 1);
    const { leaves } = split(current.model, 2);
    const leafNames = leaves.map((leaf) => holderName(holderOfKey(leaf.pkh)));
    playback = timeline(
      steps,
      current.step,
      (index) => {
        current.step = index;
        result.update(current.model, steps[index], index + 1);
        syncUrl();
      },
      { leafNames },
    );
    stepsHost.replaceChildren(playback.panel);
    const rejected = steps.filter((s) => !s.passed).length;
    storyCount.textContent = `${steps.length} steps, ${rejected === 0 ? "none" : rejected} rejected by the contract`;
    syncUrl();
  }

  function setup(fromClick = false) {
    const current = activeCampaign();
    renderCampaignSelector();
    for (const [key, button] of presetButtons) {
      const on = key === current.preset;
      button.classList.toggle("selected", on);
      button.setAttribute("aria-pressed", String(on));
    }
    storyCampaign.textContent = current.label;
    storyTitle.textContent = titles[current.preset];
    storyGoal.textContent = presets[current.preset];
    const editable = current.preset === "late" || current.preset === "transfer";
    editor.replaceChildren(
      ...(editable
        ? [
            builder(current.model, () => {
              renderSteps();
              preview.textContent = previewText(current.model);
              flash(preview);
            }),
          ]
        : []),
    );
    preview.hidden = !editable;
    preview.textContent = editable ? previewText(current.model) : "";
    renderSteps();
    if (fromClick) {
      flash(center.querySelector(".story-head"));
      reveal(center);
    }
  }

  campaignSelect.addEventListener("change", () => {
    const idx = campaigns.findIndex((entry) => entry.id === campaignSelect.value);
    if (idx < 0) return;
    currentIndex = idx;
    setup(true);
  });

  newCampaignButton.addEventListener("click", () => {
    const preset = PRESET_ORDER[campaigns.length % PRESET_ORDER.length]!;
    const num = nextNumber++;
    campaigns.push({ id: `lab-${num}`, label: `Simulated campaign ${num}`, preset, model: example(preset), step: 0 });
    currentIndex = campaigns.length - 1;
    setup(true);
  });

  let deployDialog: HTMLDialogElement | null = null;
  deployButton.addEventListener("click", async () => {
    const client = options.client;
    if (!client?.createCampaign) return;
    deployButton.disabled = true;
    try {
      const deployment = client.loadSeedDeployment ? await client.loadSeedDeployment() : await loadDeployment();
      const current = activeCampaign();
      deployDialog?.remove();
      deployDialog = createDeployReviewDialog({
        client,
        deployment,
        scenario: current.model,
        label: `v2 · ${titles[current.preset]}`,
      });
      app.append(deployDialog);
      deployDialog.showModal();
    } catch {
      // Deployment load failure leaves the lab untouched.
    } finally {
      deployButton.disabled = false;
    }
  });

  setup();
}
