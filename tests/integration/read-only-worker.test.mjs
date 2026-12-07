import assert from "node:assert/strict";
import test from "node:test";

const origin = new URL(process.env.SITES_WORKER_URL);
assert.equal(origin.hostname, "127.0.0.1");

test("read-only Worker renders a release dashboard and denies mutation and unrelated routes", async () => {
  const dashboard = await fetch(new URL("/", origin));
  assert.equal(dashboard.status, 200);
  const html = await dashboard.text();
  assert.ok(html.includes("GH-01 · อ่านอย่างเดียว"));
  assert.ok(!html.includes("capture.js"));
  assert.ok(!html.includes("เลือกโรงเรือน"));

  for (const [path, method, expected] of [
    ["/api/sensors", "POST", 405],
    ["/api/device-commands", "POST", 404],
    ["/api/agent/telemetry", "POST", 404],
    ["/api/plants", "GET", 404],
  ]) {
    const response = await fetch(new URL(path, origin), { method });
    assert.equal(response.status, expected, `${method} ${path}`);
  }

  const response = await fetch(new URL("/api/sensors?greenhouseId=GH-01", origin), {
    headers: { "oai-authenticated-user-email": "qa@example.invalid" },
  });
  assert.equal(response.status, 401);
});
