import { defineConfig } from "vite";

// Node-side run: no browser polyfills, so the off-chain env loader can read its files.
export default defineConfig({
  resolve: { dedupe: ["@meshsdk/core", "@meshsdk/transaction", "@meshsdk/core-cst", "@meshsdk/common"] },
});
