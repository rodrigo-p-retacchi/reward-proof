import type { Campaign, RewardRow } from "./client.js";
import { MockCampaignClient, demoCampaign } from "./client.mock.js";
import { addressOf } from "./overview.js";

/**
 * A simulated chain for the browser end-to-end suite. It is only loaded when the dev
 * server runs with VITE_MOCK_CHAIN=1, so the shipped app never contains it.
 *
 * URL parameters pick the situation:
 *   e2e-phase  funded | proposed | vetoed        (default proposed)
 *   e2e-at     dispute | claims | expired        (default claims)
 *   e2e-role   holder | stranger | sponsor       (default holder)
 *   e2e-latency  milliseconds for every call     (default 300)
 *   e2e-fail   reject | network | slow           makes the first claim fail that way
 */
const PUBLISHED = Date.UTC(2026, 11, 13, 12, 0, 0);
const DISPUTE_END = PUBLISHED + 10 * 60_000;
const DEADLINE = PUBLISHED + 9 * 86_400_000;

const PKHS = ["10".repeat(28), "11".repeat(28), "12".repeat(28), "13".repeat(28), "14".repeat(28)];
export const E2E_HOLDER = 3;

function rows(): RewardRow[] {
  return PKHS.map((pkh, index) => ({
    index,
    address: addressOf({ pkh, skh: "00".repeat(28) }, 0),
    pkh,
    skh: "00".repeat(28),
    amount: BigInt(4_000_000 + index * 1_000_000),
    claimed: false,
  }));
}

export function e2eClient(search: string): { client: MockCampaignClient; now: () => number } {
  const params = new URLSearchParams(search);
  const phase = (params.get("e2e-phase") ?? "proposed") as Campaign["phase"];
  const at = params.get("e2e-at") ?? "claims";
  const role = params.get("e2e-role") ?? "holder";
  const latencyMs = Number(params.get("e2e-latency") ?? 300);

  const start = at === "dispute" ? PUBLISHED + 60_000 : at === "expired" ? DEADLINE + 60_000 : DISPUTE_END + 60_000;
  const opened = Date.now();
  const now = () => start + (Date.now() - opened);

  // In a published split one holder has already claimed; before that, nobody can have.
  const all = rows().map((row) => ({ ...row, claimed: phase === "proposed" && row.index === 0 }));
  const holder = all[E2E_HOLDER]!;
  const sponsor = role === "sponsor" ? holder.pkh : "aa".repeat(28);
  const proposed = phase === "proposed";
  const base = demoCampaign(PUBLISHED);
  const campaign: Campaign = {
    ...base,
    sponsor,
    phase,
    balance: all.filter((row) => !row.claimed).reduce((sum, row) => sum + row.amount, 0n),
    root: proposed ? base.root : null,
    disputeEnd: proposed ? DISPUTE_END : null,
    claimDeadline: DEADLINE,
    vetoes: phase === "vetoed" ? 1 : 0,
    maxVetoes: 2,
  };
  const address = role === "stranger" ? addressOf({ pkh: "ee".repeat(28), skh: "00".repeat(28) }, 0) : holder.address;
  const client = new MockCampaignClient({
    campaign,
    rows: all,
    rewardFor: (who) => {
      const row = all.find((item) => item.address === who);
      return row && !row.claimed ? { index: row.index, amount: row.amount } : null;
    },
    connector: async () => address,
    now,
    latencyMs,
  });
  const fail = params.get("e2e-fail");
  if (fail) {
    const claim = client.claim.bind(client);
    let failed = false;
    client.claim = async () => {
      if (failed) return claim();
      failed = true;
      if (fail === "reject") throw Object.assign(new Error("user declined to sign the transaction"), { code: 2 });
      if (fail === "network") throw new TypeError("Failed to fetch");
      await new Promise((resolve) => setTimeout(resolve, 8_000));
      return claim();
    };
  }
  return { client, now };
}
