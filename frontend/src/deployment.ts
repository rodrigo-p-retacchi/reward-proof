import type { LpEvent, SettingsDeployment } from "reward-proof-off-chain";

export type AttributionManifest = {
  lpUnit: string;
  fromSlot: number;
  toSlot: number;
  budget: bigint;
  includeTransfers?: boolean;
  events?: LpEvent[];
};

export type QuorumInfo = { threshold: number; signers: string[] };

export type PreprodDeployment = {
  campaignId: string;
  settings: SettingsDeployment;
  attribution: AttributionManifest;
  quorum?: QuorumInfo;
};

export const DEPLOYMENT_PATH = "deployments/preprod.json";

const HEX_56 = /^[0-9a-fA-F]{56}$/;

function fail(detail: string): never {
  throw new Error(`${DEPLOYMENT_PATH}: ${detail}`);
}

function record(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(`${where} must be an object.`);
  return value as Record<string, unknown>;
}

function slot(value: unknown, where: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    fail(`${where} must be a non-negative integer.`);
  }
  return value;
}

function bigintString(value: unknown, where: string): bigint {
  if (typeof value !== "string" || !/^\d+$/.test(value)) fail(`${where} must be a string of digits.`);
  return BigInt(value);
}

function holders(value: unknown, where: string): LpEvent["mints"] {
  if (!Array.isArray(value)) fail(`${where} must be a list.`);
  return value.map((item, i) => {
    const holder = record(item, `${where}[${i}]`);
    if (typeof holder.pkh !== "string" || !HEX_56.test(holder.pkh)) fail(`${where}[${i}].pkh must be 56 hex characters.`);
    if (typeof holder.skh !== "string" || !HEX_56.test(holder.skh)) fail(`${where}[${i}].skh must be 56 hex characters.`);
    return { pkh: holder.pkh, skh: holder.skh, qty: bigintString(holder.qty, `${where}[${i}].qty`) };
  });
}

function events(value: unknown): LpEvent[] {
  if (!Array.isArray(value)) fail("attribution.events must be a list.");
  return value.map((item, i) => {
    const where = `attribution.events[${i}]`;
    const event = record(item, where);
    if (typeof event.txHash !== "string" || !/^[0-9a-fA-F]{64}$/.test(event.txHash)) {
      fail(`${where}.txHash must be 64 hex characters.`);
    }
    return {
      txHash: event.txHash,
      slot: slot(event.slot, `${where}.slot`),
      mints: holders(event.mints, `${where}.mints`),
      burns: holders(event.burns, `${where}.burns`),
      ...(event.transfersOut === undefined ? {} : { transfersOut: holders(event.transfersOut, `${where}.transfersOut`) }),
    };
  });
}

function attribution(value: unknown): AttributionManifest {
  const manifest = record(value, "attribution");
  if (typeof manifest.lpUnit !== "string" || manifest.lpUnit === "") fail("attribution.lpUnit must be a non-empty string.");
  const fromSlot = slot(manifest.fromSlot, "attribution.fromSlot");
  const toSlot = slot(manifest.toSlot, "attribution.toSlot");
  if (toSlot < fromSlot) fail("attribution.toSlot must not be before attribution.fromSlot.");
  if (manifest.includeTransfers !== undefined && typeof manifest.includeTransfers !== "boolean") {
    fail("attribution.includeTransfers must be a boolean.");
  }
  return {
    lpUnit: manifest.lpUnit,
    fromSlot,
    toSlot,
    budget: bigintString(manifest.budget, "attribution.budget"),
    ...(manifest.includeTransfers === undefined ? {} : { includeTransfers: manifest.includeTransfers }),
    ...(manifest.events === undefined ? {} : { events: events(manifest.events) }),
  };
}

function quorum(value: unknown): QuorumInfo {
  const info = record(value, "quorum");
  if (!Array.isArray(info.signers) || !info.signers.every((s) => typeof s === "string" && HEX_56.test(s))) {
    fail("quorum.signers must be a list of 56 hex characters.");
  }
  const threshold = info.threshold;
  if (typeof threshold !== "number" || !Number.isInteger(threshold) || threshold < 1 || threshold > info.signers.length) {
    fail("quorum.threshold must be between 1 and the number of signers.");
  }
  if (new Set(info.signers).size !== info.signers.length) fail("quorum.signers must be distinct.");
  return { threshold, signers: info.signers as string[] };
}

function settings(value: unknown): SettingsDeployment {
  const info = record(value, "settings");
  const seed = record(info.seedUtxo, "settings.seedUtxo");
  if (typeof seed.txHash !== "string" || !/^[0-9a-fA-F]{64}$/.test(seed.txHash)) fail("settings.seedUtxo.txHash must be 64 hex characters.");
  if (typeof seed.outputIndex !== "number" || !Number.isInteger(seed.outputIndex) || seed.outputIndex < 0) {
    fail("settings.seedUtxo.outputIndex must be a non-negative integer.");
  }
  if (typeof info.authKeyHash !== "string" || !HEX_56.test(info.authKeyHash)) fail("settings.authKeyHash must be 56 hex characters.");
  if (typeof info.applyDelay !== "number" || !Number.isInteger(info.applyDelay) || info.applyDelay < 0) {
    fail("settings.applyDelay must be a non-negative integer.");
  }
  return info as unknown as SettingsDeployment;
}

export function parseDeployment(value: unknown): PreprodDeployment {
  const root = record(value, "the file");
  if (typeof root.campaignId !== "string" || !/^[0-9a-fA-F]{64}$/.test(root.campaignId)) {
    fail("campaignId must be 64 hex characters.");
  }
  return {
    campaignId: root.campaignId,
    settings: settings(root.settings),
    attribution: attribution(root.attribution),
    ...(root.quorum === undefined ? {} : { quorum: quorum(root.quorum) }),
  };
}

export async function loadDeployment(fetchFn: typeof fetch = fetch): Promise<PreprodDeployment> {
  let response: Response;
  try {
    response = await fetchFn(`/${DEPLOYMENT_PATH}`);
  } catch {
    throw new Error(`Could not load ${DEPLOYMENT_PATH}. Check that the dev server is running.`);
  }
  if (!response.ok) {
    throw new Error(`${DEPLOYMENT_PATH} was not found. Create it with campaignId, settings and attribution.`);
  }
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new Error(`${DEPLOYMENT_PATH} is not valid JSON.`);
  }
  return parseDeployment(json);
}
