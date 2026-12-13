import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { parseDeployment } from "./deployment.js";
import { mountLanding } from "./landing.js";
import { scrollBehavior } from "./motion.js";
import { mountScenarios } from "./scenarios.js";
import { buildWorld, settle, SHAPES, TIMES } from "./testkit.js";

const css = (name: string) => readFileSync(resolve(process.cwd(), "src", name), "utf8");

beforeAll(() => {
  Object.defineProperty(globalThis.navigator, "clipboard", { value: { writeText: async () => undefined }, configurable: true });
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
  document.body.className = "";
  localStorage.clear();
  history.replaceState(null, "", "/");
});

function name(node: HTMLElement): string {
  return (node.getAttribute("aria-label") ?? node.textContent ?? "").trim();
}

function expectNamedControls(root: HTMLElement): void {
  const controls = [...root.querySelectorAll<HTMLElement>("button, a[href], summary")];
  expect(controls.length).toBeGreaterThan(0);
  for (const control of controls) expect(name(control), control.outerHTML.slice(0, 120)).not.toBe("");
  for (const field of root.querySelectorAll<HTMLElement>("input, select")) {
    const labelled = field.getAttribute("aria-label") || field.getAttribute("aria-labelledby") || field.closest("label") || field.id && root.querySelector(`label[for="${field.id}"]`);
    expect(Boolean(labelled), field.outerHTML.slice(0, 120)).toBe(true);
  }
  expect(root.querySelectorAll("[tabindex]:not([tabindex='0']):not([tabindex='-1'])")).toHaveLength(0);
}

describe("motion", () => {
  it("scrolls without animation when the visitor prefers reduced motion", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce") }));
    expect(scrollBehavior()).toBe("auto");
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    expect(scrollBehavior()).toBe("smooth");
  });

  it("turns transitions and the lab highlight off under reduced motion", () => {
    expect(css("style.css")).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*html\s*\{\s*scroll-behavior: auto/);
    expect(css("lab.css")).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*\.flash\s*\{\s*transition: none/);
  });
});

describe("keyboard and labels", () => {
  it("gives every focusable control a visible focus style", () => {
    expect(css("style.css")).toContain(":where(button, summary, select, input, textarea, a, [tabindex]):focus-visible");
  });

  it("names every control on the overview", async () => {
    const deployment = parseDeployment(JSON.parse(readFileSync(resolve(process.cwd(), "../deployments/preprod.json"), "utf8")));
    const app = document.createElement("div");
    document.body.append(app);
    mountLanding(app, { loadDeployment: async () => deployment, testCount: 1 });
    await settle(2);
    expectNamedControls(app);
  });

  it("names every control on the campaign page, collapsed sections included", async () => {
    const world = buildWorld("proposed", "holder", SHAPES[0]!, TIMES[5]);
    world.mount("mock");
    await settle();
    expectNamedControls(world.host);
    for (const body of world.host.querySelectorAll(".tech-body")) expect(body.getAttribute("aria-labelledby")).toBeTruthy();
    world.stop();
  });

  it("names every control in the lab", () => {
    const host = document.createElement("div");
    document.body.append(host);
    history.replaceState(null, "", "/?mode=scenarios");
    mountScenarios(host);
    expectNamedControls(host);
  });
});
