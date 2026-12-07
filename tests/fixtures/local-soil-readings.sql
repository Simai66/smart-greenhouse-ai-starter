-- Synthetic telemetry for the isolated local Worker smoke test.
INSERT INTO greenhouses (id, name, timezone, created_at)
VALUES ('GH-01', 'โรงเรือนทดสอบ', 'Asia/Bangkok', datetime('now'));

INSERT INTO devices (id, greenhouse_id, name, category, updated_at)
VALUES
  ('FIXTURE-NODE', 'GH-01', 'โหนดทดสอบ', 'sensor', datetime('now')),
  ('FIXTURE-SOIL-A', 'GH-01', 'เซ็นเซอร์ทดสอบ A', 'sensor', datetime('now')),
  ('FIXTURE-SOIL-B', 'GH-01', 'เซ็นเซอร์ทดสอบ B', 'sensor', datetime('now')),
  ('FIXTURE-SOIL-MISSING', 'GH-01', 'เซ็นเซอร์ทดสอบที่ยังไม่ส่งค่า', 'sensor', datetime('now'));

INSERT INTO measurement_points (id, greenhouse_id, device_id, port_key, display_name, created_at, updated_at)
VALUES
  ('FIXTURE-POINT-A', 'GH-01', 'FIXTURE-NODE', 'A', 'จุดทดสอบ A', datetime('now'), datetime('now')),
  ('FIXTURE-POINT-B', 'GH-01', 'FIXTURE-NODE', 'B', 'จุดทดสอบ B', datetime('now'), datetime('now'));

INSERT INTO sensor_configs (sensor_id, greenhouse_id, measurement_point_id, name, metric, unit, created_by, updated_by, created_at, updated_at)
VALUES
  ('FIXTURE-SOIL-A', 'GH-01', 'FIXTURE-POINT-A', 'ความชื้นดินทดสอบ A', 'soil_moisture', 'percent', 'local-fixture', 'local-fixture', datetime('now'), datetime('now')),
  ('FIXTURE-SOIL-B', 'GH-01', 'FIXTURE-POINT-B', 'ความชื้นดินทดสอบ B', 'soil_moisture', 'percent', 'local-fixture', 'local-fixture', datetime('now'), datetime('now')),
  ('FIXTURE-SOIL-MISSING', 'GH-01', NULL, 'ความชื้นดินทดสอบรอค่า', 'soil_moisture', 'percent', 'local-fixture', 'local-fixture', datetime('now'), datetime('now'));

INSERT INTO sensor_readings (id, greenhouse_id, sensor_id, metric, value, unit, sampled_at, received_at, config_version)
VALUES
  ('FIXTURE-READING-A', 'GH-01', 'FIXTURE-SOIL-A', 'soil_moisture', '48.68', 'percent', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 1),
  ('FIXTURE-READING-B', 'GH-01', 'FIXTURE-SOIL-B', 'soil_moisture', '34.25', 'percent', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 1);
