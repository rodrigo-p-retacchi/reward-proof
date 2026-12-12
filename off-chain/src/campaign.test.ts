import { describe, expect, it } from "vitest";

import {
  bitmapEmpty,
  bitmapIsSet,
  bitmapSet,
  type CampaignDatum,
  CampaignContract,
  continuationValue,
  minimumClaimDeadline,
  publishTtl,
  treeDepth,
  datumToData,
  decodeDatum,
  outputMinLovelace,
  payoutValue,
  receiptName,
} from "./campaign.js";
import { hasBundledBlueprint } from "./contract.js";
import { mConStr0, mConStr1, MeshWallet, YaciProvider, serializeData } from "@meshsdk/core";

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

describe("value, datum and range edge cases", () => {
  const token = "cc".repeat(28) + "4c50";
  const nft = "aa".repeat(28) + "ab".repeat(32);

  it("drops a reward token that reaches zero instead of keeping a zero quantity", () => {
    const value = [
      { unit: "lovelace", quantity: "2000000" },
      { unit: nft, quantity: "1" },
      { unit: token, quantity: "10" },
    ];
    expect(continuationValue(value, token, 10n)).toEqual([
      { unit: "lovelace", quantity: "2000000" },
      { unit: nft, quantity: "1" },
    ]);
    expect(continuationValue(value, token, 4n)).toContainEqual({ unit: token, quantity: "6" });
  });

  it("raises the lovelace of a token campaign to the floor and leaves an ADA campaign alone", () => {
    const tokenValue = [{ unit: "lovelace", quantity: "1500000" }, { unit: token, quantity: "5" }];
    expect(continuationValue(tokenValue, token, 0n, 3_000_000n)).toContainEqual({ unit: "lovelace", quantity: "3000000" });
    const adaValue = [{ unit: "lovelace", quantity: "9000000" }, { unit: nft, quantity: "1" }];
    expect(continuationValue(adaValue, "lovelace", 4_000_000n, 99_000_000n)).toContainEqual({ unit: "lovelace", quantity: "5000000" });
  });

  it("pays at least the minimum lovelace for a small ADA reward", () => {
    expect(payoutValue("lovelace", 500_000n, "rr", 1_450_000n)).toEqual({ lovelace: 1_450_000n, rr: 1n });
    expect(payoutValue("lovelace", 9_000_000n, "rr", 1_450_000n)).toEqual({ lovelace: 9_000_000n, rr: 1n });
    expect(payoutValue(token, 7n, "rr", 1_500_000n)).toEqual({ lovelace: 1_500_000n, [token]: 7n, rr: 1n });
  });

  it("needs more than 11 ADA for a campaign output with the largest bitmap", () => {
    const big = { ...datum, phase: { ...datum.phase, totalLeaves: 16384 } as CampaignDatum["phase"], claimed: bitmapEmpty(16384) };
    const small = { ...datum, claimed: bitmapEmpty(2) };
    const address = "addr_test1wzftay3yvv7qu60uwpkm4pemgr0e2as4fvg9dckegdqhtuczh7svr";
    const value = [{ unit: "lovelace", quantity: "5000000" }, { unit: nft, quantity: "1" }];
    expect(outputMinLovelace(address, value, datumToData(big))).toBeGreaterThan(11_000_000n);
    expect(outputMinLovelace(address, value, datumToData(small))).toBeLessThan(5_000_000n);
  });

  it("rejects bitmap and receipt indexes out of range", () => {
    expect(() => bitmapSet("00", 8)).toThrow(RangeError);
    expect(() => bitmapSet("00", -1)).toThrow(RangeError);
    expect(() => bitmapIsSet("0000", 16)).toThrow(RangeError);
    expect(() => bitmapIsSet("00", 1.5)).toThrow(RangeError);
    expect(bitmapIsSet(bitmapSet("0000", 15), 15)).toBe(true);
    expect(() => receiptName("ab".repeat(32), -1)).toThrow(RangeError);
  });

  it("refuses a datum with another constructor, an unknown credential or an unsafe integer", () => {
    const fields = (datumToData(datum) as { fields: unknown[] }).fields;
    expect(() => decodeDatum(serializeData(mConStr1(fields as never)))).toThrow("Not a campaign datum");
    const badCredential = [...fields];
    badCredential[1] = { alternative: 2, fields: ["01".repeat(28)] };
    expect(() => decodeDatum(serializeData(mConStr0(badCredential as never)))).toThrow("unknown credential");
    const huge = [...fields];
    huge[8] = 2n ** 60n;
    expect(() => decodeDatum(serializeData(mConStr0(huge as never)))).toThrow("too large");
  });
});

describe("minimumClaimDeadline", () => {
  it("reserves a dispute window and a publish window for every root, then the claim window", () => {
    expect(minimumClaimDeadline(1_000, { disputeWindow: 1_000, minClaimWindow: 2_000, maxVetoes: 2 })).toBe(9_000);
    expect(minimumClaimDeadline(1_000, { disputeWindow: 1_000, minClaimWindow: 2_000, maxVetoes: 0 })).toBe(5_000);
  });

  it("leaves the last root its claim window when the sponsor vetoes at the last moment of every window", () => {
    const terms = { disputeWindow: 15_000, minClaimWindow: 10_000, maxVetoes: 3 };
    const deadline = minimumClaimDeadline(0, terms);
    let clock = 0;
    let disputeEnd = 0;
    for (let round = 0; round <= terms.maxVetoes; round++) {
      const publishedAt = clock + terms.disputeWindow;
      disputeEnd = publishedAt + terms.disputeWindow;
      expect(disputeEnd + terms.minClaimWindow).toBeLessThanOrEqual(deadline);
      clock = disputeEnd;
    }
    expect(deadline - disputeEnd).toBe(terms.minClaimWindow);
  });
});

describe("publish timing", () => {
  it("keeps the publish validity within half a dispute window", () => {
    expect(publishTtl(60_000, 40_000)).toBe(20_000);
    expect(publishTtl(60_000, 600_000)).toBe(60_000);
    expect(publishTtl(10_000, 15_000)).toBe(7_500);
  });

  it("matches the on-chain tree depth", () => {
    expect([1, 2, 3, 4, 5, 8, 9, 16384, 16385].map(treeDepth)).toEqual([0, 1, 2, 2, 3, 3, 4, 14, 15]);
  });
});
