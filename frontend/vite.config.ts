import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type ProxyOptions } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

function blockfrostProjectId(): string | undefined {
  const fromProcess = process.env.BLOCKFROST_PROJECT_ID?.trim();
  if (fromProcess) return fromProcess;
  let text: string;
  try {
    text = readFileSync(fileURLToPath(new URL("../off-chain/.env", import.meta.url)), "utf8");
  } catch {
    return undefined;
  }
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?BLOCKFROST_PROJECT_ID\s*=\s*(.*?)\s*$/.exec(line);
    if (match) return match[1]!.replace(/^(['"])(.*)\1$/, "$2") || undefined;
  }
  return undefined;
}

const projectId = blockfrostProjectId();

const proxy: Record<string, ProxyOptions> = {
  "/blockfrost": {
    target: "https://cardano-preprod.blockfrost.io",
    changeOrigin: true,
    rewrite: (path) => path.replace(/^\/blockfrost/, "/api/v0"),
    headers: projectId ? { project_id: projectId } : {},
  },
};

export default defineConfig({
  plugins: [nodePolyfills()],
  server: { proxy },
  preview: { proxy },
});
