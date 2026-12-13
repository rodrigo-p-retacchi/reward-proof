import { restoreScenario, scenarioHash } from "./scenario-url.js";
import { timeline } from "./scenario-timeline.js";
import { builder } from "./scenario-builder.js";
import { el } from "./dom.js";
import { example, presets, stepsFor, type Preset } from "./scenario-presets.js";
import { split, type Scenario } from "./scenario-engine.js";
import { formatAda } from "./format.js";
import { campaignHref } from "./nav.js";

type LabCampaign = {
  id: string;
  label: string;
  preset: Preset;
  model: Scenario;
  step: number;
};

const PRESET_ORDER = Object.keys(presets) as Preset[];

export function mountScenarios(app: HTMLElement) {
  const editor = el("div");
  const output = el("section", { className: "card" });
  const choices = el("div", { className: "scenario-choices" });
  const campaignSelect = el("select", { className: "campaign-select", ariaLabel: "Select scenario campaign" });
  const newCampaignButton = el("button", { className: "btn small", textContent: "New campaign" });
  const share = el("button", { className: "btn secondary small", textContent: "Copy scenario link" });
  const campaignBar = el("div", { className: "campaign-bar" }, [
    el("span", { className: "label", textContent: "Campaign" }),
    campaignSelect,
    newCampaignButton,
    share,
  ]);
  const page = el("main", { className: "page" }, [
    el("a", { href: campaignHref(location.search), textContent: "Back to campaign" }),
    el("h1", { textContent: "Scenario lab" }),
    campaignBar,
    choices,
    editor,
    output,
  ]);
  const tour = el("aside", { className: "card" }, [
    el("h2", { textContent: "Explore a campaign offline" }),
    el("p", {
      textContent: "1. Choose a preset or create another campaign. 2. Move through its checks. 3. Edit an attribution example to compare both roots.",
    }),
  ]);
  const dismiss = el("button", { className: "btn small", textContent: "Got it" });
  dismiss.onclick = () => {
    tour.remove();
    localStorage.setItem("scenario-tour", "seen");
  };
  tour.append(dismiss);
  if (localStorage.getItem("scenario-tour") !== "seen") page.insertBefore(tour, campaignBar);
  app.replaceChildren(page);

  const restored = restoreScenario(location.hash);
  let nextNumber = 1;
  const campaigns: LabCampaign[] = [
    {
      id: `lab-${nextNumber++}`,
      label: `Campaign 1`,
      preset: restored.id,
      model: restored.model,
      step: restored.step,
    },
  ];
  let currentIndex = 0;

  function activeCampaign(): LabCampaign {
    return campaigns[currentIndex]!;
  }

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
        el("option", {
          value: entry.id,
          textContent: `${entry.label} · ${entry.preset}`,
          selected: entry.id === current.id,
        }),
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

  let playback: ReturnType<typeof timeline> | undefined;
  function render() {
    playback?.stop();
    const current = activeCampaign();
    renderCampaignSelector();
    const steps = stepsFor(current.preset, current.model);
    output.replaceChildren(el("h2", { textContent: `${current.label}: ${presets[current.preset]}` }));
    const comparison = el("div", { className: "scenario-comparison" });
    output.append(comparison);
    for (const version of [1, 2] as const) {
      const { leaves, tree } = split(current.model, version);
      comparison.append(
        el("section", { className: "card" }, [
          el("h3", { textContent: `Attribution v${version}` }),
          el("p", {
            className: "hash",
            textContent: tree?.root ?? "No eligible rewards. Add a mint or choose the late-minter preset.",
          }),
          ...leaves.map((leaf) =>
            el("div", {}, [
              el("span", { textContent: `Holder ${Number(BigInt("0x" + leaf.pkh))}: ${formatAda(leaf.amount)} ADA` }),
              el("progress", { max: current.model.budget, value: Number(leaf.amount), ariaLabel: "Budget share" }),
            ]),
          ),
        ]),
      );
    }
    playback = timeline(steps, current.step, (index) => {
      current.step = index;
      syncUrl();
    });
    output.prepend(playback.panel);
    output.append(el("p", { textContent: `${steps.length} steps · ${steps.filter((s) => !s.passed).length} rejected` }));
    syncUrl();
  }

  function setup() {
    const current = activeCampaign();
    editor.replaceChildren(...(current.preset === "late" || current.preset === "transfer" ? [builder(current.model, render)] : []));
    render();
  }

  campaignSelect.addEventListener("change", () => {
    const idx = campaigns.findIndex((entry) => entry.id === campaignSelect.value);
    if (idx < 0) return;
    currentIndex = idx;
    setup();
  });

  newCampaignButton.addEventListener("click", () => {
    const preset = PRESET_ORDER[campaigns.length % PRESET_ORDER.length]!;
    const num = nextNumber++;
    campaigns.push({
      id: `lab-${num}`,
      label: `Campaign ${num}`,
      preset,
      model: example(preset),
      step: 0,
    });
    currentIndex = campaigns.length - 1;
    setup();
  });

  for (const [key, goal] of Object.entries(presets)) {
    const button = el("button", { className: "btn secondary", textContent: key });
    button.onclick = () => {
      const current = activeCampaign();
      current.preset = key as Preset;
      current.model = example(current.preset);
      current.step = 0;
      setup();
    };
    choices.append(el("div", {}, [button, el("p", { textContent: goal })]));
  }
  setup();
}
