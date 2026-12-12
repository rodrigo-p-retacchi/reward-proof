import type { Campaign, CampaignClient, RewardRow } from "./client.js";
import { MockCampaignClient, demoCampaign } from "./client.mock.js";
import { mountDashboard, type Dashboard } from "./dashboard.js";
import { addressOf } from "./overview.js";

const FIXTURE_HOLDER = 3;
const FIXTURE_PKHS = ["10".repeat(28), "11".repeat(27) + "12", "12".repeat(28), "13".repeat(28), "14".repeat(28)];

function fixtureRows(): RewardRow[] {
  return FIXTURE_PKHS.map((pkh, index) => {
    const skh = index === FIXTURE_HOLDER ? "57".repeat(28) : "00".repeat(28);
    return { index, address: addressOf({ pkh, skh }, 0), pkh, skh, amount: 10_000_000n, claimed: false };
  });
}

export const PUBLISHED = 1_000_000;
export const DISPUTE_END = PUBLISHED + 60_000;
export const DEADLINE = PUBLISHED + 300_000;

export const TIMES = [
  PUBLISHED - 1,
  PUBLISHED,
  PUBLISHED + 30_000,
  DISPUTE_END - 1,
  DISPUTE_END,
  DISPUTE_END + 1,
  DEADLINE - 1,
  DEADLINE,
  DEADLINE + 1,
  DEADLINE * 1000,
] as const;

export const PHASES = ["funded", "proposed", "vetoed"] as const;
export const ROLES = ["sponsor-holder", "holder", "other-holder", "sponsor-only", "stranger", "disconnected"] as const;
export type Role = (typeof ROLES)[number];
export type PhaseName = (typeof PHASES)[number];

export type Shape = {
  vetoes: number;
  settled: boolean;
  unit: string;
  rows: "normal" | "none" | "huge" | "many" | "same-key";
};

export const SHAPES: Shape[] = [
  { vetoes: 0, settled: false, unit: "lovelace", rows: "normal" },
  { vetoes: 2, settled: false, unit: "lovelace", rows: "normal" },
  { vetoes: 0, settled: true, unit: "lovelace", rows: "normal" },
  { vetoes: 1, settled: false, unit: "ab".repeat(28) + "4c50", rows: "normal" },
  { vetoes: 0, settled: false, unit: "lovelace", rows: "none" },
  { vetoes: 0, settled: false, unit: "lovelace", rows: "huge" },
  { vetoes: 0, settled: false, unit: "lovelace", rows: "many" },
  { vetoes: 0, settled: false, unit: "lovelace", rows: "same-key" },
];

export const STRANGER = addressOf({ pkh: "aa".repeat(28), skh: "00".repeat(28) }, 0);

export type Probe = {
  client: CampaignClient;
  calls: Record<string, number>;
  inflight: Record<string, number>;
  peak: Record<string, number>;
  campaign: () => Campaign;
};

export type World = {
  probe: Probe;
  inner: MockCampaignClient;
  clock: { now: number };
  host: HTMLElement;
  rows: RewardRow[];
  address: string | null;
  initialBudget: bigint;
  mount: (walletId?: string) => Dashboard;
  stop: () => void;
};

function rowsFor(shape: Shape): RewardRow[] {
  const base = fixtureRows();
  if (shape.rows === "none") return [];
  if (shape.rows === "same-key") {
    return base.map((row) => {
      if (row.index !== FIXTURE_HOLDER) return row;
      const skh = "58".repeat(28);
      return { ...row, skh, address: addressOf({ pkh: row.pkh, skh }, 0) };
    });
  }
  if (shape.rows === "huge") return base.map((row, i) => ({ ...row, amount: (1n << 127n) + BigInt(i) }));
  if (shape.rows === "many") {
    return Array.from({ length: 200 }, (_, i) => {
      const source = base[i % base.length]!;
      return { ...source, index: i, amount: 1n + BigInt(i) };
    });
  }
  return base;
}

function wrap(inner: MockCampaignClient, campaign: () => Campaign): Probe {
  const calls: Record<string, number> = {};
  const inflight: Record<string, number> = {};
  const peak: Record<string, number> = {};
  const client = new Proxy(inner, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver);
      if (typeof value !== "function" || typeof key !== "string") return value;
      return (...args: unknown[]) => {
        calls[key] = (calls[key] ?? 0) + 1;
        inflight[key] = (inflight[key] ?? 0) + 1;
        peak[key] = Math.max(peak[key] ?? 0, inflight[key]!);
        const result = value.apply(target, args);
        if (result instanceof Promise) {
          return result.finally(() => {
            inflight[key] = inflight[key]! - 1;
          });
        }
        inflight[key] = inflight[key]! - 1;
        return result;
      };
    },
  }) as unknown as CampaignClient;
  return { client, calls, inflight, peak, campaign };
}

export function buildWorld(phase: PhaseName, role: Role, shape: Shape, time: number): World {
  const rows = rowsFor(shape);
  const holder = fixtureRows()[FIXTURE_HOLDER]!;
  const clock = { now: time };
  const total = rows.reduce((sum, row) => sum + row.amount, 0n);
  const sponsorPkh = role === "sponsor-holder" ? holder.pkh : role === "sponsor-only" ? "aa".repeat(28) : "00".repeat(28);
  const proposed = phase === "proposed";
  const base = demoCampaign(PUBLISHED);
  const campaign: Campaign = {
    ...base,
    sponsor: sponsorPkh,
    phase,
    rewardUnit: shape.unit,
    balance: shape.settled ? 0n : total === 0n ? 50_000_000n : total,
    root: proposed ? base.root : null,
    disputeEnd: proposed ? DISPUTE_END : null,
    claimDeadline: DEADLINE,
    vetoes: phase === "vetoed" ? Math.max(1, shape.vetoes) : shape.vetoes,
    maxVetoes: 2,
  };
  const claimedRows = shape.settled ? rows.map((row) => ({ ...row, claimed: true })) : rows;
  const address =
    role === "holder" || role === "sponsor-holder" ? holder.address : role === "other-holder" ? (rows[0]?.address ?? STRANGER) : STRANGER;
  const inner = new MockCampaignClient({
    campaign,
    rows: claimedRows,
    rewardFor: (who) => {
      const row = claimedRows.find((item) => item.address === who);
      return row && !row.claimed ? { index: row.index, amount: row.amount } : null;
    },
    connector: async () => address,
    now: () => clock.now,
  });
  const probe = wrap(inner, () => ({ ...campaign }));
  const host = document.createElement("div");
  document.body.append(host);
  let current: Dashboard | null = null;
  return {
    probe,
    inner,
    clock,
    host,
    rows: claimedRows,
    address: role === "disconnected" ? null : address,
    initialBudget: campaign.balance,
    mount: (walletId) => {
      host.replaceChildren();
      current = mountDashboard(host, { client: probe.client, now: () => clock.now, walletId });
      return current;
    },
    stop: () => {
      current?.stop();
      host.remove();
    },
  };
}

export async function settle(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

export function visible(node: HTMLElement): boolean {
  for (let current: HTMLElement | null = node; current; current = current.parentElement) {
    if (current.hidden) return false;
  }
  return true;
}

export function button(root: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll("button")].find((item) => item.textContent?.trim() === text);
}

export const BAD_TEXT = /undefined|NaN|\[object|Infinity|\bnull\b|-\d+\.\d+ ADA/;
