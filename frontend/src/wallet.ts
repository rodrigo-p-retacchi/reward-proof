import { BrowserWallet, deserializeAddress } from "@meshsdk/core";

export type WalletOption = { id: string; name: string; icon: string };

export async function listWallets(): Promise<WalletOption[]> {
  const wallets = await BrowserWallet.getAvailableWallets();
  return wallets.map(({ id, name, icon }) => ({ id, name, icon }));
}

export function paymentKeyHash(address: string): string | null {
  try {
    return deserializeAddress(address).pubKeyHash || null;
  } catch {
    return null;
  }
}
