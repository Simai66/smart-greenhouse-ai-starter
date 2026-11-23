import { authorizeApiRole } from "@/lib/server/access-control";
import { PILOT_GREENHOUSE_ID } from "@/lib/greenhouse-scope";
import { chatGPTSignOutPath } from "@/app/chatgpt-auth";

export async function GET() {
  const authorization = await authorizeApiRole("viewer");
  if ("response" in authorization) {
    authorization.response.headers.set("Cache-Control", "no-store");
    return authorization.response;
  }

  return Response.json(
    {
      user: {
        email: authorization.user.email,
        displayName: authorization.user.displayName,
        role: authorization.user.role,
      },
      greenhouseIds: [PILOT_GREENHOUSE_ID],
      logoutUrl: process.env.GREENHOUSE_AUTH_MODE === "cloudflare-access"
        ? "/cdn-cgi/access/logout"
        : chatGPTSignOutPath("/"),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
