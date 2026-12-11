import { describe, expect, it } from "vitest";
import type { Campaign } from "./client.js";
import { canClaim, canRefund, canVeto, isSponsor, statusOf } from "./rules.js";

const base: Campaign = {
  id: "c1",
  sponsor: "ab".repeat(28),
  phase: "proposed",
  rewardUnit: "lovelace",
  balance: 50n,
  root: "ab".repeat(32),
  disputeEnd: 1_000,
  claimDeadline: 2_000,
  vetoes: 0,
  maxVetoes: 2,
};

describe("canClaim", () => {
  it("opens between the end of the dispute window and the deadline, both inclusive", () => {
    expect(canClaim(base, 999).allowed).toBe(false);
    expect(canClaim(base, 1_000).allowed).toBe(true);
    expect(canClaim(base, 2_000).allowed).toBe(true);
    expect(canClaim(base, 2_001).allowed).toBe(false);
  });

  it("needs a proposed root", () => {
    expect(canClaim({ ...base, phase: "funded" }, 1_500).allowed).toBe(false);
    expect(canClaim({ ...base, phase: "vetoed" }, 1_500).allowed).toBe(false);
    expect(canClaim({ ...base, disputeEnd: null }, 1_500).allowed).toBe(false);
  });
});

describe("canVeto", () => {
  it("opens only before the dispute window ends", () => {
    expect(canVeto(base, 999).allowed).toBe(true);
    expect(canVeto(base, 1_000).allowed).toBe(false);
  });

  it("stops at the veto limit and outside the proposed phase", () => {
    expect(canVeto({ ...base, vetoes: 2 }, 0).allowed).toBe(false);
    expect(canVeto({ ...base, phase: "funded" }, 0).allowed).toBe(false);
  });
});

describe("canRefund", () => {
  it("opens only after the claim deadline, in any phase", () => {
    expect(canRefund(base, 2_000).allowed).toBe(false);
    expect(canRefund(base, 2_001).allowed).toBe(true);
    expect(canRefund({ ...base, phase: "funded" }, 2_001).allowed).toBe(true);
  });
});

describe("isSponsor", () => {
  it("matches the sponsor credential hash regardless of case", () => {
    expect(isSponsor(base, "AB".repeat(28))).toBe(true);
    expect(isSponsor(base, "cd".repeat(28))).toBe(false);
    expect(isSponsor(base, null)).toBe(false);
  });
});

describe("statusOf", () => {
  const open: Campaign = { ...base, phase: "proposed", disputeEnd: 1000, claimDeadline: 5000, balance: 10n };

  it("covers each phase", () => {
    expect(statusOf({ ...open, phase: "funded" }, 0)).toMatchObject({ step: 0, tone: "neutral" });
    expect(statusOf({ ...open, phase: "vetoed" }, 0)).toMatchObject({ step: 1, tone: "danger" });
    expect(statusOf(open, 500)).toMatchObject({ label: "Dispute window open", step: 2 });
    expect(statusOf(open, 1500)).toMatchObject({ label: "Claims open", step: 3, tone: "success" });
    expect(statusOf({ ...open, balance: 0n }, 1500)).toMatchObject({ label: "All rewards claimed", step: 4 });
    expect(statusOf(open, 6000)).toMatchObject({ label: "Closed, refund available", step: 4 });
  });
});
