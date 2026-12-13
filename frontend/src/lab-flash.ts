import { scrollBehavior } from "./motion.js";

/** Highlights an element for one second so a click shows its effect in place. */
export const FLASH_MS = 1000;

export function flash(node: Element | null | undefined): void {
  if (!node) return;
  node.classList.remove("flash");
  // Restart the highlight when the same element changes twice in a row.
  void (node as HTMLElement).offsetWidth;
  node.classList.add("flash");
  const timers = (node as HTMLElement & { _flashTimer?: ReturnType<typeof setTimeout> });
  clearTimeout(timers._flashTimer);
  timers._flashTimer = setTimeout(() => node.classList.remove("flash"), FLASH_MS);
}

/** Scrolls a changed element into view only as far as needed. */
export function reveal(node: Element | null | undefined): void {
  (node as HTMLElement | null | undefined)?.scrollIntoView?.({ block: "nearest", behavior: scrollBehavior() });
}
