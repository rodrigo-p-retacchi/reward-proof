import type { WalletOption } from "./wallet.js";

const KEY = "reward-proof.wallet";

export function rememberWallet(storage: Pick<Storage, "setItem">, walletId: string): void {
  try {
    storage.setItem(KEY, walletId);
  } catch {
    return;
  }
}

export function recalledWallet(storage: Pick<Storage, "getItem">): string | null {
  try {
    return storage.getItem(KEY);
  } catch {
    return null;
  }
}

export function forgetWallet(storage: Pick<Storage, "removeItem">): void {
  try {
    storage.removeItem(KEY);
  } catch {
    return;
  }
}

export async function findWallet(
  walletId: string,
  list: () => Promise<WalletOption[]>,
  options: { attempts?: number; delayMs?: number } = {},
): Promise<WalletOption | null> {
  const attempts = options.attempts ?? 10;
  const delayMs = options.delayMs ?? 300;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const found = (await list()).find((wallet) => wallet.id === walletId);
    if (found) return found;
    if (attempt < attempts - 1) await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return null;
}
