import {
  ForgeScript,
  type BuiltTx,
  mint,
  type NetworkInput,
  output,
  resolveScriptHash,
  stringToHex,
  TxBuilder,
  type TxWallet,
} from "@meshsdk/core";

import type { CampaignProvider } from "./contract.js";

export const LP_ASSET_NAME = "LPDEMO";
const MIN_LOVELACE = 2_000_000n;

export type LpInput = {
  provider: CampaignProvider;
  network: NetworkInput;
  wallet: TxWallet;
};

export type LpToken = { script: string; policyId: string; unit: string };

export function lpToken(minterAddress: string): LpToken {
  const script = ForgeScript.withOneSignature(minterAddress);
  const policyId = resolveScriptHash(script);
  return { script, policyId, unit: policyId + stringToHex(LP_ASSET_NAME) };
}

export class LpDemo {
  private readonly builder: TxBuilder;

  constructor(private readonly input: LpInput) {
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
  }

  async token(): Promise<LpToken> {
    return lpToken(await this.input.wallet.getChangeAddress());
  }

  async mint(holders: { address: string; qty: bigint }[]): Promise<BuiltTx> {
    const token = await this.token();
    const total = holders.reduce((sum, h) => sum + h.qty, 0n);
    return this.builder.build(
      [
        mint.native({ script: token.script, assets: { [stringToHex(LP_ASSET_NAME)]: total } }),
        ...holders.map((h) =>
          output({ address: h.address, value: { lovelace: MIN_LOVELACE, [token.unit]: h.qty } }),
        ),
      ],
      { payer: this.input.wallet },
    );
  }

  async send(address: string, qty: bigint): Promise<BuiltTx> {
    const token = await this.token();
    return this.builder.build(
      [output({ address, value: { lovelace: MIN_LOVELACE, [token.unit]: qty } })],
      { payer: this.input.wallet },
    );
  }

  async burn(qty: bigint): Promise<BuiltTx> {
    const token = await this.token();
    return this.builder.build(
      [mint.native({ script: token.script, assets: { [stringToHex(LP_ASSET_NAME)]: -qty } })],
      { payer: this.input.wallet },
    );
  }
}
