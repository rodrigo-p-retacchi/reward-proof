import { BrowserWallet } from "@meshsdk/core";

export const enableWallet = (id: string) => BrowserWallet.enable(id);
