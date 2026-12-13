import { bitmapIsSet } from "reward-proof-off-chain";
import { el } from "./dom.js";
import { ada, lovelaceTip } from "./lab-format.js";
import { flash, reveal } from "./lab-flash.js";
import { PLAIN_RULES, RULE_SOURCE, type Step, type StepChange } from "./scenario-presets.js";

const MAX_DOTS = 20;

export type TimelineOptions = {
  /** One name per leaf, in leaf order, to draw the claim bitmap as dots. */
  leafNames?: string[];
};

function mark(step: Step): string {
  if (step.checked === false) return "•";
  return step.passed ? "✓" : "✗";
}

function changesFor(step: Step, before: Step, first: boolean): StepChange[] {
  if (step.changes) return step.changes;
  if (first || before.balance === step.balance) return [];
  return [{ label: "Campaign balance", before: ada(before.balance), after: ada(step.balance) }];
}

function claimed(bitmap: string, index: number): boolean {
  try {
    return bitmapIsSet(bitmap, index);
  } catch {
    return false;
  }
}

/**
 * The story of a scenario: a fixed step card (what happened, what changed,
 * the claim bitmap and the contract rule) above a vertical list of every step.
 * Moving between steps only updates these nodes in place.
 */
export function timeline(steps: Step[], initial = 0, moved = (_index: number) => {}, options: TimelineOptions = {}) {
  let index = Math.max(0, Math.min(initial, steps.length - 1));
  let timer: ReturnType<typeof setInterval> | undefined;
  const previous = el("button", { className: "btn secondary small", textContent: "Back" });
  const next = el("button", { className: "btn secondary small", textContent: "Next" });
  const play = el("button", { className: "btn small", textContent: "Play" });
  const counter = el("h3", { className: "step-counter" });
  const sentence = el("p", { className: "step-sentence" });
  const changeList = el("dl", { className: "step-changes" });
  const dots = el("div", { className: "claim-dots", role: "img" });
  const dotsLabel = el("span", { className: "label" });
  const dotsRow = el("div", { className: "claim-dots-row" }, [dotsLabel, dots]);
  const rule = el("p", { className: "step-rule" });
  const exact = el("a", { className: "step-exact", target: "_blank", rel: "noopener noreferrer", textContent: "See this check in the contract" });
  const card = el("div", { className: "step-card", ariaLive: "polite" }, [counter, sentence, changeList, dotsRow, rule, exact]);
  const list = el("ol", { className: "step-list" });
  const items = steps.map((step, i) => {
    const button = el("button", { className: "step-row", type: "button" }, [
      el("span", { className: `step-mark ${step.checked === false ? "info" : step.passed ? "ok" : "bad"}`, textContent: mark(step), ariaHidden: "true" }),
      el("span", { className: "step-number", textContent: String(i + 1) }),
      el("span", { className: "step-text", textContent: step.sentence ?? step.label }),
    ]);
    button.setAttribute("aria-label", `Step ${i + 1}: ${step.sentence ?? step.label} ${step.checked === false ? "" : step.passed ? "accepted" : "rejected"}`.trim());
    button.onclick = () => {
      stop();
      go(i, true);
    };
    const item = el("li", {}, [button]);
    list.append(item);
    return item;
  });
  const controls = el("div", { className: "step-controls" }, [previous, next, play]);
  const panel = el("section", { className: "lab-steps" }, [
    el("div", { className: "lab-steps-head" }, [el("h2", { textContent: "Step through" }), controls]),
    card,
    list,
  ]);
  dotsRow.hidden = !options.leafNames || options.leafNames.length === 0;

  function stop() {
    clearInterval(timer);
    timer = undefined;
    play.textContent = "Play";
  }

  function show(interactive: boolean) {
    const step = steps[index]!;
    const before = steps[Math.max(0, index - 1)]!;
    previous.disabled = index === 0;
    next.disabled = index === steps.length - 1;
    play.disabled = next.disabled;
    if (next.disabled) stop();

    counter.textContent = `Step ${index + 1} / ${steps.length}`;
    sentence.textContent = step.sentence ?? step.label;

    const changes = changesFor(step, before, index === 0);
    changeList.replaceChildren(
      ...(changes.length === 0
        ? [el("div", { className: "step-change none", textContent: "No balance or LP change in this step." })]
        : changes.map((change) =>
            el("div", { className: "step-change" }, [
              el("dt", { className: "label", textContent: change.label }),
              el("dd", {}, [
                el("span", { className: "before", textContent: change.before }),
                " → ",
                el("span", { className: "after", textContent: change.after }),
              ]),
            ]),
          )),
    );
    if (changes.some((change) => change.label === "Campaign balance")) changeList.title = lovelaceTip(step.balance);
    else changeList.removeAttribute("title");

    const names = options.leafNames ?? [];
    // One dot per holder reads well for a handful of people; past that, the count says more.
    const showDots = names.length <= MAX_DOTS;
    dots.hidden = !showDots;
    dots.replaceChildren(
      ...(showDots ? names : []).map((name, leaf) => {
        const now = claimed(step.bitmap, leaf);
        const was = index > 0 && claimed(before.bitmap, leaf);
        const dot = el("span", { className: `claim-dot${now ? " filled" : ""}${now && !was && index > 0 ? " new" : ""}`, title: `${name}: ${now ? "claimed" : "not claimed"}` });
        return dot;
      }),
    );
    const claimedCount = names.filter((_, leaf) => claimed(step.bitmap, leaf)).length;
    dots.setAttribute("aria-label", `${claimedCount} of ${names.length} holders have claimed`);
    dotsLabel.textContent = `Claimed: ${claimedCount.toLocaleString("en-US")} of ${names.length.toLocaleString("en-US")} holders`;
    dotsLabel.title = showDots ? "One dot per holder. A filled dot has claimed." : "";

    rule.className = `step-rule ${step.checked === false ? "info" : step.passed ? "ok" : "bad"}`;
    const remedy = !step.passed && step.reason.includes(" · ") ? step.reason.slice(step.reason.indexOf(" · ") + 3) : "";
    const plain = step.rule ? PLAIN_RULES[step.rule] : undefined;
    rule.replaceChildren(
      `${mark(step)} ${plain ?? step.rule ?? step.reason}`,
      ...(remedy ? [el("span", { className: "step-remedy", textContent: remedy })] : []),
    );

    const source = step.rule ? RULE_SOURCE[step.rule] : undefined;
    exact.hidden = !source;
    if (source) exact.href = source;

    items.forEach((item, i) => {
      item.className = i === index ? "current" : i < index ? "done" : "";
      if (i === index) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    });
    if (interactive) {
      flash(card);
      for (const row of changeList.querySelectorAll(".step-change:not(.none)")) flash(row);
      reveal(items[index]);
    }
    moved(index);
  }

  function go(target: number, interactive: boolean) {
    index = Math.max(0, Math.min(target, steps.length - 1));
    show(interactive);
  }

  previous.onclick = () => {
    stop();
    go(index - 1, true);
  };
  next.onclick = () => go(index + 1, true);
  play.onclick = () => {
    if (timer) {
      stop();
      return;
    }
    play.textContent = "Pause";
    timer = setInterval(() => go(index + 1, true), 900);
  };
  show(false);
  return { panel, stop, count: steps.length };
}
