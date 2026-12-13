import { bitmapIsSet } from "reward-proof-off-chain";
import { el } from "./dom.js";
import { hashChip } from "./hash-chip.js";
import { ada, dayOf, holderName, holderOfKey, lovelaceTip, percent, windowDays } from "./lab-format.js";
import { flash } from "./lab-flash.js";
import { split, type PositionEvent, type Scenario } from "./scenario-engine.js";
import type { Step } from "./scenario-presets.js";

const SHOWN_HOLDERS = 12;

type Entry = ReturnType<typeof split>["breakdown"][number];

function firstEvent(events: PositionEvent[], holder: number): string {
  const own = events.filter((e) => e.holder === holder || (e.kind === "transfer" && e.receiver === holder)).sort((a, b) => a.slot - b.slot);
  const first = own[0];
  if (!first) return "No LP events";
  const verb =
    first.kind === "mint" ? "Minted" : first.kind === "burn" ? "Burned" : first.holder === holder ? `Sent ${holderName(first.receiver)}` : `Got from ${holderName(first.holder)}`;
  const more = own.length > 1 ? ` (+${own.length - 1} more)` : "";
  return `${verb} ${first.quantity} LP on day ${dayOf(first.slot)}${more}`;
}

/** "Minted 100 LP on day 100, held 1 of 100 days → 1% of LP-time → 0.20 ADA" */
export function v2Line(entry: Entry | undefined, totalWeight: bigint, scenario: Scenario, holder: number): string {
  if (!entry || !entry.eligible || (entry.weight ?? 0n) === 0n) return `${firstEvent(scenario.events, holder)} → no LP held in the window → ${ada(0)}`;
  const days = windowDays(scenario.end);
  return `${firstEvent(scenario.events, holder)}, held ${entry.slotsHeld ?? 0n} of ${days} days → ${percent(entry.weight ?? 0n, totalWeight)} of LP-time → ${ada(entry.amount)}`;
}

/** "Net 100 LP of 200 → 50% of net LP → 10.00 ADA" */
export function v1Line(entry: Entry | undefined, totalNet: bigint): string {
  if (!entry || !entry.eligible || entry.net === 0n) return `No net LP at the end → ${ada(0)}`;
  return `Net ${entry.net} LP of ${totalNet} → ${percent(entry.net, totalNet)} of net LP → ${ada(entry.amount)}`;
}

/**
 * One plain sentence that answers "who gets paid and why", built from the same
 * numbers as the table: "Alice gets 19.80 ADA because they held 99% of all LP-time."
 */
export function plainAnswer(scenario: Scenario): string {
  const v1 = split(scenario, 1);
  const v2 = split(scenario, 2);
  const eligible = v2.breakdown.filter((entry) => entry.eligible && entry.amount > 0n);
  if (eligible.length === 0) return "Nobody gets paid yet: no LP was held during the window.";
  const totalWeight = eligible.reduce((sum, entry) => sum + (entry.weight ?? 0n), 0n);
  const top = [...eligible].sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0))[0]!;
  const holder = holderOfKey(top.pkh);
  const name = holderName(holder);
  const share = percent(top.weight ?? 0n, totalWeight);
  if (eligible.length === 1) return `${name} gets all ${ada(top.amount)}, because nobody else held LP during the window.`;
  const byNet = v1.breakdown.find((entry) => holderOfKey(entry.pkh) === holder);
  const tail = byNet && byNet.amount !== top.amount ? ` Counting only LP added, they would get ${ada(byNet.amount)}.` : "";
  return `${name} gets ${ada(top.amount)} because they held ${share} of all LP-time.${tail}`;
}

/**
 * The result of a simulated campaign: both splits side by side with one line
 * that explains each amount, the two roots, the campaign balance and who can
 * still claim at the current step. update() patches it in place and
 * highlights what changed.
 */
export function resultPanel() {
  const balance = el("div", { className: "result-balance" });
  const rows = el("div", { className: "result-rows" });
  const roots = el("div", { className: "scenario-comparison" });
  const rootNote = el("p", { className: "root-note" });
  const answer = el("p", { className: "result-answer", ariaLive: "polite" });
  const exits = el("div", { className: "result-exits" });
  const technical = el("details", { className: "lab-tech" }, [
    el("summary", {}, [
      el("span", { className: "tech-title", textContent: "Technical view" }),
      el("span", { className: "tech-line", textContent: "The fingerprint each split leaves on-chain." }),
    ]),
    el("p", { className: "hint", textContent: "Each split is committed as a Merkle root: a 32-byte hash of every holder's leaf. The dots above are the claim bitmap, one bit per leaf." }),
    roots,
    rootNote,
  ]);
  const panel = el("aside", { className: "lab-result", ariaLabel: "Simulation result" }, [
    el("h2", { textContent: "Who gets paid" }),
    answer,
    balance,
    el("div", { className: "result-head", ariaHidden: "true" }, [
      el("span", { textContent: "Holder" }),
      el("span", { textContent: "By LP added", title: "Attribution v1: net LP minted" }),
      el("span", { textContent: "By LP × time", title: "Attribution v2: LP held × time held" }),
    ]),
    rows,
    technical,
    exits,
  ]);
  let last = new Map<string, string>();

  function changedText(key: string, node: HTMLElement, text: string) {
    if (node.textContent !== text) node.textContent = text;
    if (last.has(key) && last.get(key) !== text) flash(node);
    next.set(key, text);
  }
  let next = new Map<string, string>();

  function update(scenario: Scenario, step: Step | undefined, stepNumber: number) {
    next = new Map();
    const v1 = split(scenario, 1);
    const v2 = split(scenario, 2);
    const byHolder = (entries: Entry[]) => new Map(entries.map((entry) => [holderOfKey(entry.pkh), entry]));
    const b1 = byHolder(v1.breakdown);
    const b2 = byHolder(v2.breakdown);
    const totalWeight = v2.breakdown.filter((e) => e.eligible).reduce((sum, e) => sum + (e.weight ?? 0n), 0n);
    const totalNet = v1.breakdown.filter((e) => e.eligible).reduce((sum, e) => sum + e.net, 0n);
    const leafOf = new Map(v2.leaves.map((leaf) => [holderOfKey(leaf.pkh), leaf.index]));

    changedText("answer", answer, plainAnswer(scenario));
    const amount = step?.balance ?? BigInt(scenario.budget);
    if (!balance.firstChild) {
      balance.append(el("span", { className: "label", textContent: "" }), el("strong"));
    }
    (balance.firstChild as HTMLElement).textContent = `Campaign balance at step ${stepNumber}`;
    const strong = balance.lastChild as HTMLElement;
    strong.title = lovelaceTip(amount);
    changedText("balance", strong, ada(amount));

    const shown = Math.min(scenario.holders, SHOWN_HOLDERS);
    rows.querySelector(".result-more")?.remove();
    while (rows.children.length > shown) rows.lastElementChild!.remove();
    for (let holder = 0; holder < shown; holder++) {
      let row = rows.children[holder] as HTMLElement | undefined;
      if (!row || row.dataset.holder !== String(holder)) {
        const fresh = el("div", { className: "result-row" }, [
          el("span", { className: "result-name" }, [el("span", { className: "claim-dot" }), el("span", { className: "who" }), el("span", { className: "claim-status" })]),
          el("span", { className: "result-v1" }),
          el("span", { className: "result-v2" }),
          el("span", { className: "result-why why-v2" }),
          el("span", { className: "result-why why-v1" }),
        ]);
        fresh.dataset.holder = String(holder);
        if (row) row.replaceWith(fresh);
        else rows.append(fresh);
        row = fresh;
      }
      const e1 = b1.get(holder);
      const e2 = b2.get(holder);
      const leaf = leafOf.get(holder);
      const claimed = step !== undefined && leaf !== undefined && safeIsSet(step.bitmap, leaf);
      const status = leaf === undefined ? "nothing to claim" : claimed ? "claimed" : "can claim";
      const dot = row.querySelector<HTMLElement>(".claim-dot")!;
      dot.className = `claim-dot${claimed ? " filled" : ""}`;
      dot.title = status;
      row.querySelector<HTMLElement>(".who")!.textContent = holderName(holder);
      changedText(`${holder}:status`, row.querySelector<HTMLElement>(".claim-status")!, status);
      const v1Cell = row.querySelector<HTMLElement>(".result-v1")!;
      const v2Cell = row.querySelector<HTMLElement>(".result-v2")!;
      v1Cell.title = lovelaceTip(e1?.amount ?? 0n);
      v2Cell.title = lovelaceTip(e2?.amount ?? 0n);
      changedText(`${holder}:v1`, v1Cell, ada(e1?.amount ?? 0n));
      changedText(`${holder}:v2`, v2Cell, ada(e2?.amount ?? 0n));
      changedText(`${holder}:why2`, row.querySelector<HTMLElement>(".why-v2")!, `v2: ${v2Line(e2, totalWeight, scenario, holder)}`);
      changedText(`${holder}:why1`, row.querySelector<HTMLElement>(".why-v1")!, `v1: ${v1Line(e1, totalNet)}`);
    }
    const extra = scenario.holders - shown;
    if (extra > 0) {
      const text = `${extra} more holders, ${v2.leaves.filter((leaf) => step && safeIsSet(step.bitmap, leaf.index)).length} of ${v2.leaves.length} claimed`;
      rows.append(el("p", { className: "result-more hint", textContent: text }));
    }

    const r1 = v1.tree?.root ?? null;
    const r2 = v2.tree?.root ?? null;
    const rootKey = `${r1}|${r2}`;
    if (last.get("roots") !== rootKey) {
      roots.replaceChildren(
        el("div", { className: "root-row" }, [el("span", { className: "label", textContent: "v1" }), r1 ? hashChip(r1, { what: "v1 root" }) : el("span", { className: "hash", textContent: "No eligible rewards" })]),
        el("div", { className: "root-row" }, [el("span", { className: "label", textContent: "v2" }), r2 ? hashChip(r2, { what: "v2 root" }) : el("span", { className: "hash", textContent: "No eligible rewards" })]),
      );
      if (last.has("roots")) flash(roots);
    }
    next.set("roots", rootKey);
    changedText(
      "rootNote",
      rootNote,
      r1 === null || r2 === null
        ? "No eligible rewards. Add a mint or choose the early vs late preset."
        : r1 === r2
          ? "Same root: holding time does not change this split."
          : "Roots differ because v2 weights time.",
    );
    last = next;
  }

  return { panel, update, exits };
}

function safeIsSet(bitmap: string, index: number): boolean {
  try {
    return bitmapIsSet(bitmap, index);
  } catch {
    return false;
  }
}
