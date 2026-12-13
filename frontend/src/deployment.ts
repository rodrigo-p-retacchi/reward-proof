import type { AttributionVersion, LpEvent, SettingsDeployment } from "reward-proof-off-chain";

export type AttributionManifest = {
  lpUnit: string;
  fromSlot: number;
  toSlot: number;
  budget: bigint;
  attributionVersion?: AttributionVersion;
  minRewardPerLeaf?: bigint;
  includeTransfers?: boolean;
  events?: LpEvent[];
};

export type QuorumInfo = { threshold: number; signers: string[] };

export type CampaignEntry = {
  label: string;
  campaignId: string;
  attribution: AttributionManifest;
  quorum?: QuorumInfo;
};

export type EvidenceKind = "create" | "publish" | "claim" | "dispute" | "refund";

/** A real preprod transaction that shows one step of the protocol. */
export type EvidenceTx = {
  kind: EvidenceKind;
  label: string;
  campaignId: string;
  txHash: string;
  /** Shard UTxOs the transaction created or closed, when it touches shards. */
  shards?: number;
};

export type ScriptSet = {
  policyId: string;
  address: string;
  receiptPolicyId: string;
  rewardAddress?: string;
};

export type PreprodDeployment = {
  campaignId: string;
  settings: SettingsDeployment;
  attribution: AttributionManifest;
  quorum?: QuorumInfo;
  scripts?: {
    legacy: ScriptSet;
    sharded: ScriptSet;
  };
  campaigns?: CampaignEntry[];
  evidence?: EvidenceTx[];
};

export const DEPLOYMENT_PATH = "deployments/preprod.json";

const HEX_56 = /^[0-9a-fA-F]{56}$/;

function fail(detail: string): never {
  throw new Error(`${DEPLOYMENT_PATH}: ${detail}`);
}

function record(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(`${where} must be an object.`);
  return value as Record<string, unknown>;
}

function slot(value: unknown, where: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    fail(`${where} must be a non-negative integer.`);
  }
  return value;
}

function bigintString(value: unknown, where: string): bigint {
  if (typeof value !== "string" || !/^\d+$/.test(value)) fail(`${where} must be a string of digits.`);
  return BigInt(value);
}

function holders(value: unknown, where: string): LpEvent["mints"] {
  if (!Array.isArray(value)) fail(`${where} must be a list.`);
  return value.map((item, i) => {
    const holder = record(item, `${where}[${i}]`);
    if (typeof holder.pkh !== "string" || !HEX_56.test(holder.pkh)) fail(`${where}[${i}].pkh must be 56 hex characters.`);
    if (typeof holder.skh !== "string" || !HEX_56.test(holder.skh)) fail(`${where}[${i}].skh must be 56 hex characters.`);
    return { pkh: holder.pkh, skh: holder.skh, qty: bigintString(holder.qty, `${where}[${i}].qty`) };
  });
}

function events(value: unknown): LpEvent[] {
  if (!Array.isArray(value)) fail("attribution.events must be a list.");
  return value.map((item, i) => {
    const where = `attribution.events[${i}]`;
    const event = record(item, where);
    if (typeof event.txHash !== "string" || !/^[0-9a-fA-F]{64}$/.test(event.txHash)) {
      fail(`${where}.txHash must be 64 hex characters.`);
    }
    return {
      txHash: event.txHash,
      slot: slot(event.slot, `${where}.slot`),
      mints: holders(event.mints, `${where}.mints`),
      burns: holders(event.burns, `${where}.burns`),
      ...(event.transfersOut === undefined ? {} : { transfersOut: holders(event.transfersOut, `${where}.transfersOut`) }),
      ...(event.transfersIn === undefined ? {} : { transfersIn: holders(event.transfersIn, `${where}.transfersIn`) }),
    };
  });
}

function attribution(value: unknown): AttributionManifest {
  const manifest = record(value, "attribution");
  if (typeof manifest.lpUnit !== "string" || manifest.lpUnit === "") fail("attribution.lpUnit must be a non-empty string.");
  const fromSlot = slot(manifest.fromSlot, "attribution.fromSlot");
  const toSlot = slot(manifest.toSlot, "attribution.toSlot");
  if (toSlot < fromSlot) fail("attribution.toSlot must not be before attribution.fromSlot.");
  if (manifest.includeTransfers !== undefined && typeof manifest.includeTransfers !== "boolean") {
    fail("attribution.includeTransfers must be a boolean.");
  }
  if (manifest.attributionVersion !== undefined && manifest.attributionVersion !== 1 && manifest.attributionVersion !== 2) {
    fail("attribution.attributionVersion must be 1 or 2.");
  }
  return {
    lpUnit: manifest.lpUnit,
    fromSlot,
    toSlot,
    budget: bigintString(manifest.budget, "attribution.budget"),
    attributionVersion: manifest.attributionVersion ?? 1,
    ...(manifest.minRewardPerLeaf === undefined ? {} : { minRewardPerLeaf: bigintString(manifest.minRewardPerLeaf, "attribution.minRewardPerLeaf") }),
    ...(manifest.includeTransfers === undefined ? {} : { includeTransfers: manifest.includeTransfers }),
    ...(manifest.events === undefined ? {} : { events: events(manifest.events) }),
  };
}

function quorum(value: unknown): QuorumInfo {
  const info = record(value, "quorum");
  if (!Array.isArray(info.signers) || !info.signers.every((s) => typeof s === "string" && HEX_56.test(s))) {
    fail("quorum.signers must be a list of 56 hex characters.");
  }
  const threshold = info.threshold;
  if (typeof threshold !== "number" || !Number.isInteger(threshold) || threshold < 1 || threshold > info.signers.length) {
    fail("quorum.threshold must be between 1 and the number of signers.");
  }
  if (new Set(info.signers).size !== info.signers.length) fail("quorum.signers must be distinct.");
  return { threshold, signers: info.signers as string[] };
}

function settings(value: unknown): SettingsDeployment {
  const info = record(value, "settings");
  const seed = record(info.seedUtxo, "settings.seedUtxo");
  if (typeof seed.txHash !== "string" || !/^[0-9a-fA-F]{64}$/.test(seed.txHash)) fail("settings.seedUtxo.txHash must be 64 hex characters.");
  if (typeof seed.outputIndex !== "number" || !Number.isInteger(seed.outputIndex) || seed.outputIndex < 0) {
    fail("settings.seedUtxo.outputIndex must be a non-negative integer.");
  }
  if (typeof info.authKeyHash !== "string" || !HEX_56.test(info.authKeyHash)) fail("settings.authKeyHash must be 56 hex characters.");
  if (typeof info.applyDelay !== "number" || !Number.isInteger(info.applyDelay) || info.applyDelay < 0) {
    fail("settings.applyDelay must be a non-negative integer.");
  }
  return info as unknown as SettingsDeployment;
}

function campaignEntries(value: unknown): CampaignEntry[] {
  if (!Array.isArray(value)) fail("campaigns must be a list.");
  return value.map((item, i) => {
    const where = `campaigns[${i}]`;
    const entry = record(item, where);
    if (typeof entry.label !== "string" || entry.label.trim() === "") fail(`${where}.label must be a non-empty string.`);
    if (typeof entry.campaignId !== "string" || !/^[0-9a-fA-F]{64}$/.test(entry.campaignId)) {
      fail(`${where}.campaignId must be 64 hex characters.`);
    }
    return {
      label: entry.label,
      campaignId: entry.campaignId,
      attribution: attribution(entry.attribution),
      ...(entry.quorum === undefined ? {} : { quorum: quorum(entry.quorum) }),
    };
  });
}

export function selectCampaignEntry(deployment: PreprodDeployment, campaignId: string | null): PreprodDeployment {
  if (!campaignId || !deployment.campaigns) return deployment;
  const entry = deployment.campaigns.find((item) => item.campaignId === campaignId);
  if (!entry) return deployment;
  return {
    ...deployment,
    campaignId: entry.campaignId,
    attribution: entry.attribution,
    quorum: entry.quorum ?? deployment.quorum,
  };
}

function scriptSet(value: unknown, where: string): ScriptSet {
  const info = record(value, where);
  if (typeof info.policyId !== "string" || !HEX_56.test(info.policyId)) fail(`${where}.policyId must be 56 hex characters.`);
  if (typeof info.address !== "string" || info.address.trim() === "") fail(`${where}.address must be a non-empty string.`);
  if (typeof info.receiptPolicyId !== "string" || !HEX_56.test(info.receiptPolicyId)) {
    fail(`${where}.receiptPolicyId must be 56 hex characters.`);
  }
  if (info.rewardAddress !== undefined && (typeof info.rewardAddress !== "string" || info.rewardAddress.trim() === "")) {
    fail(`${where}.rewardAddress must be a non-empty string.`);
  }
  return {
    policyId: info.policyId,
    address: info.address,
    receiptPolicyId: info.receiptPolicyId,
    ...(info.rewardAddress === undefined ? {} : { rewardAddress: info.rewardAddress }),
  };
}

const EVIDENCE_KINDS: EvidenceKind[] = ["create", "publish", "claim", "dispute", "refund"];

function evidenceList(value: unknown): EvidenceTx[] {
  if (!Array.isArray(value)) fail("evidence must be a list.");
  return value.map((item, i) => {
    const where = `evidence[${i}]`;
    const entry = record(item, where);
    if (!EVIDENCE_KINDS.includes(entry.kind as EvidenceKind)) fail(`${where}.kind must be one of ${EVIDENCE_KINDS.join(", ")}.`);
    if (typeof entry.label !== "string" || !entry.label.trim()) fail(`${where}.label must be a non-empty string.`);
    if (typeof entry.campaignId !== "string" || !/^[0-9a-fA-F]{64}$/.test(entry.campaignId)) fail(`${where}.campaignId must be 64 hex characters.`);
    if (typeof entry.txHash !== "string" || !/^[0-9a-fA-F]{64}$/.test(entry.txHash)) fail(`${where}.txHash must be 64 hex characters.`);
    if (entry.shards !== undefined && (typeof entry.shards !== "number" || !Number.isInteger(entry.shards) || entry.shards < 1)) {
      fail(`${where}.shards must be a positive integer.`);
    }
    return {
      ...(entry.shards === undefined ? {} : { shards: entry.shards as number }),
      kind: entry.kind as EvidenceKind,
      label: entry.label,
      campaignId: entry.campaignId.toLowerCase(),
      txHash: entry.txHash.toLowerCase(),
    };
  });
}

export function parseDeployment(value: unknown): PreprodDeployment {
  const root = record(value, "the file");
  if (typeof root.campaignId !== "string" || !/^[0-9a-fA-F]{64}$/.test(root.campaignId)) {
    fail("campaignId must be 64 hex characters.");
  }
  const scriptsObj = root.scripts === undefined ? undefined : record(root.scripts, "scripts");
  return {
    campaignId: root.campaignId,
    settings: settings(root.settings),
    attribution: attribution(root.attribution),
    ...(root.quorum === undefined ? {} : { quorum: quorum(root.quorum) }),
    ...(scriptsObj === undefined
      ? {}
      : {
          scripts: {
            legacy: scriptSet(scriptsObj.legacy, "scripts.legacy"),
            sharded: scriptSet(scriptsObj.sharded, "scripts.sharded"),
          },
        }),
    ...(root.campaigns === undefined ? {} : { campaigns: campaignEntries(root.campaigns) }),
    ...(root.evidence === undefined ? {} : { evidence: evidenceList(root.evidence) }),
  };
}

export async function loadDeployment(fetchFn: typeof fetch = fetch): Promise<PreprodDeployment> {
  let response: Response;
  try {
    response = await fetchFn(`/${DEPLOYMENT_PATH}`);
  } catch {
    throw new Error(`Could not load ${DEPLOYMENT_PATH}. Check that the dev server is running.`);
  }
  if (!response.ok) {
    throw new Error(`${DEPLOYMENT_PATH} was not found. Create it with campaignId, settings and attribution.`);
  }
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new Error(`${DEPLOYMENT_PATH} is not valid JSON.`);
  }
  return parseDeployment(json);
}
