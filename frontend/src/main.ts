import { ChainCampaignClient } from "./client.chain.js";
import { mountDashboard, type Dashboard } from "./dashboard.js";
import { createSample } from "./demo.js";
import { el } from "./dom.js";

const app = document.querySelector<HTMLElement>("#app")!;
let current: Dashboard | null = null;

function clear(): void {
  current?.stop();
  current = null;
  app.replaceChildren();
}

function button(text: string, className: string, onClick: () => void): HTMLButtonElement {
  const node = el("button", { className, textContent: text });
  node.addEventListener("click", onClick);
  return node;
}

function showWelcome(): void {
  clear();
  app.append(
    el("main", { className: "page welcome" }, [
      el("section", { className: "hero" }, [
        el("div", { className: "brand" }, [el("div", { className: "brand-mark" }, [el("span"), el("span"), el("span")]), "reward-proof"]),
        el("h1", {}, ["Rewards anyone can ", el("em", { textContent: "verify" }), "."]),
        el("p", {
          className: "lead",
          textContent:
            "A sponsor funds a campaign. The reward split is published as a Merkle root that anyone can recompute. " +
            "Each holder claims their own share with a proof.",
        }),
        el("div", { className: "actions" }, [
          button("Try with sample data", "btn", showSample),
          button("Open the live campaign", "btn secondary", showLive),
        ]),
        el("p", { className: "hint", textContent: "The sample runs in your browser. It needs no wallet and does not touch the chain." }),
      ]),
    ]),
  );
}

function showLive(): void {
  clear();
  current = mountDashboard(app, { client: new ChainCampaignClient(), now: Date.now });
}

function showSample(): void {
  clear();
  let time = 0;
  const sample = createSample(Date.now(), () => time);
  time = sample.timeline.funded;

  const range = el("input", {
    type: "range",
    min: String(sample.timeline.funded),
    max: String(sample.timeline.end),
    step: "1000",
    value: String(time),
  });
  const clock = el("span", { className: "label mono" });
  const stops = sample.stops.map((stop) => button(stop.label, "btn secondary small", () => setTime(stop.at)));

  function setTime(value: number): void {
    time = value;
    range.value = String(value);
    clock.textContent = new Date(value).toLocaleTimeString();
    current?.refresh();
  }

  range.addEventListener("input", () => setTime(Number(range.value)));

  const panel = el("section", { className: "panel sample" }, [
    el("div", { className: "sample-head" }, [el("h2", { textContent: "Move through time" }), clock]),
    el("p", {
      className: "hint",
      textContent: "Sample data, with no wallet and no chain. Drag the slider or pick a step to see the status, the timers and the buttons change.",
    }),
    range,
    el("div", { className: "sample-steps" }, stops),
    el("div", { className: "actions" }, [
      button("Start over", "btn secondary small", showSample),
      button("Leave the sample", "btn secondary small", showWelcome),
    ]),
  ]);

  current = mountDashboard(app, { client: sample.client, now: () => time, sample: true, walletId: "sample", above: [panel] });
  clock.textContent = new Date(time).toLocaleTimeString();
}

showWelcome();
