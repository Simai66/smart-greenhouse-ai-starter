/** Cloudflare Worker entry point for the vinext-starter template. */
import handler from "vinext/server/app-router-entry";
import { runAgentNonceRetention } from "@/lib/server/agent-request-nonces";
import { runImageRetention } from "@/lib/server/inspection-images";

interface Env {
  ASSETS: Fetcher;
  GREENHOUSE_WEB_MODE?: string;
  GREENHOUSE_AUTH_MODE?: string;
  DB: D1Database;
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  SUPABASE_STORAGE_BUCKET?: string;
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

const readOnlyRoutes = new Set(["/", "/api/me", "/api/sensors"]);

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (env.GREENHOUSE_WEB_MODE !== undefined) {
      if (env.GREENHOUSE_WEB_MODE !== "read-only" || env.GREENHOUSE_AUTH_MODE !== "cloudflare-access") {
        return Response.json({ error: "Web release configuration is unavailable." }, {
          status: 503, headers: { "Cache-Control": "no-store" },
        });
      }

      const { pathname } = new URL(request.url);
      const isAsset = pathname.startsWith("/assets/") || pathname === "/favicon.png";
      if (!readOnlyRoutes.has(pathname) && !isAsset) {
        return Response.json({ error: "Route unavailable in read-only mode." }, {
          status: 404, headers: { "Cache-Control": "no-store" },
        });
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        return Response.json({ error: "This dashboard is read-only." }, {
          status: 405, headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" },
        });
      }
      if (isAsset) return env.ASSETS.fetch(request);
    }

    return handler.fetch(request, env, ctx);
  },
  async scheduled(controller: { scheduledTime: number }, _env: Env, ctx: ExecutionContext) {
    if (_env.GREENHOUSE_WEB_MODE !== undefined) return;
    const scheduledTime = new Date(controller.scheduledTime);
    ctx.waitUntil(Promise.all([runImageRetention(scheduledTime), runAgentNonceRetention(scheduledTime)]));
  },
};

export default worker;
