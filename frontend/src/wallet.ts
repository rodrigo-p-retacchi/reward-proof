import { BrowserWallet } from "@meshsdk/core";

export const DEMO_WALLET_ID = "demo";
const PREPROD_NETWORK_ID = 0;

export type WalletOption = { id: string; name: string; icon: string };

export async function listWallets(): Promise<WalletOption[]> {
  const wallets = await BrowserWallet.getAvailableWallets();
  return wallets.map(({ id, name, icon }) => ({ id, name, icon }));
}

export async function connectWallet(walletId: string): Promise<string> {
  if (walletId === DEMO_WALLET_ID) {
    return "addr_test1qrdemo0000000000000000000000000000000000000000000000000000";
  }
  const wallet = await BrowserWallet.enable(walletId);
  if ((await wallet.getNetworkId()) !== PREPROD_NETWORK_ID) {
    throw new Error("The wallet is not on a test network. Switch it to preprod and connect again.");
  }
  return wallet.getChangeAddress();
}
