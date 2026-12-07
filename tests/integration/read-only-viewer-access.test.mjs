import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";

const require = createRequire(import.meta.url);
const { Miniflare, Response } = createRequire(require.resolve("wrangler"))("miniflare");

test("release Worker accepts a signed viewer and returns only GH-01 soil readings", async (t) => {
  const issuer = "https://qa.cloudflareaccess.com";
  const audience = "qa-viewer";
  const kid = "qa-test-key";
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const key = { ...publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" };
  const server = new URL("../../dist/server/", import.meta.url);
  const config = JSON.parse(await readFile(new URL("wrangler.json", server), "utf8"));
  const worker = new Miniflare({
    scriptPath: fileURLToPath(new URL(config.main, server)),
    modules: true,
    modulesRoot: fileURLToPath(server),
    modulesRules: config.rules.map(({ type, globs }) => ({ type, include: globs })),
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    d1Databases: ["DB"],
    bindings: {
      GREENHOUSE_WEB_MODE: "read-only",
      GREENHOUSE_AUTH_MODE: "cloudflare-access",
      CLOUDFLARE_ACCESS_TEAM_DOMAIN: issuer,
      CLOUDFLARE_ACCESS_AUD: audience,
    },
    outboundService(request) {
      assert.equal(request.url, `${issuer}/cdn-cgi/access/certs`);
      return Response.json({ keys: [key] });
    },
  });
  t.after(() => worker.dispose());

  const database = await worker.getD1Database("DB");
  const migrations = new URL("../../drizzle/", import.meta.url);
  for (const file of (await readdir(migrations)).filter((name) => name.endsWith(".sql")).sort()) {
    const sql = await readFile(new URL(file, migrations), "utf8");
    for (const statement of sql.split("--> statement-breakpoint").map((part) => part.trim()).filter(Boolean)) {
      await database.prepare(statement).run();
    }
  }
  const fixture = await readFile(new URL("../fixtures/local-soil-readings.sql", import.meta.url), "utf8");
  await database.batch(fixture.split(";").map((part) => part.trim()).filter(Boolean).map((part) => database.prepare(part)));

  function headers(aud) {
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const claims = {
      iss: issuer, aud: [aud], exp: Math.floor(Date.now() / 1000) + 120,
      type: "app", sub: "qa-viewer-id", email: "viewer@example.invalid",
    };
    const input = `${encode({ alg: "RS256", kid })}.${encode(claims)}`;
    const signature = sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url");
    return { "CF-Access-Jwt-Assertion": `${input}.${signature}` };
  }

  const origin = "https://viewer.invalid";
  const read = (path, aud = audience) => worker.dispatchFetch(new URL(path, origin), { headers: headers(aud) });
  const account = await read("/api/me");
  assert.equal(account.status, 200);
  assert.equal((await account.json()).user.role, "viewer");

  const response = await read("/api/sensors?greenhouseId=GH-01");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const { sensors, greenhouseId } = await response.json();
  assert.equal(greenhouseId, "GH-01");
  const points = new Map(sensors.map((sensor) => [sensor.measurementPointPortKey, sensor]));
  assert.equal(points.get("A").latest.value, 48.68);
  assert.equal(points.get("A").latest.configVersion, 1);
  assert.equal(points.get("B").latest.value, 34.25);
  assert.equal(points.get("B").freshness, "stale");
  assert.equal(points.get(null).freshness, "missing");

  assert.equal((await read("/api/sensors?greenhouseId=GH-02")).status, 403);
  assert.equal((await read("/api/sensors?greenhouseId=GH-01", "other-app")).status, 401);
  assert.equal((await worker.dispatchFetch(`${origin}/api/sensors`, { method: "POST", headers: headers(audience) })).status, 405);
});
