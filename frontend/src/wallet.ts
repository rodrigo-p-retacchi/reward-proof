export type WalletOption = { id: string; name: string; icon: string };

const ALPHABET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
const NO_STAKE = "00".repeat(28);

function polymod(values: number[]): number {
  let chk = 1;
  for (const v of values) {
    const b = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) {
      if ((b >>> i) & 1) chk ^= GEN[i]!;
    }
  }
  return chk;
}

function hrpExpand(hrp: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) >>> 5);
  out.push(0);
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) & 31);
  return out;
}

function decodeBech32(input: string): Uint8Array | null {
  const lower = input.toLowerCase();
  if (input !== lower && input !== input.toUpperCase()) return null;
  const sep = lower.lastIndexOf("1");
  if (sep < 1 || sep + 7 > lower.length) return null;
  const hrp = lower.slice(0, sep);
  const words: number[] = [];
  for (let i = sep + 1; i < lower.length; i++) {
    const idx = ALPHABET.indexOf(lower[i]!);
    if (idx < 0) return null;
    words.push(idx);
  }
  if (polymod([...hrpExpand(hrp), ...words]) !== 1) return null;
  const payload = words.slice(0, -6);
  const bytes: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const w of payload) {
    acc = (acc << 5) | w;
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      bytes.push((acc >>> bits) & 0xff);
    }
  }
  if (bits >= 5 || ((acc << (8 - bits)) & 0xff) !== 0) return null;
  return new Uint8Array(bytes);
}

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

type InjectedWallet = { name?: unknown; icon?: unknown; enable?: unknown; isEnabled?: unknown };

export async function listWallets(): Promise<WalletOption[]> {
  const cardano = (globalThis as { cardano?: Record<string, InjectedWallet> }).cardano;
  if (!cardano || typeof cardano !== "object") return [];
  const wallets: WalletOption[] = [];
  for (const [id, api] of Object.entries(cardano)) {
    if (api && typeof api === "object" && typeof api.enable === "function" && typeof api.name === "string") {
      wallets.push({ id, name: api.name, icon: typeof api.icon === "string" ? api.icon : "" });
    }
  }
  return wallets;
}

export async function isWalletEnabled(walletId: string, timeoutMs = 5_000): Promise<boolean> {
  const cardano = (globalThis as { cardano?: Record<string, InjectedWallet> }).cardano;
  const api = cardano?.[walletId];
  if (!api || typeof api !== "object" || typeof api.isEnabled !== "function") return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const check = Promise.resolve((api.isEnabled as () => Promise<unknown>)()).then(Boolean);
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    return await Promise.race([check, timeout]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function walletDisplayName(walletId: string): string {
  const cardano = (globalThis as { cardano?: Record<string, InjectedWallet> }).cardano;
  const name = cardano?.[walletId]?.name;
  if (typeof name === "string" && name.trim()) return name.trim();
  return walletId ? walletId[0]!.toUpperCase() + walletId.slice(1) : "The wallet";
}

export function walletIcon(icon: string): string {
  return /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(icon) ? icon : "";
}

export function addressKeys(address: string): { pkh: string; skh: string } | null {
  const raw = decodeBech32(address);
  if (!raw || raw.length < 29) return null;
  const type = raw[0]! >>> 4;
  if (type === 0 || type === 2) {
    if (raw.length !== 57) return null;
    return { pkh: toHex(raw.subarray(1, 29)), skh: toHex(raw.subarray(29, 57)) };
  }
  if (type === 6) {
    if (raw.length !== 29) return null;
    return { pkh: toHex(raw.subarray(1, 29)), skh: NO_STAKE };
  }
  return null;
}

export function paymentKeyHash(address: string): string | null {
  return addressKeys(address)?.pkh ?? null;
}
