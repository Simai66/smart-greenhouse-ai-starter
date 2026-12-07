import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { demoInitialState, greenhouseDemoStore } from "../../../lib/greenhouse-demo-store.ts";
import { demoTestState } from "../../fixtures/demo-state.ts";
import {
  buildDashboardSearchResults,
  createDemoCsv,
  executeConfirmedDemoDeviceCommand,
  setDemoAlertResolution,
  transitionDemoDevice,
  validateDemoSettings,
} from "../../../lib/dashboard-interactions.ts";

const originalWindow = globalThis.window;
afterEach(() => {
  if (originalWindow === undefined) Reflect.deleteProperty(globalThis, "window");
  else globalThis.window = originalWindow;
});

test("recovers from corrupt local demo storage", async () => {
  globalThis.window = {
    localStorage: { getItem: () => "{invalid", setItem: () => {} },
  } as unknown as Window & typeof globalThis;
  const result = await greenhouseDemoStore.load();
  assert.equal(result.recovered, true);
  assert.equal(result.state.devices.length, demoInitialState.devices.length);
});

test("does not repopulate sensors missing from legacy storage", async () => {
  const legacy = structuredClone(demoTestState);
  delete (legacy as Partial<typeof legacy>).sensors;
  for (const device of legacy.devices) delete device.zoneId;
  globalThis.window = { localStorage: { getItem: () => JSON.stringify(legacy), setItem: () => {} } } as never;

  const result = await greenhouseDemoStore.load();
  assert.equal(result.recovered, false);
  assert.deepEqual(result.state.sensors, []);
  assert.equal(result.state.devices.every((device) => typeof device.zoneId === "string"), true);
});

test("binds legacy resources to the migrated custom greenhouse and its zone", async () => {
  const legacy = structuredClone(demoTestState);
  legacy.greenhouses = [{
    id: "GH-CUSTOM",
    name: "โรงเรือนทดลอง",
    code: "TRIAL-01",
    status: "active",
    zones: [{ id: "ZONE-CUSTOM", name: "แปลงทดลอง", status: "active" }],
  }];
  delete (legacy as Partial<typeof legacy>).sensors;
  for (const device of legacy.devices) {
    delete device.greenhouseId;
    delete device.zoneId;
  }
  delete legacy.settings.cameras[0]!.greenhouseId;
  delete legacy.settings.cameras[0]!.zoneId;
  globalThis.window = { localStorage: { getItem: () => JSON.stringify(legacy), setItem: () => {} } } as never;

  const result = await greenhouseDemoStore.load();
  const expectedBinding = { greenhouseId: "GH-CUSTOM", zoneId: "ZONE-CUSTOM" };
  assert.deepEqual(result.state.devices[0] && {
    greenhouseId: result.state.devices[0].greenhouseId,
    zoneId: result.state.devices[0].zoneId,
  }, expectedBinding);
  assert.deepEqual(result.state.settings.cameras[0] && {
    greenhouseId: result.state.settings.cameras[0].greenhouseId,
    zoneId: result.state.settings.cameras[0].zoneId,
  }, expectedBinding);
  assert.equal(result.state.sensors.every((sensor) => sensor.greenhouseId === "GH-CUSTOM" && sensor.zoneId === "ZONE-CUSTOM"), true);
});

test("normalizes malformed resource bindings without changing valid saved bindings", async () => {
  const legacy = structuredClone(demoTestState);
  legacy.devices[0]!.greenhouseId = 42 as never;
  legacy.devices[0]!.zoneId = { stale: true } as never;
  legacy.settings.cameras[0]!.greenhouseId = "GH-01";
  legacy.settings.cameras[0]!.zoneId = "ZONE-B";
  legacy.settings.cameras[1]!.greenhouseId = "missing";
  legacy.settings.cameras[1]!.zoneId = "ZONE-A";
  legacy.settings.cameras[2]!.greenhouseId = [] as never;
  legacy.settings.cameras[2]!.zoneId = 7 as never;
  globalThis.window = { localStorage: { getItem: () => JSON.stringify(legacy), setItem: () => {} } } as never;

  const result = await greenhouseDemoStore.load();
  assert.deepEqual(result.state.devices[0] && {
    greenhouseId: result.state.devices[0].greenhouseId,
    zoneId: result.state.devices[0].zoneId,
  }, { greenhouseId: "GH-01", zoneId: "ZONE-A" });
  assert.deepEqual(result.state.settings.cameras[0] && {
    greenhouseId: result.state.settings.cameras[0].greenhouseId,
    zoneId: result.state.settings.cameras[0].zoneId,
  }, { greenhouseId: "GH-01", zoneId: "ZONE-B" });
  assert.deepEqual(result.state.settings.cameras.slice(1).map((camera) => ({
    greenhouseId: camera.greenhouseId,
    zoneId: camera.zoneId,
  })), [
    { greenhouseId: "GH-01", zoneId: "ZONE-A" },
    { greenhouseId: "GH-01", zoneId: "ZONE-A" },
  ]);
  assert.equal(result.state.settings.cameras[1]?.zone, "โซน A");
});

test("upgrades legacy settings without repopulating mock records", async () => {
  const legacy = structuredClone(demoTestState);
  delete (legacy as Partial<typeof legacy>).greenhouses;
  delete (legacy as Partial<typeof legacy>).cropBatches;
  delete (legacy as Partial<typeof legacy>).sensors;
  delete (legacy.settings as Partial<typeof legacy.settings>).schedules;
  delete (legacy.settings as Partial<typeof legacy.settings>).notifications;
  delete (legacy.settings as Partial<typeof legacy.settings>).ai;
  delete (legacy.settings as Partial<typeof legacy.settings>).cameras;
  globalThis.window = {
    localStorage: { getItem: () => JSON.stringify(legacy), setItem: () => {} },
  } as unknown as Window & typeof globalThis;
  const result = await greenhouseDemoStore.load();
  assert.equal(result.recovered, false);
  assert.deepEqual(result.state.settings.cameras, []);
  assert.equal(result.state.settings.ai.minConfidence, "75");
  assert.deepEqual(result.state.greenhouses, demoInitialState.greenhouses);
  assert.deepEqual(result.state.cropBatches, []);
  assert.deepEqual(result.state.sensors, []);
});

test("removes crop batches with stale greenhouse or cross-greenhouse zone bindings", async () => {
  const legacy = structuredClone(demoTestState);
  legacy.greenhouses.push({
    id: "GH-02",
    name: "โรงเรือนที่สอง",
    code: "GREENHOUSE 02",
    status: "active",
    zones: [{ id: "ZONE-C", name: "โซน C", status: "active" }],
  });
  legacy.cropBatches.push(
    { id: "BATCH-VALID", greenhouseId: "GH-02", zoneId: "ZONE-C", cropName: "ผักสลัด", cultivar: "Green Oak", plantCount: 4, plantedAt: "2026-07-01", status: "active" },
    { id: "BATCH-STALE-GH", greenhouseId: "GH-MISSING", zoneId: "ZONE-C", cropName: "ผักสลัด", cultivar: "Green Oak", plantCount: 4, plantedAt: "2026-07-01", status: "active" },
    { id: "BATCH-CROSS-ZONE", greenhouseId: "GH-02", zoneId: "ZONE-A", cropName: "ผักสลัด", cultivar: "Green Oak", plantCount: 4, plantedAt: "2026-07-01", status: "active" },
  );
  globalThis.window = { localStorage: { getItem: () => JSON.stringify(legacy), setItem: () => {} } } as never;

  const result = await greenhouseDemoStore.load();
  assert.deepEqual(result.state.cropBatches.map((batch) => batch.id), ["BATCH-TEST-A", "BATCH-TEST-B", "BATCH-VALID"]);
  assert.deepEqual(result.state.cropBatches.at(-1), legacy.cropBatches.at(-3));
});

test("preserves intentionally empty camera and sensor collections", async () => {
  const legacy = structuredClone(demoTestState);
  legacy.settings.cameras = [];
  legacy.sensors = [];
  globalThis.window = { localStorage: { getItem: () => JSON.stringify(legacy), setItem: () => {} } } as never;

  const result = await greenhouseDemoStore.load();
  assert.deepEqual(result.state.settings.cameras, []);
  assert.deepEqual(result.state.sensors, []);
});

test("preserves an intentionally empty device collection", async () => {
  const legacy = structuredClone(demoTestState);
  legacy.devices = [];
  globalThis.window = { localStorage: { getItem: () => JSON.stringify(legacy), setItem: () => {} } } as never;

  const result = await greenhouseDemoStore.load();
  assert.equal(result.recovered, false);
  assert.deepEqual(result.state.devices, []);
});

test("preserves intentionally empty plant and alert collections", async () => {
  for (const [emptyPlants, emptyAlerts] of [[true, false], [false, true], [true, true]]) {
    const saved = structuredClone(demoTestState);
    if (!emptyPlants) saved.plants.push({ id: "RECORDED", name: "ต้นทดสอบ", zone: "โซน A", age: "1 วัน", moisture: 50, health: "ปกติ", confidence: 90, greenhouseId: "GH-01", batchId: "BATCH-TEST-A" });
    if (!emptyAlerts) saved.alerts.push({ id: "ALERT", type: "info", title: "บันทึก", detail: "รายละเอียด", time: "ตอนนี้", resolved: false, greenhouseId: "GH-01" });
    if (emptyPlants) saved.plants = [];
    if (emptyAlerts) saved.alerts = [];
    globalThis.window = { localStorage: { getItem: () => JSON.stringify(saved), setItem: () => {} } } as never;
    const result = await greenhouseDemoStore.load();
    assert.equal(result.recovered, false);
    assert.equal(result.state.plants.length, saved.plants.length);
    assert.equal(result.state.alerts.length, saved.alerts.length);
  }
});

test("preserves a valid greenhouse with no zones", async () => {
  const legacy = structuredClone(demoTestState);
  legacy.greenhouses.push({ id: "GH-EMPTY", name: "โรงเรือนว่าง", code: "EMPTY-01", status: "active", zones: [] });
  globalThis.window = { localStorage: { getItem: () => JSON.stringify(legacy), setItem: () => {} } } as never;

  const result = await greenhouseDemoStore.load();
  assert.deepEqual(result.state.greenhouses.find((greenhouse) => greenhouse.id === "GH-EMPTY"), legacy.greenhouses.at(-1));
});

test("preserves an intentionally empty greenhouse collection without resurrecting default resources", async () => {
  const saved = structuredClone(demoTestState);
  saved.greenhouses = [];
  saved.aiReviewedPlantId = "TOM-003";
  saved.aiReviewedEvidence = { "TOM-003": ["CAM-B-01"] };
  globalThis.window = { localStorage: { getItem: () => JSON.stringify(saved), setItem: () => {} } } as never;

  const result = await greenhouseDemoStore.load();

  assert.equal(result.recovered, false);
  assert.deepEqual(result.state.greenhouses, []);
  assert.deepEqual(result.state.cropBatches, []);
  assert.deepEqual(result.state.devices, []);
  assert.deepEqual(result.state.plants, []);
  assert.deepEqual(result.state.alerts, []);
  assert.deepEqual(result.state.sensors, []);
  assert.deepEqual(result.state.settings.cameras, []);
  assert.equal(result.state.aiReviewedPlantId, undefined);
  assert.deepEqual(result.state.aiReviewedEvidence, {});
});

test("preserves a custom camera display label when its saved binding is valid", async () => {
  const legacy = structuredClone(demoTestState);
  legacy.settings.cameras[0]!.zone = "แปลงมะเขือเทศฝั่งเหนือ";
  legacy.settings.cameras[0]!.greenhouseId = "GH-01";
  legacy.settings.cameras[0]!.zoneId = "ZONE-A";
  globalThis.window = { localStorage: { getItem: () => JSON.stringify(legacy), setItem: () => {} } } as never;

  const result = await greenhouseDemoStore.load();
  assert.equal(result.recovered, false);
  assert.equal(result.state.settings.cameras[0]?.zone, "แปลงมะเขือเทศฝั่งเหนือ");
});

test("ships an editable greenhouse structure with active zones", () => {
  const greenhouse = demoInitialState.greenhouses[0];
  assert.equal(greenhouse?.id, "GH-01");
  assert.equal(greenhouse?.status, "active");
  assert.deepEqual(greenhouse?.zones.map((zone) => zone.name), ["โซน A", "โซน B"]);
});

test("ships without operational mock records", () => {
  assert.deepEqual(demoInitialState.cropBatches, []);
  assert.deepEqual(demoInitialState.devices, []);
  assert.deepEqual(demoInitialState.plants, []);
  assert.deepEqual(demoInitialState.alerts, []);
  assert.deepEqual(demoInitialState.sensors, []);
  assert.deepEqual(demoInitialState.settings.cameras, []);
});

test("removes legacy mock records from storage without deleting user records", async () => {
  const saved = structuredClone(demoTestState);
  saved.cropBatches.push({ id: "BATCH-TOM-A", greenhouseId: "GH-01", zoneId: "ZONE-A", cropName: "mock", cultivar: "mock", plantCount: 1, plantedAt: "2026-01-01", status: "archived" });
  saved.devices.push({ id: "pump", name: "mock", detail: "mock", icon: "pump", active: false, greenhouseId: "GH-01", zoneId: "ZONE-A" });
  saved.plants.push({ id: "TOM-001", name: "mock", zone: "โซน A", age: "1 วัน", moisture: null, health: "ยังไม่มีข้อมูล", confidence: null, greenhouseId: "GH-01", batchId: "BATCH-TOM-A" });
  saved.sensors.push({ id: "SOIL-A-02", name: "mock", metric: "soilMoisture", greenhouseId: "GH-01", zoneId: "ZONE-A", status: "online" });
  saved.settings.cameras.push({ id: "CAM-A-01", name: "mock", zone: "โซน A", source: "IP camera", status: "online", captureInterval: "15 นาที", enabled: true, greenhouseId: "GH-01", zoneId: "ZONE-A" });
  saved.alerts.push(
    { id: "leaf-spot", type: "critical", title: "mock", detail: "mock", time: "mock", resolved: false, greenhouseId: "GH-01" },
    { id: "soil-moisture", type: "warning", title: "mock", detail: "mock", time: "mock", resolved: false, greenhouseId: "GH-01" },
    { id: "ventilation", type: "info", title: "mock", detail: "mock", time: "mock", resolved: true, greenhouseId: "GH-01" },
    { id: "USER-ALERT", type: "warning", title: "บันทึกจริง", detail: "รายละเอียดจริง", time: "ตอนนี้", resolved: false, greenhouseId: "GH-01" },
  );
  saved.aiReviewedPlantId = "TOM-001";
  saved.aiReviewedEvidence = { "TOM-001": ["CAM-A-01"], "PLANT-001": ["TEST-CAM-A", "CAM-A-01"] };
  globalThis.window = { localStorage: { getItem: () => JSON.stringify(saved), setItem: () => {} } } as never;

  const result = await greenhouseDemoStore.load();

  assert.equal(result.recovered, false);
  assert.equal(result.state.cropBatches.some((item) => item.id === "BATCH-TOM-A"), false);
  assert.equal(result.state.devices.some((item) => item.id === "pump"), false);
  assert.equal(result.state.plants.some((item) => item.id === "TOM-001"), false);
  assert.equal(result.state.sensors.some((item) => item.id === "SOIL-A-02"), false);
  assert.equal(result.state.settings.cameras.some((item) => item.id === "CAM-A-01"), false);
  assert.deepEqual(result.state.alerts.map((item) => item.id), ["USER-ALERT"]);
  assert.equal(result.state.plants.some((item) => item.id === "PLANT-001"), true);
  assert.equal(result.state.aiReviewedPlantId, undefined);
  assert.deepEqual(result.state.aiReviewedEvidence, { "PLANT-001": ["TEST-CAM-A"] });
});

test("transitions device only after a confirmed result", () => {
  const next = transitionDemoDevice(demoTestState, "test-pump", true);
  assert.equal(demoTestState.devices[0].active, false);
  assert.equal(next.devices[0].active, true);
});

test("resolves and reopens an alert", () => {
  const state = { ...demoInitialState, alerts: [{ id: "recorded", type: "info" as const, title: "บันทึก", detail: "รายละเอียด", time: "ตอนนี้", resolved: false, greenhouseId: "GH-01" }] };
  const resolved = setDemoAlertResolution(state, "recorded", true);
  const reopened = setDemoAlertResolution(resolved, "recorded", false);
  assert.equal(resolved.alerts[0].resolved, true);
  assert.equal(reopened.alerts[0].resolved, false);
});

test("validates settings and selects search results", () => {
  assert.equal(validateDemoSettings({ ...demoInitialState.settings, minTemperature: "" }), "กรุณาระบุค่าเป้าหมายเป็นตัวเลขให้ครบถ้วน");
  assert.equal(validateDemoSettings({ ...demoInitialState.settings, minTemperature: "31" }), "อุณหภูมิต่ำสุดต้องน้อยกว่าอุณหภูมิสูงสุด");
  assert.equal(buildDashboardSearchResults(demoTestState, "PLANT-003")[0]?.plantId, "PLANT-003");
  assert.equal(validateDemoSettings({ ...demoInitialState.settings, cameras: [] }), null);
});

test("creates an escaped CSV payload with configured resource labels", () => {
  const csv = createDemoCsv(demoTestState, [["อุณหภูมิ", "28.5", "°C"]], "2026-07-18 07:42");
  assert.match(csv, /รายงาน Smart Greenhouse/);
  assert.match(csv, /ปั๊มน้ำ/);
  assert.match(csv, /โซน A/);
  assert.doesNotMatch(csv, /สาธิต|จำลอง|กำลังทำงาน|ปิด/);
});

test("labels search results from their saved resource details", () => {
  const results = buildDashboardSearchResults(demoTestState, "โหมดอัตโนมัติ");
  assert.deepEqual(results[0] && {
    label: results[0].label,
    detail: results[0].detail,
    page: results[0].page,
  }, {
    label: "พัดลมระบายอากาศ",
    detail: "อุปกรณ์ · โหมดอัตโนมัติ · มากกว่า 30°C",
    page: "devices",
  });
  assert.doesNotMatch(results[0]?.detail ?? "", /สาธิต|จำลอง/);
});

test("exports honest placeholders for missing configured resources", () => {
  const emptyState = { ...demoInitialState, devices: [], alerts: [] };
  const csv = createDemoCsv(emptyState, [], "2026-07-18 07:42");
  assert.match(csv, /ไม่มีเซ็นเซอร์ที่กำหนดค่า/);
  assert.match(csv, /ไม่มีอุปกรณ์ที่กำหนดค่า/);
  assert.match(csv, /ไม่มีรายการแจ้งเตือน/);
});

test("escapes saved resource details in CSV output", () => {
  const state = structuredClone(demoTestState);
  state.devices[0]!.detail = 'ตั้งค่า "กำหนดเอง"';
  const csv = createDemoCsv(state, [], "2026-07-18 07:42");
  assert.match(csv, /"ตั้งค่า ""กำหนดเอง"""/);
});

test("neutralizes spreadsheet formulas in CSV cells", () => {
  const state = structuredClone(demoTestState);
  state.devices[0]!.name = " =SUM(1,1)";
  state.alerts.push({ id: "formula", type: "info", title: "บันทึก", detail: "@cmd", time: "ตอนนี้", resolved: false, greenhouseId: "GH-01" });
  const csv = createDemoCsv(state, [["+1+1", "28.5", "°C"]], "2026-07-18 07:42");
  assert.match(csv, /"' =SUM\(1,1\)"/);
  assert.match(csv, /"'@cmd"/);
  assert.match(csv, /"'\+1\+1"/);
});

test("scopes CSV zone names by greenhouse and zone id", () => {
  const state = structuredClone(demoTestState);
  state.greenhouses.push({ id: "GH-02", name: "โรงเรือน 2", code: "GH-02", status: "active", zones: [{ id: "ZONE-A", name: "โซนอีกโรงเรือน", status: "active" }] });
  state.devices.push({ id: "device-gh-02", name: "ปั๊มโรงเรือน 2", detail: "ตั้งค่า", icon: "pump", active: false, greenhouseId: "GH-02", zoneId: "ZONE-A" });
  const csv = createDemoCsv(state, [], "2026-07-18 07:42");
  assert.match(csv, /"ปั๊มน้ำ","โซน A"/);
  assert.match(csv, /"ปั๊มโรงเรือน 2","โซนอีกโรงเรือน"/);
});

test("keeps device state unchanged until acknowledgement arrives", async () => {
  let resolveRequest:
    | ((result: {
        commandId: string;
        deviceId: string;
        command: "turn_on";
        state: "acknowledged";
        requestedAt: string;
        message: string;
      }) => void)
    | undefined;

  const pending = executeConfirmedDemoDeviceCommand(
    demoTestState,
    "test-pump",
    true,
    async () =>
      new Promise((resolve) => {
        resolveRequest = resolve;
      }),
  );

  assert.equal(demoTestState.devices[0]?.active, false);
  resolveRequest?.({
    commandId: "test-command",
    deviceId: "test-pump",
    command: "turn_on",
    state: "acknowledged",
    requestedAt: "2026-07-21T09:42:00+07:00",
    message: "acknowledged",
  });

  const outcome = await pending;
  assert.equal(outcome.state.devices[0]?.active, true);
  assert.equal(outcome.result.state, "acknowledged");
});

test("does not mutate device state when acknowledgement fails", async () => {
  await assert.rejects(
    executeConfirmedDemoDeviceCommand(
      demoTestState,
      "test-pump",
      true,
      async () => ({
        commandId: "failed-command",
        deviceId: "test-pump",
        command: "turn_on",
        state: "failed",
        requestedAt: "2026-07-21T09:42:00+07:00",
        message: "gateway unavailable",
      }),
    ),
    /gateway unavailable/,
  );
  assert.equal(demoTestState.devices[0]?.active, false);
});
