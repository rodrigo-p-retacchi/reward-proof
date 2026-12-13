import { describe, expect, it } from "vitest";

import { campaignHref, labHref, opensApp } from "./nav.js";

describe("navigation between the campaign page and the lab", () => {
  it("carries the selected campaign into the lab", () => {
    expect(labHref("?campaign=ff064fd2")).toBe("?mode=scenarios&campaign=ff064fd2");
    expect(labHref("")).toBe("?mode=scenarios");
  });

  it("returns to the same campaign and drops lab-only keys", () => {
    expect(campaignHref("?mode=scenarios&lab=lab-2&campaign=ff064fd2")).toBe("./?campaign=ff064fd2");
    expect(campaignHref("?mode=scenarios&lab=lab-2")).toBe("./?mode=campaign");
  });
});

describe("overview routing", () => {
  it("shows the overview only on the bare root", () => {
    expect(opensApp("")).toBe(false);
    expect(opensApp("?utm=x")).toBe(false);
  });

  it("skips the overview for deep links with a campaign or a mode", () => {
    expect(opensApp("?campaign=9463c1a8")).toBe(true);
    expect(opensApp("?mode=scenarios")).toBe(true);
    expect(opensApp("?mode=campaign")).toBe(true);
  });
});
