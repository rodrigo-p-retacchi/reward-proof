export type Submittable = { txHash: string; submit(): Promise<unknown> };

export type TxLookup = { fetchUTxOs(txHash: string): Promise<unknown[]> };

export type SubmitOptions = {
  attempts?: number;
  confirmMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const PERMANENT =
  /ScriptFailure|PlutusFailure|ValidationTagMismatch|MissingScriptWitnesses|ExtraneousScriptWitnesses|MissingVKeyWitnesses|ValueNotConserved|OutsideValidityInterval|FeeTooSmall|OutputTooSmall|MaxTxSizeUTxO|ExUnitsTooBig|InsufficientCollateral/;

export function isPermanentFailure(error: unknown): boolean {
  const text = error instanceof Error ? error.message : typeof error === "string" ? error : JSON.stringify(error ?? "");
  return PERMANENT.test(text);
}

export async function isOnChain(lookup: TxLookup, txHash: string): Promise<boolean> {
  try {
    return (await lookup.fetchUTxOs(txHash)).length > 0;
  } catch {
    return false;
  }
}

async function landsWithin(lookup: TxLookup, txHash: string, confirmMs: number, pollMs: number, sleep: (ms: number) => Promise<void>): Promise<boolean> {
  for (let waited = 0; waited < confirmMs; waited += pollMs) {
    await sleep(pollMs);
    if (await isOnChain(lookup, txHash)) return true;
  }
  return false;
}

export async function submitOnce(built: Submittable, lookup: TxLookup, options: SubmitOptions = {}): Promise<string> {
  const attempts = options.attempts ?? 3;
  const confirmMs = options.confirmMs ?? 60_000;
  const pollMs = options.pollMs ?? 3_000;
  const sleep = options.sleep ?? pause;
  let failure: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (await isOnChain(lookup, built.txHash)) return built.txHash;
    try {
      await built.submit();
      return built.txHash;
    } catch (error) {
      failure = error;
      if (isPermanentFailure(error)) break;
      if (await landsWithin(lookup, built.txHash, confirmMs, pollMs, sleep)) return built.txHash;
    }
  }
  if (await isOnChain(lookup, built.txHash)) return built.txHash;
  const reason = failure instanceof Error ? failure.message : String(failure);
  throw new Error(`Transaction ${built.txHash} was not accepted. ${reason}`);
}
