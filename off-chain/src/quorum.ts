import {
  applyParamsToScript,
  certificate,
  guard,
  networkConfig,
  resolveScriptHash,
  serializeRewardAddress,
  TxBuilder,
  type BuiltTx,
  type NetworkInput,
  type PartEntry,
  type TxWallet,
} from "@meshsdk/core";
import { authorizationParts, type Credential } from "@contracts-library/meshjs";

import { getBundledValidators, LANGUAGE_VERSION, type CampaignProvider } from "./contract.js";

export type QuorumTerms = { signers: string[]; threshold: number };

export type QuorumScript = {
  terms: QuorumTerms;
  scriptCbor: string;
  scriptHash: string;
  credential: Credential;
  rewardAddress: string;
};

export type QuorumApproval = { quorum: QuorumScript; approvers: string[] };

const KEY_HASH_HEX = /^[0-9a-f]{56}$/;

export function checkTerms(terms: QuorumTerms): void {
  const { signers, threshold } = terms;
  if (!signers.every((signer) => KEY_HASH_HEX.test(signer))) {
    throw new Error("Every quorum signer must be a 28-byte key hash in lowercase hex.");
  }
  if (new Set(signers).size !== signers.length) throw new Error("The quorum signers must be distinct.");
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > signers.length) {
    throw new Error(`The threshold must be between 1 and ${signers.length}.`);
  }
}

export function quorumScript(terms: QuorumTerms, network: NetworkInput, code?: string): QuorumScript {
  checkTerms(terms);
  const scriptCbor = applyParamsToScript(code ?? getBundledValidators().quorum, [terms.signers, terms.threshold]);
  const scriptHash = resolveScriptHash(scriptCbor, LANGUAGE_VERSION);
  const networkId = networkConfig(network).networkId === 1 ? 1 : 0;
  return {
    terms,
    scriptCbor,
    scriptHash,
    credential: { kind: "script", hash: scriptHash },
    rewardAddress: serializeRewardAddress(scriptHash, true, networkId),
  };
}

export function quorumParts(operator: Credential, approval: QuorumApproval): PartEntry[] {
  const { quorum, approvers } = approval;
  if (operator.kind !== "script" || operator.hash !== quorum.scriptHash) {
    throw new Error("This quorum is not the operator of the campaign.");
  }
  if (new Set(approvers).size !== approvers.length) throw new Error("The approvers must be distinct.");
  if (!approvers.every((approver) => quorum.terms.signers.includes(approver))) {
    throw new Error("Every approver must be one of the quorum signers.");
  }
  if (approvers.length < quorum.terms.threshold) {
    throw new Error(`The quorum needs ${quorum.terms.threshold} approvals and got ${approvers.length}.`);
  }
  return [
    ...authorizationParts(quorum.credential, { scriptCbor: quorum.scriptCbor }),
    ...approvers.map((keyHash) => guard.pubKey({ keyHash })),
  ];
}

export async function isQuorumRegistered(provider: CampaignProvider, quorum: QuorumScript): Promise<boolean> {
  try {
    const account = await provider.fetchAccountInfo(quorum.rewardAddress);
    return account.active;
  } catch {
    return false;
  }
}

export async function registerQuorum(
  input: { provider: CampaignProvider; network: NetworkInput; wallet: TxWallet },
  quorum: QuorumScript,
): Promise<BuiltTx> {
  const builder = new TxBuilder({ network: input.network, provider: input.provider });
  return builder.build([certificate.legacyStakeRegistration({ stake: quorum.rewardAddress })], {
    payer: input.wallet,
  });
}
