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

function textOf(value: unknown): string {
  if (value instanceof Error) return value.message;
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return "";
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** The error's message followed by every cause under it, so the ledger's own reason is not lost. */
export function failureText(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current !== undefined && current !== null; depth++) {
    const text = textOf(current).trim();
    if (text && !parts.some((part) => part.includes(text))) parts.push(text);
    const next = current instanceof Error ? current.cause : (current as { cause?: unknown }).cause;
    if (next === undefined && typeof current === "object") {
      const extra = (current as { info?: unknown; data?: unknown }).info ?? (current as { data?: unknown }).data;
      const extraText = textOf(extra).trim();
      if (extraText && !parts.some((part) => part.includes(extraText))) parts.push(extraText);
    }
    current = next;
  }
  return parts.join(" Ledger reason: ");
}

export function isPermanentFailure(error: unknown): boolean {
  return PERMANENT.test(failureText(error));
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
  const reason = failureText(failure);
  throw new Error(`Transaction ${built.txHash} was not accepted. ${reason}`);
}
