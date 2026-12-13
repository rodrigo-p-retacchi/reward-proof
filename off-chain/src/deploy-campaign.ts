import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { attribute, type AttributionVersion } from "./attribution.js";
import { treeFor } from "./campaign.js";
import { fetchLpEvents } from "./chain-attribution.js";
import { runCreate, type CampaignActions, type SignableTx } from "./cli.js";
import { hasBundledBlueprint } from "./contract.js";
import {
  createCampaignContractFromEnv,
  loadEnv,
  resolveNetwork,
  topupOnDevnet,
  waitForTx,
} from "./node.js";
import { quorumScript, type QuorumTerms } from "./quorum.js";
import { chainTime, type SettingsDeployment } from "./settings.js";
import { submitOnce } from "./submit.js";

export type ManifestAttribution = {
  lpUnit: string;
  fromSlot: number;
  toSlot: number;
  budget: string;
  attributionVersion?: AttributionVersion;
  minRewardPerLeaf?: string;
  includeTransfers?: boolean;
};

export type ManifestCampaignEntry = {
  label: string;
  campaignId: string;
  attribution: ManifestAttribution;
  quorum?: QuorumTerms;
};

export type PreprodManifestFile = {
  campaignId: string;
  settings: SettingsDeployment;
  attribution: ManifestAttribution;
  quorum?: QuorumTerms;
  campaigns?: ManifestCampaignEntry[];
};

export type DeployCampaignOptions = {
  attributionVersion: AttributionVersion;
  budget: bigint;
  disputeSec: number;
  durationSec: number;
  maxVetoes: number;
  label?: string;
  lpUnit?: string;
  fromSlot: number;
  toSlot?: number;
  minRewardPerLeaf?: bigint;
  includeTransfers?: boolean;
  useQuorum: boolean;
  manifestPath: string;
  quorumPath: string;
  dryRun: boolean;
};

const HEX_64 = /^[0-9a-fA-F]{64}$/;

function requireValue(argv: string[], index: number, flag: string): string {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new Error(`Missing value for ${flag}.`);
  }
  return value;
}

function parsePositiveBigInt(raw: string, name: string): bigint {
  if (!/^\d+$/.test(raw) || BigInt(raw) <= 0n) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return BigInt(raw);
}

function parseNonNegInt(raw: string, name: string): number {
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative integer.`);
  }
  return value;
}

export function parseDeployArgs(argv: string[]): DeployCampaignOptions {
  let attributionVersion: AttributionVersion | undefined;
  let budget: bigint | undefined;
  let disputeSec = 360;
  let durationSec = 86_400;
  let maxVetoes = 2;
  let label: string | undefined;
  let lpUnit: string | undefined;
  let fromSlot = 0;
  let toSlot: number | undefined;
  let minRewardPerLeaf: bigint | undefined;
  let includeTransfers: boolean | undefined;
  let useQuorum = false;
  let manifestPath = resolve(process.cwd(), "../deployments/preprod.json");
  let quorumPath = resolve(process.cwd(), "quorum.json");
  let dryRun = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    switch (arg) {
      case "--v1":
        attributionVersion = 1;
        break;
      case "--v2":
        attributionVersion = 2;
        break;
      case "--attribution-version": {
        const raw = requireValue(argv, i++, arg);
        if (raw !== "1" && raw !== "2") {
          throw new Error(`--attribution-version must be 1 or 2 (got "${raw}").`);
        }
        attributionVersion = Number(raw) as AttributionVersion;
        break;
      }
      case "--budget":
        budget = parsePositiveBigInt(requireValue(argv, i++, arg), "--budget");
        break;
      case "--dispute":
        disputeSec = parseNonNegInt(requireValue(argv, i++, arg), "--dispute");
        break;
      case "--duration":
        durationSec = parseNonNegInt(requireValue(argv, i++, arg), "--duration");
        break;
      case "--max-vetoes":
        maxVetoes = parseNonNegInt(requireValue(argv, i++, arg), "--max-vetoes");
        break;
      case "--label":
        label = requireValue(argv, i++, arg).trim();
        if (!label) throw new Error("--label must not be empty.");
        break;
      case "--lp-unit":
        lpUnit = requireValue(argv, i++, arg).trim();
        if (!lpUnit) throw new Error("--lp-unit must not be empty.");
        break;
      case "--from-slot":
        fromSlot = parseNonNegInt(requireValue(argv, i++, arg), "--from-slot");
        break;
      case "--to-slot":
        toSlot = parseNonNegInt(requireValue(argv, i++, arg), "--to-slot");
        break;
      case "--min-reward":
        minRewardPerLeaf = parsePositiveBigInt(requireValue(argv, i++, arg), "--min-reward");
        break;
      case "--include-transfers": {
        const raw = requireValue(argv, i++, arg);
        if (raw !== "true" && raw !== "false") {
          throw new Error('--include-transfers must be "true" or "false".');
        }
        includeTransfers = raw === "true";
        break;
      }
      case "--quorum":
        useQuorum = true;
        break;
      case "--manifest":
        manifestPath = resolve(requireValue(argv, i++, arg));
        break;
      case "--quorum-file":
        quorumPath = resolve(requireValue(argv, i++, arg));
        break;
      case "--dry-run":
        dryRun = true;
        break;
      default:
        throw new Error(`Unknown flag "${arg}".`);
    }
  }

  if (budget === undefined) {
    throw new Error("Missing required --budget <lovelace>.");
  }
  if (toSlot !== undefined && toSlot < fromSlot) {
    throw new Error("--to-slot must not be before --from-slot.");
  }

  return {
    attributionVersion: attributionVersion ?? 2,
    budget,
    disputeSec,
    durationSec,
    maxVetoes,
    label,
    lpUnit,
    fromSlot,
    toSlot,
    minRewardPerLeaf,
    includeTransfers,
    useQuorum,
    manifestPath,
    quorumPath,
    dryRun,
  };
}

export function appendCampaignToManifest(
  existing: PreprodManifestFile,
  entry: ManifestCampaignEntry,
): PreprodManifestFile {
  if (!HEX_64.test(existing.campaignId)) {
    throw new Error("Existing manifest has an invalid campaignId.");
  }
  if (!HEX_64.test(entry.campaignId)) {
    throw new Error("New campaignId must be 64 hex characters.");
  }
  if (!entry.label.trim()) {
    throw new Error("New campaign label must not be empty.");
  }
  const version = entry.attribution.attributionVersion ?? 1;
  if (version !== 1 && version !== 2) {
    throw new Error("attributionVersion must be 1 or 2.");
  }

  const clone = structuredClone(existing);
  const existingEntries: ManifestCampaignEntry[] =
    clone.campaigns && clone.campaigns.length > 0
      ? clone.campaigns
      : [
          {
            label: `Campaign (${clone.campaignId.slice(0, 8)}…)`,
            campaignId: clone.campaignId,
            attribution: structuredClone(clone.attribution),
            ...(clone.quorum ? { quorum: structuredClone(clone.quorum) } : {}),
          },
        ];

  const targetId = entry.campaignId.toLowerCase();
  if (
    clone.campaignId.toLowerCase() === targetId ||
    existingEntries.some((item) => item.campaignId.toLowerCase() === targetId)
  ) {
    throw new Error(`Campaign ${entry.campaignId} already exists in the manifest; refusing to overwrite.`);
  }

  return {
    ...clone,
    campaigns: [...existingEntries, structuredClone(entry)],
  };
}

export type DeployDeps = {
  readManifest: (path: string) => PreprodManifestFile;
  writeManifest: (path: string, manifest: PreprodManifestFile) => void;
  writeLeaves: (path: string, content: string) => void;
  readQuorum: (path: string) => QuorumTerms;
  createCampaign: (opts: {
    settings: SettingsDeployment;
    budget: bigint;
    disputeSec: number;
    durationSec: number;
    maxVetoes: number;
    quorum?: QuorumTerms;
  }) => Promise<{ campaignId: string; txHash: string; tipSlot: number }>;
  computeLeaves: (opts: {
    lpUnit: string;
    fromSlot: number;
    toSlot: number;
    budget: bigint;
    version: AttributionVersion;
    includeTransfers?: boolean;
    minRewardPerLeaf?: bigint;
  }) => Promise<{ events: number; root: string | null; leavesJson: string }>;
};

export async function deployAndAppend(
  options: DeployCampaignOptions,
  deps: DeployDeps,
): Promise<{
  campaignId: string;
  txHash: string | null;
  entry: ManifestCampaignEntry;
  manifest: PreprodManifestFile;
  leavesFile: string | null;
}> {
  const existing = deps.readManifest(options.manifestPath);
  const lpUnit = options.lpUnit ?? existing.attribution.lpUnit;
  const quorum = options.useQuorum ? deps.readQuorum(options.quorumPath) : undefined;

  if (options.dryRun) {
    const placeholderId = "0".repeat(64);
    const toSlot = options.toSlot ?? existing.attribution.toSlot;
    const entry: ManifestCampaignEntry = {
      label: options.label ?? `v${options.attributionVersion} · preview`,
      campaignId: placeholderId,
      attribution: {
        lpUnit,
        fromSlot: options.fromSlot,
        toSlot,
        budget: options.budget.toString(),
        attributionVersion: options.attributionVersion,
        ...(options.minRewardPerLeaf === undefined ? {} : { minRewardPerLeaf: options.minRewardPerLeaf.toString() }),
        ...(options.includeTransfers === undefined ? {} : { includeTransfers: options.includeTransfers }),
      },
      ...(quorum ? { quorum } : {}),
    };
    const manifest = appendCampaignToManifest(existing, entry);
    return { campaignId: placeholderId, txHash: null, entry, manifest, leavesFile: null };
  }

  const created = await deps.createCampaign({
    settings: existing.settings,
    budget: options.budget,
    disputeSec: options.disputeSec,
    durationSec: options.durationSec,
    maxVetoes: options.maxVetoes,
    quorum,
  });

  const toSlot = options.toSlot ?? created.tipSlot;
  if (toSlot < options.fromSlot) {
    throw new Error(`Resolved toSlot (${toSlot}) is before fromSlot (${options.fromSlot}).`);
  }

  const entry: ManifestCampaignEntry = {
    label: options.label ?? `v${options.attributionVersion} · ${created.campaignId.slice(0, 8)}…`,
    campaignId: created.campaignId,
    attribution: {
      lpUnit,
      fromSlot: options.fromSlot,
      toSlot,
      budget: options.budget.toString(),
      attributionVersion: options.attributionVersion,
      ...(options.minRewardPerLeaf === undefined ? {} : { minRewardPerLeaf: options.minRewardPerLeaf.toString() }),
      ...(options.includeTransfers === undefined ? {} : { includeTransfers: options.includeTransfers }),
    },
    ...(quorum ? { quorum } : {}),
  };

  const updated = appendCampaignToManifest(existing, entry);
  deps.writeManifest(options.manifestPath, updated);

  const computed = await deps.computeLeaves({
    lpUnit,
    fromSlot: options.fromSlot,
    toSlot,
    budget: options.budget,
    version: options.attributionVersion,
    includeTransfers: options.includeTransfers,
    minRewardPerLeaf: options.minRewardPerLeaf,
  });
  const leavesFile = `leaves-${created.campaignId.slice(0, 8)}.json`;
  deps.writeLeaves(leavesFile, computed.leavesJson);

  return { campaignId: created.campaignId, txHash: created.txHash, entry, manifest: updated, leavesFile };
}

function defaultDeps(): DeployDeps {
  return {
    readManifest: (path) => {
      if (!existsSync(path)) throw new Error(`Manifest file not found: ${path}`);
      return JSON.parse(readFileSync(path, "utf-8")) as PreprodManifestFile;
    },
    writeManifest: (path, manifest) => {
      writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
    },
    writeLeaves: (path, content) => {
      writeFileSync(path, content);
    },
    readQuorum: (path) => {
      if (!existsSync(path)) {
        throw new Error(`Quorum file not found: ${path}. Run quorum-init first or omit --quorum.`);
      }
      return JSON.parse(readFileSync(path, "utf-8")) as QuorumTerms;
    },
    createCampaign: async ({ settings, budget, disputeSec, durationSec, maxVetoes, quorum }) => {
      if (!hasBundledBlueprint()) {
        throw new Error("No blueprint bundled. Build on-chain and off-chain first: just build");
      }
      const envResult = loadEnv();
      if (!envResult.ok) {
        throw new Error(`Missing required configuration: ${envResult.missing.join(", ")}. See .env.example.`);
      }
      const { contract, wallet, provider } = await createCampaignContractFromEnv({
        env: envResult.env,
        deployment: settings,
      });
      const network = await resolveNetwork(envResult.env, provider);
      const operator = quorum ? quorumScript(quorum, network).credential : undefined;
      const address = await wallet.getChangeAddress();
      const devnet = await topupOnDevnet(provider, address, "10000");
      const now = await chainTime(provider);
      const { campaignId, txHash } = await runCreate({
        contract: contract as unknown as Pick<CampaignActions, "create">,
        now,
        devnet,
        budget,
        disputeSec,
        durationSec,
        maxVetoes,
        operator,
        send: async (tx: SignableTx) => {
          await submitOnce(tx, provider);
          await waitForTx(provider, tx.txHash, address);
          return tx.txHash;
        },
      });
      const latest = (await provider.get("blocks/latest")) as { slot: number };
      return { campaignId, txHash, tipSlot: Number(latest.slot) };
    },
    computeLeaves: async ({ lpUnit, fromSlot, toSlot, budget, version, includeTransfers, minRewardPerLeaf }) => {
      const envResult = loadEnv();
      if (!envResult.ok) {
        throw new Error(`Missing required configuration: ${envResult.missing.join(", ")}.`);
      }
      const { provider } = await createCampaignContractFromEnv({
        env: envResult.env,
        deployment: (JSON.parse(readFileSync(resolve(process.cwd(), "../deployments/preprod.json"), "utf-8")) as PreprodManifestFile).settings,
      });
      const events = await fetchLpEvents(provider, lpUnit, {
        includeTransfers: includeTransfers ?? true,
        fromSlot: version === 2 ? 0 : fromSlot,
        toSlot,
      });
      const leaves = attribute(events, {
        budget,
        fromSlot,
        toSlot,
        version,
        ...(minRewardPerLeaf === undefined ? {} : { minRewardPerLeaf }),
      });
      return {
        events: events.length,
        root: leaves.length ? treeFor(leaves).root : null,
        leavesJson: `${JSON.stringify(leaves.map((l) => ({ pkh: l.pkh, skh: l.skh, amount: l.amount.toString() })), null, 2)}\n`,
      };
    },
  };
}

async function main(): Promise<void> {
  const options = parseDeployArgs(process.argv.slice(2));
  const result = await deployAndAppend(options, defaultDeps());
  if (options.dryRun) {
    console.log("Dry run (no transaction sent, manifest untouched):");
    console.log(JSON.stringify(result.entry, null, 2));
    return;
  }
  console.log(`Deployed new v${options.attributionVersion} campaign: ${result.campaignId}`);
  console.log(`  tx: ${result.txHash}`);
  console.log(`  appended to: ${options.manifestPath} (${result.manifest.campaigns?.length ?? 0} total entries)`);
  console.log(`  leaves written to: ${result.leavesFile}`);
}

const isEntryPoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntryPoint) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
