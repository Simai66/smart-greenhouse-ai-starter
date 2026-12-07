import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

function loadAccountRoute({ authorization, authMode }) {
  const exports = {};
  const code = ts.transpileModule(
    readFileSync(new URL("../../app/api/me/route.ts", import.meta.url), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  const mocks = {
    "@/lib/server/access-control": { authorizeApiRole: async () => authorization },
    "@/lib/greenhouse-scope": { PILOT_GREENHOUSE_ID: "GH-01" },
    "@/app/chatgpt-auth": { chatGPTSignOutPath: (path) => `/signout-with-chatgpt?return_to=${encodeURIComponent(path)}` },
  };
  runInNewContext(code, {
    exports,
    require: (id) => mocks[id],
    Response,
    process: { env: { GREENHOUSE_AUTH_MODE: authMode } },
  });
  return exports.GET;
}

test("account endpoint returns trusted identity, role, pilot scope, and Access logout path", async () => {
  const GET = loadAccountRoute({
    authMode: "cloudflare-access",
    authorization: { user: { email: "owner@example.com", displayName: "Owner Name", fullName: null, role: "admin" } },
  });

  const response = await GET();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), {
    user: { email: "owner@example.com", displayName: "Owner Name", role: "admin" },
    greenhouseIds: ["GH-01"],
    logoutUrl: "/cdn-cgi/access/logout",
  });
});

test("account endpoint preserves unauthorized and unavailable auth responses without caching", async () => {
  for (const status of [401, 503]) {
    const GET = loadAccountRoute({ authMode: "cloudflare-access", authorization: { response: Response.json({ error: "Auth unavailable." }, { status }) } });
    const response = await GET();
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
});

test("hosted identity mode uses its matching sign-out route", async () => {
  const GET = loadAccountRoute({
    authMode: "hosted-identity",
    authorization: { user: { email: "person@example.com", displayName: "Person", fullName: "Person", role: "viewer" } },
  });

  const response = await GET();
  assert.equal((await response.json()).logoutUrl, "/signout-with-chatgpt?return_to=%2F");
});
