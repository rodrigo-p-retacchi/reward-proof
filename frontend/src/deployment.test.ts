import { describe, expect, it } from "vitest";
import { loadDeployment, parseDeployment, selectCampaignEntry } from "./deployment.js";

const holder = { pkh: "10".repeat(28), skh: "00".repeat(28), qty: "5" };
const valid = {
  campaignId: "ab".repeat(32),
  settings: { seedUtxo: { txHash: "cd".repeat(32), outputIndex: 0 }, authKeyHash: "ef".repeat(28), applyDelay: 0 },
  attribution: {
    lpUnit: "aa".repeat(28) + "4c50",
    fromSlot: 10,
    toSlot: 20,
    budget: "10000000",
    events: [{ txHash: "12".repeat(32), slot: 12, mints: [holder], burns: [] }],
  },
};

const response = (body: unknown, ok = true) =>
  (async () => ({ ok, json: async () => body }) as Response) as unknown as typeof fetch;

describe("parseDeployment", () => {
  it("parses bigint strings back to bigint", () => {
    const parsed = parseDeployment(valid);
    expect(parsed.attribution.attributionVersion).toBe(1);
    expect(parsed.attribution.budget).toBe(10_000_000n);
    expect(parsed.attribution.events![0]!.mints[0]!.qty).toBe(5n);
  });

  it("parses an optional quorum and checks its threshold", () => {
    const signers = ["aa".repeat(28), "bb".repeat(28), "cc".repeat(28)];
    expect(parseDeployment({ ...valid, quorum: { threshold: 2, signers } }).quorum).toEqual({ threshold: 2, signers });
    expect(() => parseDeployment({ ...valid, quorum: { threshold: 4, signers } })).toThrow("quorum.threshold");
    expect(() => parseDeployment({ ...valid, quorum: { threshold: 1, signers: ["x"] } })).toThrow("quorum.signers");
  });

  it("rejects duplicated quorum signers and malformed settings", () => {
    const signer = "aa".repeat(28);
    expect(() => parseDeployment({ ...valid, quorum: { threshold: 1, signers: [signer, signer] } })).toThrow("distinct");
    expect(() => parseDeployment({ ...valid, settings: { ...valid.settings, authKeyHash: "x" } })).toThrow("settings.authKeyHash");
    expect(() => parseDeployment({ ...valid, settings: { ...valid.settings, applyDelay: -1 } })).toThrow("settings.applyDelay");
    expect(() => parseDeployment({ ...valid, settings: { ...valid.settings, seedUtxo: { txHash: "ab", outputIndex: 0 } } })).toThrow(
      "settings.seedUtxo.txHash",
    );
  });

  it("names the field that is wrong", () => {
    expect(() => parseDeployment({ ...valid, campaignId: "x" })).toThrow("campaignId");
    expect(() => parseDeployment({ ...valid, attribution: { ...valid.attribution, budget: 5 } })).toThrow(
      "attribution.budget",
    );
    expect(() => parseDeployment({ ...valid, attribution: { ...valid.attribution, toSlot: 5 } })).toThrow("toSlot");
    const badQty = { ...valid.attribution, events: [{ ...valid.attribution.events[0]!, mints: [{ ...holder, qty: "-1" }] }] };
    expect(() => parseDeployment({ ...valid, attribution: badQty })).toThrow("attribution.events[0].mints[0].qty");
    expect(() => parseDeployment({ ...valid, attribution: { ...valid.attribution, includeTransfers: "no" } })).toThrow(
      "attribution.includeTransfers",
    );
    expect(() => parseDeployment({ ...valid, attribution: undefined })).toThrow("attribution");
  });

  it("parses optional includeTransfers flag", () => {
    expect(parseDeployment({ ...valid, attribution: { ...valid.attribution, includeTransfers: false } }).attribution.includeTransfers).toBe(false);
  });

  it("parses optional campaigns list and switches active entry", () => {
    const secondId = "ff".repeat(32);
    const parsed = parseDeployment({
      ...valid,
      campaigns: [
        { label: "Active", campaignId: valid.campaignId, attribution: valid.attribution },
        { label: "Settled", campaignId: secondId, attribution: { ...valid.attribution, includeTransfers: false } },
      ],
    });
    expect(parsed.campaigns).toHaveLength(2);
    const switched = selectCampaignEntry(parsed, secondId);
    expect(switched.campaignId).toBe(secondId);
    expect(switched.attribution.includeTransfers).toBe(false);
  });

  it("parses optional attributionVersion and minRewardPerLeaf and rejects unknown versions", () => {
    const v2 = parseDeployment({
      ...valid,
      attribution: { ...valid.attribution, attributionVersion: 2, minRewardPerLeaf: "2000000" },
    });
    expect(v2.attribution.attributionVersion).toBe(2);
    expect(v2.attribution.minRewardPerLeaf).toBe(2_000_000n);
    expect(parseDeployment(valid).attribution.attributionVersion).toBe(1);
    expect(() => parseDeployment({ ...valid, attribution: { ...valid.attribution, attributionVersion: 3 } })).toThrow(
      "attribution.attributionVersion",
    );
  });
});

describe("loadDeployment", () => {
  it("explains a missing file", async () => {
    await expect(loadDeployment(response({}, false))).rejects.toThrow("was not found");
  });

  it("loads a valid file", async () => {
    expect((await loadDeployment(response(valid))).campaignId).toBe(valid.campaignId);
  });

  it("parses deployments/preprod.json with both legacy and sharded script sets", async () => {
    const { readFileSync } = await import("node:fs");
    const raw = JSON.parse(readFileSync(new URL("../../deployments/preprod.json", import.meta.url), "utf8"));
    const parsed = parseDeployment(raw);
    expect(parsed.scripts?.legacy.policyId).toBe("c3ea44834833e88d25563665648291aa6bfd45df66d718401c794189");
    expect(parsed.scripts?.sharded.policyId).toBe("44c9547878b82cd721e351674abfe3b297b37a2e92ce26ab5f5716bc");
    expect(parsed.campaigns?.map((c) => c.campaignId)).toContain(
      "9463c1a82e08eb2bd61041311cd24b2bf1fa27f61191aa1e628fec0d84fc29e3",
    );
  });
});
