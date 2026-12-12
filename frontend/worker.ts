interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  BLOCKFROST_PROJECT_ID?: string;
}

const UPSTREAM = "https://cardano-preprod.blockfrost.io/api/v0";
const ALLOWED_GET = /^(?:blocks|epochs|addresses|assets|txs|scripts|accounts)\//;
const ALLOWED_POST = /^tx\/submit$/;

function isAllowed(method: string, path: string): boolean {
  if (path.includes("..") || path.includes("//")) return false;
  if (method === "GET") return ALLOWED_GET.test(path);
  if (method === "POST") return ALLOWED_POST.test(path);
  return false;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/blockfrost/")) {
      return env.ASSETS.fetch(request);
    }

    const projectId = env.BLOCKFROST_PROJECT_ID?.trim();
    if (!projectId) {
      return new Response(JSON.stringify({ error: "BLOCKFROST_PROJECT_ID is not configured" }), {
        status: 503,
        headers: { "content-type": "application/json" },
      });
    }

    const path = url.pathname.slice("/blockfrost/".length);
    if (!isAllowed(request.method, path)) {
      return new Response(JSON.stringify({ error: "Forbidden" }), {
        status: 403,
        headers: { "content-type": "application/json" },
      });
    }

    const headers = new Headers();
    headers.set("project_id", projectId);
    const contentType = request.headers.get("content-type");
    if (contentType) headers.set("content-type", contentType);

    const upstream = await fetch(`${UPSTREAM}/${path}${url.search}`, {
      method: request.method,
      headers,
      body: request.method === "POST" ? request.body : undefined,
    });

    const responseHeaders = new Headers();
    const upstreamType = upstream.headers.get("content-type");
    if (upstreamType) responseHeaders.set("content-type", upstreamType);
    responseHeaders.set("cache-control", "no-store");

    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  },
};
