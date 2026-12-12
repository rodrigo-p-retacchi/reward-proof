import { ChainCampaignClient } from "./client.chain.js";
import { mountDashboard } from "./dashboard.js";

const app = document.querySelector<HTMLElement>("#app")!;
mountDashboard(app, { client: new ChainCampaignClient(), now: Date.now });
