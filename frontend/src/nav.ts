// Links between the campaign page and the Scenario lab keep the selected
// on-chain campaign, so a round trip lands on the same campaign.

export function labHref(search: string): string {
  const campaign = new URLSearchParams(search).get("campaign");
  const params = new URLSearchParams({ mode: "scenarios" });
  if (campaign) params.set("campaign", campaign);
  return `?${params.toString()}`;
}

export function campaignHref(search: string): string {
  const campaign = new URLSearchParams(search).get("campaign");
  return campaign ? `./?${new URLSearchParams({ campaign }).toString()}` : "./?mode=campaign";
}

/** The overview page lives at the bare root; any campaign or mode key opens the app itself. */
export const OVERVIEW_HREF = "./";

export function opensApp(search: string): boolean {
  const params = new URLSearchParams(search);
  return params.has("campaign") || params.has("mode");
}
