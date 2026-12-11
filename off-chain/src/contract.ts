import {
  type IFetcher,
  type ISubmitter,
  type UTxO,
} from "@meshsdk/core";

import { bundledBlueprint } from "./blueprint.generated.js";

export const LANGUAGE_VERSION = "V3" as const;

export type Blueprint = {
  validators: { title: string; compiledCode: string; [key: string]: unknown }[];
  [key: string]: unknown;
};

export type CampaignValidators = {
  mint: string;
  spend: string;
  receipt: string;
  quorum: string;
};

export type SettingsRef = {
  policyId: string;
  tokenName: string;
  address: string;
};

export function findValidator(blueprint: Blueprint, suffix: string): string {
  const validator = blueprint.validators.find(
    (v) => v.title === suffix || v.title.endsWith(`.${suffix}`),
  );
  if (!validator) {
    const known = blueprint.validators.map((v) => v.title).join(", ");
    throw new Error(
      `Validator "${suffix}" not found in blueprint. Available: ${known}`,
    );
  }
  return validator.compiledCode;
}

export function getCampaignValidators(blueprint: Blueprint): CampaignValidators {
  return {
    mint: findValidator(blueprint, "campaign.mint"),
    spend: findValidator(blueprint, "campaign.spend"),
    receipt: findValidator(blueprint, "receipt.mint"),
    quorum: findValidator(blueprint, "quorum.withdraw"),
  };
}

export { bundledBlueprint };

export function hasBundledBlueprint(): boolean {
  return bundledBlueprint !== null;
}

export function getBundledValidators(): CampaignValidators {
  if (bundledBlueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Build the on-chain component " +
        "(its `just build` writes ../blueprint/plutus.json), then run the " +
        "off-chain `just build`.",
    );
  }
  return getCampaignValidators(bundledBlueprint);
}

export type CampaignProvider = IFetcher & ISubmitter;

export async function findSettingsUtxo(
  fetcher: IFetcher,
  settings: SettingsRef,
): Promise<UTxO | undefined> {
  const utxos = await fetcher.fetchAddressUTxOs(
    settings.address,
    settings.policyId + settings.tokenName,
  );
  return utxos.find((u) => u.output.plutusData !== undefined);
}
