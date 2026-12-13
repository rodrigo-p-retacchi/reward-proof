import { el } from "./dom.js";
import { shortHash } from "./format.js";

/**
 * A hash shown in short form (1913bf…f03d) with a copy button and, when there
 * is a page for it, an explorer link. The full value stays in the tooltip.
 */
export function hashChip(hash: string, options: { href?: string; what?: string } = {}): HTMLElement {
  const what = options.what ?? "hash";
  const text = options.href
    ? el("a", { className: "hash", href: options.href, target: "_blank", rel: "noopener noreferrer", textContent: shortHash(hash) })
    : el("span", { className: "hash", textContent: shortHash(hash) });
  text.title = hash;
  if (options.href) text.setAttribute("aria-label", `Open ${what} ${shortHash(hash)} in the explorer`);
  const copy = el("button", { className: "chip-copy", type: "button", textContent: "Copy", title: `Copy the full ${what}` });
  copy.setAttribute("aria-label", `Copy the full ${what}`);
  copy.addEventListener("click", () => {
    void navigator.clipboard?.writeText(hash).then(
      () => (copy.textContent = "Copied"),
      () => (copy.textContent = "Copy failed"),
    );
  });
  const chip = el("span", { className: "hash-chip" }, [text, copy]);
  chip.dataset.hash = hash;
  return chip;
}
