import { el } from "./dom.js";

export type ActionStage =
  | "ready"
  | "reading"
  | "signing"
  | "submitting"
  | "waiting"
  | "confirming"
  | "done"
  | "failed";

export const ACTION_LABELS: Record<ActionStage, string> = {
  ready: "",
  reading: "Reading chain",
  signing: "Waiting for wallet signature",
  submitting: "Submitting",
  waiting: "Waiting for block",
  confirming: "Confirmations",
  done: "✓ Done",
  failed: "Retry",
};

export type ActionButton = {
  readonly button: HTMLButtonElement;
  readonly stage: () => ActionStage;
  readonly isBusy: () => boolean;
  set: (next: ActionStage, detail?: string, confirmations?: number, blockTime?: number) => void;
  tick: (now: number) => void;
  reset: () => void;
};

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
    : false;
}

export function actionButton(button: HTMLButtonElement): ActionButton {
  const baseLabel = button.textContent?.trim() ?? "";
  const status = el("span", { className: "action-label", ariaLive: "polite", ariaAtomic: "true" });
  const meter = el("span", { className: "action-meter", ariaHidden: "true" });
  button.classList.add("action-btn");
  let current: ActionStage = "ready";
  let lastBlock: number | undefined;
  // A disabled button loses keyboard focus. Remember that the person started
  // this action here, and give focus back when the action ends.
  let returnFocus = false;
  button.addEventListener("click", () => (returnFocus = true));

  function restoreFocus(): void {
    setTimeout(() => {
      const active = document.activeElement;
      if (returnFocus && !button.disabled && button.isConnected && (active === null || active === document.body)) {
        button.focus();
      }
      returnFocus = false;
    }, 0);
  }

  function isBusyStage(s: ActionStage): boolean {
    return s !== "ready" && s !== "done" && s !== "failed";
  }

  function tick(now: number): void {
    if (current === "waiting" && lastBlock !== undefined && !prefersReducedMotion()) {
      const progress = Math.max(0, Math.min(1, (now - lastBlock) / 20_000));
      meter.style.setProperty("--progress", String(progress));
    }
  }

  function set(next: ActionStage, detail = "", confirmations = 0, blockTime?: number): void {
    current = next;
    if (blockTime !== undefined) lastBlock = blockTime;
    else if (next !== "waiting" && next !== "confirming") lastBlock = undefined;

    button.dataset.stage = current;
    const busy = isBusyStage(current);
    button.disabled = busy;
    button.setAttribute("aria-busy", String(busy));

    const suffix = current === "confirming" ? ` ${confirmations}/3` : "";
    const detailText = detail ? ` · ${detail}` : "";
    status.textContent = current === "ready" ? baseLabel : `${baseLabel} · ${ACTION_LABELS[current]}${suffix}${detailText}`;

    const progress =
      current === "done"
        ? 1
        : current === "confirming"
          ? Math.max(0, Math.min(confirmations, 3)) / 3
          : 0;
    meter.style.setProperty("--progress", String(progress));

    if (!button.contains(meter) || !button.contains(status)) {
      button.replaceChildren(meter, status);
    }
    if (current === "waiting" && lastBlock !== undefined) tick(Date.now());
    if (!busy && returnFocus) restoreFocus();
  }

  function reset(): void {
    set("ready");
  }

  set("ready");
  return {
    button,
    stage: () => current,
    isBusy: () => isBusyStage(current),
    set,
    tick,
    reset,
  };
}
