import { describe, expect, it } from "vitest";

import { attribute, attributeBreakdown, type Holder, type LpEvent } from "./attribution.js";

const NO_STAKE = "0".repeat(56);
const A = "a".repeat(56);
const B = "b".repeat(56);
const C = "c".repeat(56);
const STAKE = "5".repeat(56);

const holder = (pkh: string, qty: bigint, skh: string = NO_STAKE): Holder => ({ pkh, skh, qty });

let counter = 0;
const event = (slot: number, mints: Holder[], burns: Holder[] = [], transfersOut?: Holder[]): LpEvent => ({
  txHash: (counter++).toString(16).padStart(64, "0"),
  slot,
  mints,
  burns,
  ...(transfersOut === undefined ? {} : { transfersOut }),
});

const slots = { fromSlot: 100, toSlot: 200 };

describe("attribute", () => {
  it("gives the whole budget to a single minter", () => {
    const leaves = attribute([event(150, [holder(A, 10n)])], { budget: 1000n, ...slots });
    expect(leaves).toEqual([{ index: 0, pkh: A, skh: NO_STAKE, amount: 1000n }]);
  });

  it("splits the budget in proportion to minted LP", () => {
    const leaves = attribute([event(120, [holder(A, 30n), holder(B, 10n)])], {
      budget: 1000n,
      ...slots,
    });
    expect(leaves).toEqual([
      { index: 0, pkh: A, skh: NO_STAKE, amount: 750n },
      { index: 1, pkh: B, skh: NO_STAKE, amount: 250n },
    ]);
  });

  it("treats the same payment key with different stake keys as different holders", () => {
    const leaves = attribute([event(150, [holder(A, 1n), holder(A, 1n, STAKE)])], {
      budget: 10n,
      ...slots,
    });
    expect(leaves).toEqual([
      { index: 0, pkh: A, skh: NO_STAKE, amount: 5n },
      { index: 1, pkh: A, skh: STAKE, amount: 5n },
    ]);
  });

  it("returns nothing when events only carry transfers", () => {
    const leaves = attribute([event(150, []), event(160, [], [])], { budget: 1000n, ...slots });
    expect(leaves).toEqual([]);
  });

  it("subtracts burned LP from the holder", () => {
    const leaves = attribute(
      [event(110, [holder(A, 10n), holder(B, 10n)]), event(120, [], [holder(A, 5n)])],
      { budget: 300n, ...slots },
    );
    expect(leaves).toEqual([
      { index: 0, pkh: A, skh: NO_STAKE, amount: 100n },
      { index: 1, pkh: B, skh: NO_STAKE, amount: 200n },
    ]);
  });

  it("clamps a burn larger than the mint to zero on the final total", () => {
    const leaves = attribute(
      [
        event(110, [holder(A, 5n), holder(B, 10n)]),
        event(120, [], [holder(A, 8n)]),
        event(130, [holder(A, 1n)]),
      ],
      { budget: 1000n, ...slots },
    );
    expect(leaves).toEqual([{ index: 0, pkh: B, skh: NO_STAKE, amount: 1000n }]);
  });

  it("clamps the final total, not each event", () => {
    const leaves = attribute(
      [event(110, [], [holder(A, 5n)]), event(120, [holder(A, 8n), holder(B, 3n)])],
      { budget: 600n, ...slots },
    );
    expect(leaves).toEqual([
      { index: 0, pkh: A, skh: NO_STAKE, amount: 300n },
      { index: 1, pkh: B, skh: NO_STAKE, amount: 300n },
    ]);
  });

  it("counts events on both slot limits and ignores those outside", () => {
    const leaves = attribute(
      [
        event(99, [holder(C, 100n)]),
        event(100, [holder(A, 1n)]),
        event(200, [holder(B, 1n)]),
        event(201, [holder(C, 100n)]),
        event(150, [], [holder(A, 0n)]),
      ],
      { budget: 10n, ...slots },
    );
    expect(leaves.map((leaf) => leaf.pkh)).toEqual([A, B]);
    expect(leaves.map((leaf) => leaf.amount)).toEqual([5n, 5n]);
  });

  it("ignores a burn outside the window", () => {
    const leaves = attribute([event(150, [holder(A, 10n)]), event(201, [], [holder(A, 10n)])], {
      budget: 7n,
      ...slots,
    });
    expect(leaves).toEqual([{ index: 0, pkh: A, skh: NO_STAKE, amount: 7n }]);
  });

  it("rounds each amount down and never exceeds the budget", () => {
    const leaves = attribute([event(150, [holder(A, 1n), holder(B, 1n), holder(C, 1n)])], {
      budget: 100n,
      ...slots,
    });
    expect(leaves.map((leaf) => leaf.amount)).toEqual([33n, 33n, 33n]);
    expect(leaves.reduce((sum, leaf) => sum + leaf.amount, 0n)).toBe(99n);
  });

  it("drops holders whose share rounds to zero and reindexes the rest", () => {
    const leaves = attribute([event(150, [holder(C, 1n), holder(B, 1000n)])], {
      budget: 100n,
      ...slots,
    });
    expect(leaves).toEqual([{ index: 0, pkh: B, skh: NO_STAKE, amount: 99n }]);
  });

  it("keeps exact precision above the safe integer range", () => {
    const big = 2n ** 80n;
    const leaves = attribute([event(150, [holder(A, big), holder(B, big * 2n)])], {
      budget: 3n * 10n ** 30n,
      ...slots,
    });
    expect(leaves.map((leaf) => leaf.amount)).toEqual([10n ** 30n, 2n * 10n ** 30n]);
  });

  it("returns an empty list with no events", () => {
    expect(attribute([], { budget: 1000n, ...slots })).toEqual([]);
  });

  it("returns an empty list when every holder burned everything", () => {
    const leaves = attribute([event(110, [holder(A, 5n)]), event(120, [], [holder(A, 5n)])], {
      budget: 1000n,
      ...slots,
    });
    expect(leaves).toEqual([]);
  });

  it("returns an empty list when the budget is zero", () => {
    expect(attribute([event(150, [holder(A, 5n)])], { budget: 0n, ...slots })).toEqual([]);
  });

  it("returns an empty list when the slot window is empty", () => {
    expect(
      attribute([event(150, [holder(A, 5n)])], { budget: 1000n, fromSlot: 200, toSlot: 100 }),
    ).toEqual([]);
  });

  it("does not depend on the order of the input events", () => {
    const events = [
      event(101, [holder(C, 7n), holder(A, 3n)]),
      event(110, [holder(B, 11n, STAKE)], [holder(C, 2n)]),
      event(130, [holder(A, 5n)], [holder(A, 1n)]),
      event(150, [], [holder(B, 20n, STAKE)]),
      event(170, [holder(B, 4n, STAKE), holder(B, 9n)]),
      event(250, [holder(C, 1000n)]),
    ];
    const options = { budget: 1_000_003n, ...slots };
    const expected = attribute(events, options);
    expect(expected.map((leaf) => leaf.index)).toEqual([0, 1, 2]);

    let seed = 42;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let round = 0; round < 50; round++) {
      const shuffled = [...events];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      expect(attribute(shuffled, options)).toEqual(expected);
    }
    expect(attribute([...events].reverse(), options)).toEqual(expected);
  });

  it("deducts outgoing transfers from the minter without crediting the recipient", () => {
    const leaves = attribute(
      [
        event(110, [holder(A, 600n), holder(C, 400n)]),
        event(120, [], [], [holder(A, 150n)]),
        event(130, [], [holder(C, 100n)]),
      ],
      { budget: 750n, ...slots },
    );
    expect(leaves).toEqual([
      { index: 0, pkh: A, skh: NO_STAKE, amount: 450n },
      { index: 1, pkh: C, skh: NO_STAKE, amount: 300n },
    ]);
  });

  it("blocks mint-transfer-burn cycling", () => {
    const leaves = attribute(
      [
        event(110, [holder(A, 100n), holder(B, 1000n)]),
        event(120, [], [], [holder(B, 1000n)]),
        event(130, [], [holder(C, 1000n)]),
      ],
      { budget: 500n, ...slots },
    );
    expect(leaves).toEqual([{ index: 0, pkh: A, skh: NO_STAKE, amount: 500n }]);
  });

  it("ignores outgoing transfers outside the slot window", () => {
    const leaves = attribute(
      [event(150, [holder(A, 10n)]), event(201, [], [], [holder(A, 10n)])],
      { budget: 7n, ...slots },
    );
    expect(leaves).toEqual([{ index: 0, pkh: A, skh: NO_STAKE, amount: 7n }]);
  });

  it("rejects negative quantities and budgets", () => {
    expect(() => attribute([event(150, [holder(A, -1n)])], { budget: 1n, ...slots })).toThrow(
      RangeError,
    );
    expect(() => attribute([event(150, [], [holder(A, -1n)])], { budget: 1n, ...slots })).toThrow(
      RangeError,
    );
    expect(() => attribute([event(150, [], [], [holder(A, -1n)])], { budget: 1n, ...slots })).toThrow(
      RangeError,
    );
    expect(() => attribute([], { budget: -1n, ...slots })).toThrow(RangeError);
  });

  it("reports minted, burned, transferred out, transferred in and net balances in attributeBreakdown", () => {
    const rows = attributeBreakdown(
      [
        event(110, [holder(A, 600n), holder(B, 1000n), holder(C, 400n)]),
        { txHash: "tx-120", slot: 120, mints: [], burns: [], transfersOut: [holder(A, 50n), holder(B, 1000n)], transfersIn: [holder(C, 50n)] },
        event(130, [], [holder(C, 100n)]),
      ],
      { budget: 850n, ...slots },
    );
    expect(rows).toEqual([
      { pkh: A, skh: NO_STAKE, minted: 600n, burned: 0n, transferredOut: 50n, transferredIn: 0n, net: 550n, amount: 550n, eligible: true },
      { pkh: C, skh: NO_STAKE, minted: 400n, burned: 100n, transferredOut: 0n, transferredIn: 50n, net: 300n, amount: 300n, eligible: true },
      { pkh: B, skh: NO_STAKE, minted: 1000n, burned: 0n, transferredOut: 1000n, transferredIn: 0n, net: 0n, amount: 0n, eligible: false },
    ]);
  });
});
