import { blake2b } from "@noble/hashes/blake2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

const KEY_HASH_HEX = /^[0-9a-f]{56}$/;

function readSigners(txCbor: string, witnesses: boolean): string[] {
  const hex = txCbor.trim().toLowerCase();
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/.test(hex)) return [];
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  let pos = 0;

  const readUint = (info: number): number => {
    if (info < 24) return info;
    if (info > 27) throw new Error("Invalid CBOR length");
    const len = 1 << (info - 24);
    if (pos + len > bytes.length) throw new Error("Truncated CBOR");
    let value = 0n;
    for (let i = 0; i < len; i++) value = (value << 8n) | BigInt(bytes[pos++]!);
    return Number(value);
  };

  const read = (): unknown => {
    if (pos >= bytes.length) throw new Error("Unexpected end of CBOR");
    const head = bytes[pos++]!;
    const major = head >> 5;
    const info = head & 31;
    if (major === 0) return readUint(info);
    if (major === 1) return -1 - readUint(info);
    if (major === 2) {
      if (info === 31) {
        const parts: string[] = [];
        while (pos < bytes.length && bytes[pos] !== 0xff) parts.push(String(read()));
        if (pos >= bytes.length) throw new Error("Unterminated byte string");
        pos++;
        return parts.join("");
      }
      const len = readUint(info);
      if (pos + len > bytes.length) throw new Error("Truncated byte string");
      let out = "";
      for (let i = 0; i < len; i++) out += bytes[pos++]!.toString(16).padStart(2, "0");
      return out;
    }
    if (major === 3) {
      if (info === 31) {
        while (pos < bytes.length && bytes[pos] !== 0xff) read();
        if (pos >= bytes.length) throw new Error("Unterminated text string");
        pos++;
        return "";
      }
      const len = readUint(info);
      if (pos + len > bytes.length) throw new Error("Truncated text string");
      pos += len;
      return "";
    }
    if (major === 4) {
      const items: unknown[] = [];
      if (info === 31) {
        while (pos < bytes.length && bytes[pos] !== 0xff) items.push(read());
        if (pos >= bytes.length) throw new Error("Unterminated array");
        pos++;
      } else {
        const len = readUint(info);
        for (let i = 0; i < len; i++) items.push(read());
      }
      return items;
    }
    if (major === 5) {
      const map = new Map<unknown, unknown>();
      if (info === 31) {
        while (pos < bytes.length && bytes[pos] !== 0xff) map.set(read(), read());
        if (pos >= bytes.length) throw new Error("Unterminated map");
        pos++;
      } else {
        const len = readUint(info);
        for (let i = 0; i < len; i++) map.set(read(), read());
      }
      return map;
    }
    if (major === 6) {
      readUint(info);
      return read();
    }
    if (info === 24) pos += 1;
    else if (info === 25) pos += 2;
    else if (info === 26) pos += 4;
    else if (info === 27) pos += 8;
    return null;
  };

  try {
    const decoded = read();
    if (!Array.isArray(decoded) || !(decoded[0] instanceof Map)) return [];
    if (witnesses) {
      const keys = decoded[1] instanceof Map ? decoded[1].get(0) : undefined;
      if (!Array.isArray(keys)) return [];
      return keys.flatMap(pair => Array.isArray(pair) && /^[0-9a-f]{64}$/.test(pair[0]) && /^[0-9a-f]{128}$/.test(pair[1])
        ? [bytesToHex(blake2b(hexToBytes(pair[0]), { dkLen: 28 }))] : []);
    }
    const signers = decoded[0].get(14);
    if (!Array.isArray(signers)) return [];
    return signers.filter((item): item is string => typeof item === "string" && KEY_HASH_HEX.test(item));
  } catch {
    return [];
  }
}

export const requiredSignersFromTxCbor = (hex: string) => readSigners(hex, false);
export const witnessSignersFromTxCbor = (hex: string) => readSigners(hex, true);
