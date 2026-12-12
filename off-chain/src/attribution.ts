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

export type AttributionOptions = { budget: bigint; fromSlot: number; toSlot: number };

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
};

type Position = {
  pkh: string;
  skh: string;
  minted: bigint;
  burned: bigint;
  transferredOut: bigint;
  transferredIn: bigint;
};

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function attributeBreakdown(events: LpEvent[], options: AttributionOptions): AttributionEntry[] {
  const { budget, fromSlot, toSlot } = options;
  if (budget < 0n) {
    throw new RangeError("budget must not be negative");
  }

  const positions = new Map<string, Position>();
  const record = (holder: Holder, field: "minted" | "burned" | "transferredOut" | "transferredIn"): void => {
    if (holder.qty < 0n) {
      throw new RangeError("qty must not be negative");
    }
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
    for (const holder of event.mints) {
      record(holder, "minted");
    }
    for (const holder of event.burns) {
      record(holder, "burned");
    }
    for (const holder of event.transfersOut ?? []) {
      record(holder, "transferredOut");
    }
    for (const holder of event.transfersIn ?? []) {
      record(holder, "transferredIn");
    }
  }

  const raw = [...positions.values()].map((p) => {
    const signed = p.minted - p.burned - p.transferredOut;
    return { ...p, net: signed > 0n ? signed : 0n };
  });
  const total = raw.reduce((sum, p) => sum + p.net, 0n);

  return raw
    .map((p) => {
      const amount = total > 0n && p.net > 0n ? (budget * p.net) / total : 0n;
      return { ...p, amount, eligible: amount > 0n };
    })
    .sort((a, b) => Number(b.eligible) - Number(a.eligible) || compare(a.pkh, b.pkh) || compare(a.skh, b.skh));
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
