import { BrowserWallet, deserializeAddress } from "@meshsdk/core";

export type WalletOption = { id: string; name: string; icon: string };

export async function listWallets(): Promise<WalletOption[]> {
  const wallets = await BrowserWallet.getAvailableWallets();
  return wallets.map(({ id, name, icon }) => ({ id, name, icon }));
}

export function walletIcon(icon: string): string {
  return /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(icon) ? icon : "";
}

export function addressKeys(address: string): { pkh: string; skh: string } | null {
  try {
    const parts = deserializeAddress(address);
    if (!parts.pubKeyHash) return null;
    return { pkh: parts.pubKeyHash, skh: parts.stakeCredentialHash || parts.stakeScriptCredentialHash || "00".repeat(28) };
  } catch {
    return null;
  }
}

export function paymentKeyHash(address: string): string | null {
  try {
    return deserializeAddress(address).pubKeyHash || null;
  } catch {
    return null;
  }
}
