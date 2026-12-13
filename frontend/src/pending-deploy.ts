import type { QuorumInfo } from "./deployment.js";

export const PENDING_DEPLOYS_KEY = "reward-proof.pending-deploys";
export const MY_DEPLOYS_KEY = "reward-proof.my-deploys";

/** A campaign created from this browser. Kept after it is indexed, so the selector keeps showing it. */
export type MyDeploy = { campaignId: string; label: string };

export type PendingDeploy = {
  campaignId: string;
  txHash: string;
  label: string;
  budget: string;
  disputeSec: number;
  durationSec: number;
  maxVetoes: number;
  attributionVersion: 1 | 2;
  minRewardPerLeaf?: string;
  lpUnit: string;
  fromSlot: number;
  toSlot: number;
  quorum?: QuorumInfo;
  command: string;
  createdAt: number;
};

const HEX_64 = /^[0-9a-f]{64}$/i;

function shellQuote(value: string): string {
  return `"${value.replace(/(["\\$`])/g, "\\$1")}"`;
}

export function buildDeployCommand(opts: {
  attributionVersion: 1 | 2;
  budget: bigint | string;
  disputeSec: number;
  durationSec: number;
  maxVetoes?: number;
  minRewardPerLeaf?: bigint | string;
  label?: string;
  useQuorum?: boolean;
  lpUnit?: string;
  fromSlot?: number;
  toSlot?: number;
}): string {
  const parts = [
    "just deploy-campaign",
    String(opts.attributionVersion),
    opts.budget.toString(),
    String(opts.disputeSec),
    String(opts.durationSec),
  ];
  if (opts.label && opts.label.trim()) parts.push("--label", shellQuote(opts.label.trim()));
  if (opts.minRewardPerLeaf !== undefined) parts.push("--min-reward", opts.minRewardPerLeaf.toString());
  if (opts.maxVetoes !== undefined && opts.maxVetoes !== 2) parts.push("--max-vetoes", String(opts.maxVetoes));
  if (opts.useQuorum) parts.push("--quorum");
  if (opts.lpUnit && opts.lpUnit.trim()) parts.push("--lp-unit", opts.lpUnit.trim());
  if (opts.fromSlot !== undefined && opts.fromSlot !== 0) parts.push("--from-slot", String(opts.fromSlot));
  if (opts.toSlot !== undefined) parts.push("--to-slot", String(opts.toSlot));
  return parts.join(" ");
}

function isPendingRecord(value: unknown): value is PendingDeploy {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.campaignId === "string" &&
    HEX_64.test(item.campaignId) &&
    typeof item.txHash === "string" &&
    HEX_64.test(item.txHash) &&
    typeof item.label === "string" &&
    typeof item.budget === "string" &&
    /^\d+$/.test(item.budget) &&
    typeof item.disputeSec === "number" &&
    typeof item.durationSec === "number" &&
    typeof item.maxVetoes === "number" &&
    (item.attributionVersion === 1 || item.attributionVersion === 2) &&
    typeof item.lpUnit === "string" &&
    typeof item.fromSlot === "number" &&
    typeof item.toSlot === "number" &&
    typeof item.command === "string" &&
    typeof item.createdAt === "number"
  );
}

export function loadPendingDeploys(storage: Pick<Storage, "getItem"> = localStorage): PendingDeploy[] {
  try {
    const raw = storage.getItem(PENDING_DEPLOYS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isPendingRecord);
  } catch {
    return [];
  }
}

export function loadMyDeploys(storage: Pick<Storage, "getItem"> = localStorage): MyDeploy[] {
  try {
    const raw = storage.getItem(MY_DEPLOYS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is MyDeploy =>
        typeof item === "object" && item !== null && typeof item.campaignId === "string" && HEX_64.test(item.campaignId) && typeof item.label === "string",
    );
  } catch {
    return [];
  }
}

function rememberMyDeploy(record: MyDeploy, storage: Pick<Storage, "getItem" | "setItem">): void {
  const others = loadMyDeploys(storage).filter((item) => item.campaignId.toLowerCase() !== record.campaignId.toLowerCase());
  try {
    storage.setItem(MY_DEPLOYS_KEY, JSON.stringify([...others, { campaignId: record.campaignId, label: record.label }]));
  } catch {
    // Ignore storage quota errors.
  }
}

export function savePendingDeploy(record: PendingDeploy, storage: Pick<Storage, "getItem" | "setItem"> = localStorage): PendingDeploy[] {
  rememberMyDeploy(record, storage);
  const existing = loadPendingDeploys(storage).filter((item) => item.campaignId.toLowerCase() !== record.campaignId.toLowerCase());
  const next = [...existing, record];
  try {
    storage.setItem(PENDING_DEPLOYS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors.
  }
  return next;
}

export function pruneIndexedDeploys(
  indexedIds: ReadonlySet<string>,
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> = localStorage,
): PendingDeploy[] {
  const normalized = new Set([...indexedIds].map((id) => id.toLowerCase()));
  const current = loadPendingDeploys(storage);
  const remaining = current.filter((item) => !normalized.has(item.campaignId.toLowerCase()));
  if (remaining.length !== current.length) {
    try {
      if (remaining.length === 0) storage.removeItem(PENDING_DEPLOYS_KEY);
      else storage.setItem(PENDING_DEPLOYS_KEY, JSON.stringify(remaining));
    } catch {
      // Ignore storage errors.
    }
  }
  return remaining;
}
