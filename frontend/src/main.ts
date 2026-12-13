import type { CampaignClient, TxStage } from "./client.js";
import { mountDashboard } from "./dashboard.js";
import { labHref, OVERVIEW_HREF, opensApp } from "./nav.js";

function createLazyClient(): CampaignClient {
  let instance: Promise<CampaignClient> | null = null;
  let progress: ((message: string) => void) | undefined;
  let stage: ((next: TxStage, detail?: string) => void) | undefined;
  let selected: string | null = null;

  const ready = (): Promise<CampaignClient> => {
    instance ??= new Promise<void>((resolve) => setTimeout(resolve, 0))
      .then(() => import("./client.chain.js"))
      .then(({ ChainCampaignClient }) => {
        const client = new ChainCampaignClient();
        if (progress) client.onProgress = progress;
        if (stage) client.onStage = stage;
        if (selected) client.selectCampaign(selected);
        return client;
      });
    return instance;
  };

  return {
    get onProgress() {
      return progress;
    },
    set onProgress(fn) {
      progress = fn;
      if (instance) void instance.then((client) => (client.onProgress = fn));
    },
    get onStage() {
      return stage;
    },
    set onStage(fn) {
      stage = fn;
      if (instance) void instance.then((client) => (client.onStage = fn));
    },
    connect: (walletId) => ready().then((c) => c.connect(walletId)),
    disconnect: () => {
      if (instance) void instance.then((c) => c.disconnect());
    },
    selectCampaign: (campaignId) => {
      selected = campaignId;
      if (instance) void instance.then((c) => c.selectCampaign?.(campaignId));
    },
    getCampaign: () => ready().then((c) => c.getCampaign()),
    getOverview: (onCampaign) => ready().then((c) => c.getOverview(onCampaign)),
    verifyClaim: (txHash) => ready().then((c) => c.verifyClaim(txHash)),
    getMyReward: () => ready().then((c) => c.getMyReward()),
    verifyRoot: () => ready().then((c) => c.verifyRoot()),
    publishRoot: ids => ready().then(c => c.publishRoot!(ids)),
    confirmPublish: (hash, update) => ready().then(c => c.confirmPublish!(hash, update)),
    confirmClaim: (hash, update) => ready().then(c => c.confirmClaim!(hash, update)),
    createCampaign: (input) => ready().then((c) => c.createCampaign!(input)),
    loadSeedDeployment: () => ready().then((c) => c.loadSeedDeployment!()),
    openDispute: (reason) => ready().then((c) => c.openDispute!(reason)),
    resolveDispute: (index, uphold, cosigners) => ready().then((c) => c.resolveDispute!(index, uphold, cosigners)),
    claim: () => ready().then((c) => c.claim()),
    veto: () => ready().then((c) => c.veto()),
    refund: () => ready().then((c) => c.refund()),
  };
}

const app = document.querySelector<HTMLElement>("#app")!;

function overviewLink(): HTMLAnchorElement {
  const link = document.createElement("a");
  link.href = OVERVIEW_HREF;
  link.className = "overview-link";
  link.textContent = "Overview";
  return link;
}

if (!opensApp(location.search)) {
  void Promise.all([import("./landing.js"), import("./deployment.js")]).then(([{ mountLanding }, { loadDeployment }]) =>
    mountLanding(app, { loadDeployment: () => loadDeployment() }),
  );
} else if (new URLSearchParams(location.search).get("mode") === "scenarios") {
  void import("./scenarios.js").then(({ mountScenarios }) => {
    mountScenarios(app, { client: createLazyClient() });
    app.querySelector(".lab-top")?.prepend(overviewLink());
  });
} else if (import.meta.env.VITE_MOCK_CHAIN === "1") {
  // Local end-to-end runs only: a simulated chain, so tests never reach Blockfrost or a wallet.
  void import("./e2e-world.js").then(({ e2eClient }) => {
    const { client, now } = e2eClient(location.search);
    mountDashboard(app, { client, now });
    addAppLinks();
  });
} else {
  mountDashboard(app, { client: createLazyClient(), now: Date.now });
  addAppLinks();
}

function addAppLinks(): void {
  const link = document.createElement("a");
  link.href = labHref(location.search);
  // The campaign page rewrites ?campaign= after load, so read it on click.
  link.addEventListener("click", () => (link.href = labHref(location.search)));
  link.textContent = "Scenario lab";
  link.className = "overview-link";
  const topbar = app.querySelector(".topbar");
  topbar?.insertBefore(overviewLink(), topbar.querySelector(".spacer"));
  topbar?.insertBefore(link, app.querySelector("#connect-button"));
}
