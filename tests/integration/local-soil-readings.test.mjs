import assert from "node:assert/strict";
import test from "node:test";

test("local Worker reads distinct A/B soil telemetry from migrated D1", async () => {
  const worker = new URL(process.env.SITES_WORKER_URL ?? "");
  assert.equal(worker.hostname, "127.0.0.1");
  const url = new URL("/api/sensors?greenhouseId=GH-01", worker);

  assert.equal((await fetch(url)).status, 401);
  const response = await fetch(url, {
    headers: { "oai-authenticated-user-email": "qa@example.invalid" },
  });
  assert.equal(response.status, 200);

  const { sensors } = await response.json();
  const unreported = sensors.find((sensor) => sensor.sensorId === "FIXTURE-SOIL-MISSING");
  assert.ok(unreported, "Expected a registered sensor without a sample");
  assert.equal(unreported.latest, null);
  assert.equal(unreported.freshness, "missing");
  assert.equal(unreported.status, "offline");
  const measured = sensors.filter((sensor) => sensor.latest !== null);
  assert.equal(measured.length, 2);
  const byPoint = new Map(measured.map((sensor) => [sensor.measurementPointPortKey, sensor]));
  assert.equal(byPoint.get("A").latest.value, 48.68);
  assert.equal(byPoint.get("A").latest.source, "edge-agent");
  assert.equal(byPoint.get("A").latest.configVersion, 1);
  assert.equal(byPoint.get("B").latest.value, 34.25);
  assert.equal(byPoint.get("B").freshness, "stale");
});
