export type Holder = { pkh: string; skh: string; qty: bigint };

export type LpEvent = {
  txHash: string;
  slot: number;
  mints: Holder[];
  burns: Holder[];
  transfersOut?: Holder[];
  transfersIn?: Holder[];
};

export type Leaf = { index: number; pkh: string; skh: string; amount: bigint };

export type AttributionVersion = 1 | 2;

export type AttributionOptions = {
  budget: bigint;
  fromSlot: number;
  toSlot: number;
  version?: AttributionVersion;
  minRewardPerLeaf?: bigint;
};

export const DEFAULT_MIN_REWARD_PER_LEAF = 2_000_000n;

export type AttributionEntry = {
  pkh: string;
  skh: string;
  minted: bigint;
  burned: bigint;
  transferredOut: bigint;
  transferredIn: bigint;
  net: bigint;
  amount: bigint;
  eligible: boolean;
  folded?: boolean;
  weight?: bigint;
  slotsHeld?: bigint;
};

type Position = {
  pkh: string;
  skh: string;
  minted: bigint;
  burned: bigint;
  transferredOut: bigint;
  transferredIn: bigint;
};

type SlotPosition = Position & {
  deltas: Map<number, bigint>;
};

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function clampZero(value: bigint): bigint {
  return value > 0n ? value : 0n;
}

function assertNonNegative(qty: bigint, label: string): void {
  if (qty < 0n) {
    throw new RangeError(`${label} must not be negative`);
  }
}

function allocateWeighted<T extends { weight: bigint }>(
  items: T[],
  budget: bigint,
  minReward: bigint,
): { amounts: Map<T, bigint>; totalWeight: bigint } {
  const amounts = new Map<T, bigint>();
  if (budget === 0n) {
    return { amounts, totalWeight: 0n };
  }
  const threshold = minReward > 1n ? minReward : 1n;
  let active = items.filter((item) => item.weight > 0n);
  let totalWeight = 0n;

  while (active.length > 0) {
    totalWeight = active.reduce((sum, item) => sum + item.weight, 0n);
    if (totalWeight === 0n) {
      active = [];
      break;
    }
    let minWeight = active[0]!.weight;
    for (const item of active) {
      if (item.weight < minWeight) minWeight = item.weight;
    }
    const smallest = (budget * minWeight) / totalWeight;
    if (minReward === 0n || smallest >= threshold) break;
    active = active.filter((item) => item.weight !== minWeight);
  }

  totalWeight = active.reduce((sum, item) => sum + item.weight, 0n);
  for (const item of active) {
    amounts.set(item, totalWeight > 0n ? (budget * item.weight) / totalWeight : 0n);
  }
  return { amounts, totalWeight };
}

function breakdownV1(events: LpEvent[], options: AttributionOptions): AttributionEntry[] {
  const { budget, fromSlot, toSlot } = options;
  const positions = new Map<string, Position>();
  const record = (holder: Holder, field: "minted" | "burned" | "transferredOut" | "transferredIn"): void => {
    assertNonNegative(holder.qty, "qty");
    const key = `${holder.pkh}:${holder.skh}`;
    const position = positions.get(key) ?? {
      pkh: holder.pkh,
      skh: holder.skh,
      minted: 0n,
      burned: 0n,
      transferredOut: 0n,
      transferredIn: 0n,
    };
    position[field] += holder.qty;
    positions.set(key, position);
  };

  for (const event of events) {
    if (event.slot < fromSlot || event.slot > toSlot) {
      continue;
    }
    for (const holder of event.mints) record(holder, "minted");
    for (const holder of event.burns) record(holder, "burned");
    for (const holder of event.transfersOut ?? []) record(holder, "transferredOut");
    for (const holder of event.transfersIn ?? []) record(holder, "transferredIn");
  }

  const minReward = options.minRewardPerLeaf ?? 0n;
  assertNonNegative(minReward, "minRewardPerLeaf");

  const raw = [...positions.values()].map((p) => ({
    ...p,
    net: clampZero(p.minted - p.burned - p.transferredOut),
  }));

  if (minReward > 0n) {
    const weighted = raw.map((p) => ({ ...p, weight: p.net }));
    const { amounts } = allocateWeighted(weighted, budget, minReward);
    return weighted
      .map((p) => {
        const amount = amounts.get(p) ?? 0n;
        const { weight: _w, ...rest } = p;
        return {
          ...rest,
          amount,
          eligible: amount > 0n,
          ...(p.net > 0n && amount === 0n ? { folded: true } : {}),
        };
      })
      .sort((a, b) => Number(b.eligible) - Number(a.eligible) || compare(a.pkh, b.pkh) || compare(a.skh, b.skh));
  }

  const total = raw.reduce((sum, p) => sum + p.net, 0n);

  return raw
    .map((p) => {
      const amount = total > 0n && p.net > 0n ? (budget * p.net) / total : 0n;
      return { ...p, amount, eligible: amount > 0n };
    })
    .sort((a, b) => Number(b.eligible) - Number(a.eligible) || compare(a.pkh, b.pkh) || compare(a.skh, b.skh));
}

function breakdownV2(events: LpEvent[], options: AttributionOptions): AttributionEntry[] {
  const { budget, fromSlot, toSlot } = options;
  const minReward = options.minRewardPerLeaf ?? 0n;
  assertNonNegative(minReward, "minRewardPerLeaf");
  if (toSlot < fromSlot) return [];

  const positions = new Map<string, SlotPosition>();
  const ensure = (holder: Holder): SlotPosition => {
    assertNonNegative(holder.qty, "qty");
    const key = `${holder.pkh}:${holder.skh}`;
    let position = positions.get(key);
    if (!position) {
      position = {
        pkh: holder.pkh,
        skh: holder.skh,
        minted: 0n,
        burned: 0n,
        transferredOut: 0n,
        transferredIn: 0n,
        deltas: new Map<number, bigint>(),
      };
      positions.set(key, position);
    }
    return position;
  };
  const addDelta = (position: SlotPosition, slot: number, delta: bigint): void => {
    position.deltas.set(slot, (position.deltas.get(slot) ?? 0n) + delta);
  };

  for (const event of events) {
    if (event.slot > toSlot) continue;
    for (const holder of event.mints) {
      const pos = ensure(holder);
      pos.minted += holder.qty;
      addDelta(pos, event.slot, holder.qty);
    }
    for (const holder of event.burns) {
      const pos = ensure(holder);
      pos.burned += holder.qty;
      addDelta(pos, event.slot, -holder.qty);
    }
    for (const holder of event.transfersOut ?? []) {
      const pos = ensure(holder);
      pos.transferredOut += holder.qty;
      addDelta(pos, event.slot, -holder.qty);
    }
    for (const holder of event.transfersIn ?? []) {
      const pos = ensure(holder);
      pos.transferredIn += holder.qty;
    }
  }

  const start = BigInt(fromSlot);
  const endExclusive = BigInt(toSlot) + 1n;

  const computed = [...positions.values()].map((pos) => {
    const slots = [...pos.deltas.keys()].sort((a, b) => a - b);
    let balance = 0n;
    let cursor = start;
    let weight = 0n;
    let slotsHeld = 0n;

    for (const slot of slots) {
      const delta = pos.deltas.get(slot) ?? 0n;
      if (slot < fromSlot) {
        balance = clampZero(balance + delta);
        continue;
      }
      const at = BigInt(slot);
      const dt = at - cursor;
      if (balance > 0n && dt > 0n) {
        weight += balance * dt;
        slotsHeld += dt;
      }
      balance = clampZero(balance + delta);
      cursor = at;
    }

    const tail = endExclusive - cursor;
    if (balance > 0n && tail > 0n) {
      weight += balance * tail;
      slotsHeld += tail;
    }

    return {
      pkh: pos.pkh,
      skh: pos.skh,
      minted: pos.minted,
      burned: pos.burned,
      transferredOut: pos.transferredOut,
      transferredIn: pos.transferredIn,
      net: balance,
      weight,
      slotsHeld,
    };
  });

  const { amounts } = allocateWeighted(computed, budget, minReward);

  return computed
    .map((entry) => {
      const amount = amounts.get(entry) ?? 0n;
      return {
        ...entry,
        amount,
        eligible: amount > 0n,
        ...(minReward > 0n && entry.weight > 0n && amount === 0n ? { folded: true } : {}),
      };
    })
    .sort((a, b) => Number(b.eligible) - Number(a.eligible) || compare(a.pkh, b.pkh) || compare(a.skh, b.skh));
}

export function attributeBreakdown(events: LpEvent[], options: AttributionOptions): AttributionEntry[] {
  assertNonNegative(options.budget, "budget");
  const version = options.version ?? 1;
  if (version === 1) return breakdownV1(events, options);
  if (version === 2) return breakdownV2(events, options);
  throw new RangeError(`Unsupported attribution version: ${String(version)}`);
}

export function attribute(events: LpEvent[], options: AttributionOptions): Leaf[] {
  return attributeBreakdown(events, options)
    .filter((entry) => entry.eligible)
    .map((entry, index) => ({
      index,
      pkh: entry.pkh,
      skh: entry.skh,
      amount: entry.amount,
    }));
}
