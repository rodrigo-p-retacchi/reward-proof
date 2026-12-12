export type Holder = { pkh: string; skh: string; qty: bigint };

export type LpEvent = {
  txHash: string;
  slot: number;
  mints: Holder[];
  burns: Holder[];
  transfersOut?: Holder[];
};

export type Leaf = { index: number; pkh: string; skh: string; amount: bigint };

export type AttributionOptions = { budget: bigint; fromSlot: number; toSlot: number };

type Position = { pkh: string; skh: string; net: bigint };

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function attribute(events: LpEvent[], options: AttributionOptions): Leaf[] {
  const { budget, fromSlot, toSlot } = options;
  if (budget < 0n) {
    throw new RangeError("budget must not be negative");
  }

  const positions = new Map<string, Position>();
  const apply = (holder: Holder, sign: bigint): void => {
    if (holder.qty < 0n) {
      throw new RangeError("qty must not be negative");
    }
    const key = `${holder.pkh}:${holder.skh}`;
    const position = positions.get(key) ?? { pkh: holder.pkh, skh: holder.skh, net: 0n };
    position.net += sign * holder.qty;
    positions.set(key, position);
  };

  for (const event of events) {
    if (event.slot < fromSlot || event.slot > toSlot) {
      continue;
    }
    for (const holder of event.mints) {
      apply(holder, 1n);
    }
    for (const holder of event.burns) {
      apply(holder, -1n);
    }
    for (const holder of event.transfersOut ?? []) {
      apply(holder, -1n);
    }
  }

  const eligible = [...positions.values()].filter((position) => position.net > 0n);
  const total = eligible.reduce((sum, position) => sum + position.net, 0n);
  if (total === 0n) {
    return [];
  }

  return eligible
    .map((position) => ({
      pkh: position.pkh,
      skh: position.skh,
      amount: (budget * position.net) / total,
    }))
    .filter((leaf) => leaf.amount > 0n)
    .sort((a, b) => compare(a.pkh, b.pkh) || compare(a.skh, b.skh))
    .map((leaf, index) => ({ index, ...leaf }));
}
