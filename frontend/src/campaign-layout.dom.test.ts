import { describe, expect, it } from "vitest";

import { campaignName, campaignOptionText, shortHash } from "./format.js";
import { hashChip } from "./hash-chip.js";

const HASH = "1913bfc74815fc6940f864173171f3acbac268789af01284492bf03d";

describe("short hashes", () => {
  it("shows the first 6 and last 4 characters", () => {
    expect(shortHash(HASH)).toBe("1913bf…f03d");
  });

  it("keeps the full value out of the text but in the tooltip, copy and data", async () => {
    let copied = "";
    Object.defineProperty(globalThis.navigator, "clipboard", {
      value: { writeText: async (text: string) => void (copied = text) },
      configurable: true,
    });
    const chip = hashChip(HASH, { href: "https://example.test/tx", what: "transaction hash" });
    expect(chip.textContent).not.toContain(HASH);
    expect(chip.querySelector("a")!.title).toBe(HASH);
    expect(chip.querySelector("a")!.getAttribute("href")).toBe("https://example.test/tx");
    chip.querySelector("button")!.click();
    await Promise.resolve();
    expect(copied).toBe(HASH);
    expect(chip.querySelector("button")!.getAttribute("aria-label")).toBe("Copy the full transaction hash");
  });
});

describe("campaign selector labels", () => {
  it("drops the id and the recorded status, then adds the live phase", () => {
    expect(campaignName("Active · quorum + veto (6df71a2d…)")).toBe("quorum + veto");
    expect(campaignName("Settled · 2/2 claimed (ff064fd2…)")).toBe("2/2 claimed");
    expect(campaignOptionText("Active · quorum + veto (6df71a2d…)", "Claims open")).toBe("quorum + veto · Claims open");
  });

  it("does not repeat a phase that the label already names", () => {
    expect(campaignOptionText("Campaign A · Claims open", "Claims open")).toBe("Campaign A · Claims open");
  });

  it("keeps a plain label as it is", () => {
    expect(campaignName("LP rewards Dec 12")).toBe("LP rewards Dec 12");
  });
});
