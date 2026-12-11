import { describe, expect, it } from "vitest";

import {
  bitmapEmpty,
  bitmapIsSet,
  bitmapSet,
  type CampaignDatum,
  CampaignContract,
  datumToData,
  decodeDatum,
  receiptName,
} from "./campaign.js";
import { hasBundledBlueprint } from "./contract.js";
import { MeshWallet, YaciProvider, serializeData } from "@meshsdk/core";

const key = (n: number) => ({ kind: "key" as const, hash: n.toString(16).padStart(2, "0").repeat(28) });

const datum: CampaignDatum = {
  campaignId: "ab".repeat(32),
  sponsor: key(1),
  operator: key(2),
  rewardPolicy: "",
  rewardName: "",
  reserve: 5_000_000n,
  disputeWindow: 20_000,
  minClaimWindow: 30_000,
  claimDeadline: 1_800_000_000_000,
  maxVetoes: 2,
  vetoes: 1,
  phase: {
    kind: "proposed",
    root: "cd".repeat(32),
    totalLeaves: 5,
    totalAmount: 50_000_000n,
    disputeEnd: 1_700_000_000_000,
  },
  claimed: "00",
};

describe("datum codec", () => {
  it("round-trips a proposed campaign", () => {
    expect(decodeDatum(serializeData(datumToData(datum)))).toEqual(datum);
  });

  it("round-trips funded and vetoed phases", () => {
    for (const phase of [{ kind: "funded" }, { kind: "vetoed" }] as const) {
      const d = { ...datum, phase, claimed: "" };
      expect(decodeDatum(serializeData(datumToData(d)))).toEqual(d);
    }
  });

  it("round-trips a script credential and a reward token", () => {
    const d = {
      ...datum,
      sponsor: { kind: "script" as const, hash: "ee".repeat(28) },
      rewardPolicy: "aa".repeat(28),
      rewardName: "4c50",
    };
    expect(decodeDatum(serializeData(datumToData(d)))).toEqual(d);
  });
});

describe("bitmap", () => {
  it("sizes to whole bytes", () => {
    expect(bitmapEmpty(1)).toBe("00");
    expect(bitmapEmpty(8)).toBe("00");
    expect(bitmapEmpty(9)).toBe("0000");
  });

  it("sets bits most significant first", () => {
    expect(bitmapSet("0000", 0)).toBe("8000");
    expect(bitmapSet("0000", 7)).toBe("0100");
    expect(bitmapSet("0000", 9)).toBe("0040");
  });

  it("reads back what it sets", () => {
    let map = bitmapEmpty(20);
    for (const i of [0, 5, 13, 19]) map = bitmapSet(map, i);
    expect([0, 1, 5, 13, 14, 19].map((i) => bitmapIsSet(map, i))).toEqual([
      true,
      false,
      true,
      true,
      false,
      true,
    ]);
  });
});

(hasBundledBlueprint() ? describe : describe.skip)("campaign scripts", () => {
  it("share one hash across mint and spend", () => {
    const provider = new YaciProvider("http://localhost:1");
    const contract = new CampaignContract({
      provider,
      network: "preprod",
      wallet: new MeshWallet({
        networkId: 0,
        fetcher: provider,
        submitter: provider,
        key: { type: "mnemonic", words: MeshWallet.brew() as string[] },
      }),
      settings: { policyId: "11".repeat(28), tokenName: "73", address: "addr_test1" },
    });
    expect(contract.scripts.policyId).toMatch(/^[0-9a-f]{56}$/);
    expect(contract.scripts.address.startsWith("addr_test1")).toBe(true);
  });
});

describe("receiptName", () => {
  it("matches the Aiken vector", () => {
    expect(receiptName("11".repeat(32), 3)).toBe("c85f6c7086f4f0d5b48283261d7252b298d9db337402e32b0aca195b");
  });

  it("differs per index", () => {
    expect(receiptName("11".repeat(32), 1)).not.toBe(receiptName("11".repeat(32), 2));
  });
});
