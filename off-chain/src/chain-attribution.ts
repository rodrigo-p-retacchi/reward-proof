import { deserializeAddress, type IFetcher } from "@meshsdk/core";

import type { Holder, LpEvent } from "./attribution.js";

const NO_STAKE = "00".repeat(28);
const PAGE_SIZE = 100;

type HistoryRow = { tx_hash: string; action: "minted" | "burned"; amount: string };
type AssetTxRow = { tx_hash: string };
type TxAmount = { unit: string; quantity: string };
type TxIo = { address: string; amount: TxAmount[] };
type TxUtxos = { inputs: TxIo[]; outputs: TxIo[] };

export type FetchLpEventsOptions = { includeTransfers?: boolean };

export function identityOf(address: string): { pkh: string; skh: string } | null {
  let parts: ReturnType<typeof deserializeAddress>;
  try {
    parts = deserializeAddress(address);
  } catch {
    return null;
  }
  if (!parts.pubKeyHash) return null;
  if (parts.stakeScriptCredentialHash) {
    throw new Error(`${address} has a script stake credential; a reward leaf can only hold a key stake credential`);
  }
  return { pkh: parts.pubKeyHash, skh: parts.stakeCredentialHash || NO_STAKE };
}

function netByHolder(utxos: TxUtxos, unit: string, allowScripts = false): Map<string, Holder> {
  const nets = new Map<string, Holder>();
  const add = (io: TxIo, sign: bigint) => {
    const qty = io.amount
      .filter((a) => a.unit === unit)
      .reduce((sum, a) => sum + BigInt(a.quantity), 0n);
    if (qty === 0n) return;
    const identity = identityOf(io.address);
    if (identity === null) {
      if (allowScripts) return;
      throw new Error(`${unit} moved through a script address in a mint or burn tx`);
    }
    const key = `${identity.pkh}:${identity.skh}`;
    const held = nets.get(key) ?? { ...identity, qty: 0n };
    held.qty += sign * qty;
    nets.set(key, held);
  };
  for (const output of utxos.outputs) add(output, 1n);
  for (const input of utxos.inputs) add(input, -1n);
  return nets;
}

const absolute = (value: bigint): bigint => (value < 0n ? -value : value);

async function historyOf(fetcher: IFetcher, unit: string): Promise<HistoryRow[]> {
  const rows: HistoryRow[] = [];
  for (let page = 1; ; page++) {
    const batch: HistoryRow[] = await fetcher.get(
      `assets/${unit}/history?order=asc&count=${PAGE_SIZE}&page=${page}`,
    );
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) return rows;
  }
}

async function transactionsOf(fetcher: IFetcher, unit: string): Promise<AssetTxRow[]> {
  const rows: AssetTxRow[] = [];
  for (let page = 1; ; page++) {
    const batch: AssetTxRow[] = await fetcher.get(
      `assets/${unit}/transactions?order=asc&count=${PAGE_SIZE}&page=${page}`,
    );
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) return rows;
  }
}

export function transferEventFromNets(
  txHash: string,
  slot: number,
  nets: Map<string, Holder>,
): LpEvent | null {
  const transfersOut = [...nets.values()]
    .filter((h) => h.qty < 0n)
    .map((h) => ({ ...h, qty: -h.qty }));
  if (transfersOut.length === 0) return null;
  return { txHash, slot, mints: [], burns: [], transfersOut };
}

export function eventFromNets(
  txHash: string,
  slot: number,
  action: HistoryRow["action"],
  amount: bigint,
  nets: Map<string, Holder>,
): LpEvent {
  const holders = [...nets.values()];
  if (action === "minted") {
    const mints = holders.filter((h) => h.qty > 0n);
    const total = mints.reduce((sum, h) => sum + h.qty, 0n);
    if (total !== amount) throw new Error(`mint tx ${txHash} moves other LP tokens; unsupported`);
    return { txHash, slot, mints, burns: [] };
  }
  const burns = holders.filter((h) => h.qty < 0n).map((h) => ({ ...h, qty: -h.qty }));
  const total = burns.reduce((sum, h) => sum + h.qty, 0n);
  if (total !== amount) throw new Error(`burn tx ${txHash} moves other LP tokens; unsupported`);
  return { txHash, slot, mints: [], burns };
}

export async function fetchLpEvents(
  fetcher: IFetcher,
  lpUnit: string,
  options: FetchLpEventsOptions = {},
): Promise<LpEvent[]> {
  const includeTransfers = options.includeTransfers ?? true;
  const history = await historyOf(fetcher, lpUnit);
  if (!includeTransfers) {
    const events: LpEvent[] = [];
    for (const row of history) {
      const tx = await fetcher.get(`txs/${row.tx_hash}`);
      const utxos: TxUtxos = await fetcher.get(`txs/${row.tx_hash}/utxos`);
      events.push(
        eventFromNets(row.tx_hash, Number(tx.slot), row.action, absolute(BigInt(row.amount)), netByHolder(utxos, lpUnit)),
      );
    }
    return events;
  }

  const byHash = new Map<string, HistoryRow>();
  for (const row of history) {
    byHash.set(row.tx_hash, row);
  }
  const seen = new Set<string>();
  const txHashes: string[] = [];
  for (const row of await transactionsOf(fetcher, lpUnit)) {
    if (!seen.has(row.tx_hash)) {
      seen.add(row.tx_hash);
      txHashes.push(row.tx_hash);
    }
  }
  for (const row of history) {
    if (!seen.has(row.tx_hash)) {
      seen.add(row.tx_hash);
      txHashes.push(row.tx_hash);
    }
  }

  const events: LpEvent[] = [];
  for (const txHash of txHashes) {
    const tx = await fetcher.get(`txs/${txHash}`);
    const utxos: TxUtxos = await fetcher.get(`txs/${txHash}/utxos`);
    const row = byHash.get(txHash);
    if (row !== undefined) {
      events.push(
        eventFromNets(txHash, Number(tx.slot), row.action, absolute(BigInt(row.amount)), netByHolder(utxos, lpUnit)),
      );
    } else {
      const transfer = transferEventFromNets(txHash, Number(tx.slot), netByHolder(utxos, lpUnit, true));
      if (transfer !== null) events.push(transfer);
    }
  }
  return events;
}
