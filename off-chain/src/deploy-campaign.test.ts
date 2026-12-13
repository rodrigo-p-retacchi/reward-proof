import { describe, expect, it } from "vitest";

import {
  appendCampaignToManifest,
  deployAndAppend,
  parseDeployArgs,
  type DeployDeps,
  type ManifestCampaignEntry,
  type PreprodManifestFile,
} from "./deploy-campaign.js";

const EXISTING_ID_1 = "6df71a2d52e648ac4075871fa1443f302da1241b3a23fbeb4bfe40cfc1d3cc6d";
const EXISTING_ID_2 = "ff064fd238785348c8d607ec1fc3e7c36838e4589ed9aa9421362866195d4b4a";
const NEW_ID = "12".repeat(32);

const BASE_MANIFEST: PreprodManifestFile = {
  campaignId: EXISTING_ID_1,
  settings: {
    seedUtxo: { txHash: "aa".repeat(32), outputIndex: 0 },
    authKeyHash: "bb".repeat(28),
    applyDelay: 0,
  },
  attribution: {
    lpUnit: "66".repeat(28) + "4c50",
    fromSlot: 0,
    toSlot: 141340450,
    budget: "100000000",
  },
  quorum: {
    signers: ["aa".repeat(28), "bb".repeat(28), "cc".repeat(28)],
    threshold: 2,
  },
  campaigns: [
    {
      label: "Active · quorum + veto (6df71a2d…)",
      campaignId: EXISTING_ID_1,
      attribution: { lpUnit: "66".repeat(28) + "4c50", fromSlot: 0, toSlot: 141340450, budget: "100000000" },
    },
    {
      label: "Settled · 2/2 claimed (ff064fd2…)",
      campaignId: EXISTING_ID_2,
      attribution: {
        lpUnit: "66".repeat(28) + "4c50",
        fromSlot: 0,
        toSlot: 141363752,
        budget: "100000000",
        includeTransfers: false,
      },
    },
  ],
};

describe("parseDeployArgs", () => {
  it("parses v1 and v2 flags and defaults minRewardPerLeaf to 2 ADA", () => {
    const v1 = parseDeployArgs(["--v1", "--budget", "20000000", "--label", "Demo v1"]);
    expect(v1.attributionVersion).toBe(1);
    expect(v1.budget).toBe(20_000_000n);
    expect(v1.minRewardPerLeaf).toBe(2_000_000n);
    expect(v1.label).toBe("Demo v1");

    const v2 = parseDeployArgs([
      "--attribution-version",
      "2",
      "--budget",
      "50000000",
      "--min-reward",
      "3000000",
      "--quorum",
      "--from-slot",
      "100",
      "--to-slot",
      "500",
    ]);
    expect(v2.attributionVersion).toBe(2);
    expect(v2.minRewardPerLeaf).toBe(3_000_000n);
    expect(v2.useQuorum).toBe(true);
    expect(v2.fromSlot).toBe(100);
    expect(v2.toSlot).toBe(500);
  });

  it("rejects invalid attribution versions, missing budgets, and inverted slot windows", () => {
    expect(() => parseDeployArgs(["--attribution-version", "3", "--budget", "10000000"])).toThrow("1 or 2");
    expect(() => parseDeployArgs(["--v2"])).toThrow("--budget");
    expect(() => parseDeployArgs(["--budget", "0"])).toThrow("positive integer");
    expect(() => parseDeployArgs(["--budget", "10000000", "--from-slot", "200", "--to-slot", "100"])).toThrow("--to-slot");
  });
});

describe("appendCampaignToManifest", () => {
  it("appends a new v2 campaign without touching existing top-level or list entries", () => {
    const beforeSnapshot = JSON.stringify(BASE_MANIFEST);
    const entry: ManifestCampaignEntry = {
      label: "v2 · time-weighted",
      campaignId: NEW_ID,
      attribution: {
        lpUnit: BASE_MANIFEST.attribution.lpUnit,
        fromSlot: 10,
        toSlot: 999,
        budget: "25000000",
        attributionVersion: 2,
        minRewardPerLeaf: "2000000",
      },
    };

    const next = appendCampaignToManifest(BASE_MANIFEST, entry);

    expect(JSON.stringify(BASE_MANIFEST)).toBe(beforeSnapshot);
    expect(next.campaignId).toBe(EXISTING_ID_1);
    expect(next.settings).toEqual(BASE_MANIFEST.settings);
    expect(next.attribution).toEqual(BASE_MANIFEST.attribution);
    expect(next.campaigns).toHaveLength(3);
    expect(next.campaigns![0]).toEqual(BASE_MANIFEST.campaigns![0]);
    expect(next.campaigns![1]).toEqual(BASE_MANIFEST.campaigns![1]);
    expect(next.campaigns![2]).toEqual(entry);
  });

  it("preserves a legacy single-campaign manifest as entry 0 when campaigns[] is absent", () => {
    const { campaigns: _ignored, ...legacy } = BASE_MANIFEST;
    const entry: ManifestCampaignEntry = {
      label: "v1 · extra",
      campaignId: NEW_ID,
      attribution: { ...legacy.attribution, attributionVersion: 1 },
    };

    const next = appendCampaignToManifest(legacy, entry);

    expect(next.campaignId).toBe(EXISTING_ID_1);
    expect(next.campaigns).toHaveLength(2);
    expect(next.campaigns![0]!.campaignId).toBe(EXISTING_ID_1);
    expect(next.campaigns![1]).toEqual(entry);
  });

  it("refuses to overwrite an existing campaignId", () => {
    const duplicate: ManifestCampaignEntry = {
      label: "Overwrite attempt",
      campaignId: EXISTING_ID_2,
      attribution: { ...BASE_MANIFEST.attribution, attributionVersion: 2 },
    };
    expect(() => appendCampaignToManifest(BASE_MANIFEST, duplicate)).toThrow("refusing to overwrite");
  });
});

describe("deployAndAppend", () => {
  it("deploys a fresh v1 or v2 campaign and appends it without modifying prior entries", async () => {
    let writtenManifest: PreprodManifestFile | null = null;
    let writtenLeaves: { path: string; content: string } | null = null;

    const deps: DeployDeps = {
      readManifest: () => structuredClone(BASE_MANIFEST),
      writeManifest: (_path, manifest) => {
        writtenManifest = manifest;
      },
      writeLeaves: (path, content) => {
        writtenLeaves = { path, content };
      },
      readQuorum: () => BASE_MANIFEST.quorum!,
      createCampaign: async () => ({ campaignId: NEW_ID, txHash: "ef".repeat(32), tipSlot: 141500000 }),
      computeLeaves: async () => ({ events: 3, root: "aa".repeat(32), leavesJson: "[]\n" }),
    };

    const options = parseDeployArgs(["--v2", "--budget", "30000000", "--label", "v2 · test"]);
    const result = await deployAndAppend(options, deps);

    expect(result.campaignId).toBe(NEW_ID);
    expect(result.entry.attribution.attributionVersion).toBe(2);
    expect(writtenManifest!.campaignId).toBe(EXISTING_ID_1);
    expect(writtenManifest!.campaigns!.map((c) => c.campaignId)).toEqual([EXISTING_ID_1, EXISTING_ID_2, NEW_ID]);
    expect(writtenLeaves).toEqual({ path: `leaves-${NEW_ID.slice(0, 8)}.json`, content: "[]\n" });
  });

  it("does not submit or write anything in --dry-run mode", async () => {
    let created = false;
    let wrote = false;
    const deps: DeployDeps = {
      readManifest: () => structuredClone(BASE_MANIFEST),
      writeManifest: () => {
        wrote = true;
      },
      writeLeaves: () => {
        wrote = true;
      },
      readQuorum: () => BASE_MANIFEST.quorum!,
      createCampaign: async () => {
        created = true;
        return { campaignId: NEW_ID, txHash: "ef".repeat(32), tipSlot: 1 };
      },
      computeLeaves: async () => ({ events: 0, root: null, leavesJson: "[]\n" }),
    };

    const options = parseDeployArgs(["--v1", "--budget", "15000000", "--dry-run"]);
    const result = await deployAndAppend(options, deps);

    expect(created).toBe(false);
    expect(wrote).toBe(false);
    expect(result.txHash).toBeNull();
    expect(result.entry.attribution.attributionVersion).toBe(1);
    expect(result.manifest.campaigns).toHaveLength(3);
  });
});
