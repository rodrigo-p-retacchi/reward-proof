import { el } from "./dom.js";

// The technical proof behind the campaign page sits in sections that start closed.
// Which ones are open lives in the URL hash (#open=split,settings), so a shared link
// opens the same sections.

export const SECTION_IDS = ["split", "check-claim", "settings", "on-chain"] as const;
export type SectionId = (typeof SECTION_IDS)[number];

export function readOpenSections(hash: string): Set<SectionId> {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const listed = (params.get("open") ?? "").split(",").map((part) => part.trim());
  return new Set(SECTION_IDS.filter((id) => listed.includes(id)));
}

export function writeOpenSections(hash: string, open: Set<SectionId>): string {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const ordered = SECTION_IDS.filter((id) => open.has(id));
  if (ordered.length) params.set("open", ordered.join(","));
  else params.delete("open");
  const text = params.toString().replace(/%2C/g, ",");
  return text ? `#${text}` : "";
}

export function techSection(id: SectionId, title: string, summary: string, children: Node[]): HTMLDetailsElement {
  const headingId = `section-${id}-title`;
  const details = el("details", { className: "tech-section", id: `section-${id}` });
  details.dataset.section = id;
  const summaryNode = el("summary", { className: "tech-summary" }, [
    el("span", { className: "tech-title", id: headingId, textContent: title }),
    el("span", { className: "tech-line", textContent: summary }),
  ]);
  const body = el("div", { className: "tech-body", role: "region" }, children);
  body.setAttribute("aria-labelledby", headingId);
  details.append(summaryNode, body);
  return details;
}
