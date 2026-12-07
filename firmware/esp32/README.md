# ESP32 greenhouse sensor node

This PlatformIO/Arduino firmware reads configured sensor channels and keeps
the LAN auth and telemetry envelope unchanged. Each channel can name a stable
measurement point (`ESP32-01-A` or `ESP32-01-B`) supplied by Pi config; plant
assignment stays server-side and never requires a firmware rebuild.

Staging configuration recorded in this repository (physical commissioning
evidence is not recorded here):

- SHT30 temperature over I2C address `0x44`
- BH1750 illuminance over I2C address `0x23` or `0x5C`
- ADS1115 at `0x48` (ADDR to GND), soil probe AO to AIN0, SDA `GPIO21`, SCL `GPIO22`
- SHT30 and BH1750 on SDA `GPIO25`, SCL `GPIO26`
- greenhouse P0 channel: `SEN-ESP32-01-TEMP` / `temperature` / `celsius`

BH1750 and soil telemetry are optional. The documented P0 temperature channel
remains available when those sensors are absent.

The current Pi installation runs `verdant-gateway.service` and exposes:

- `GET /health` and `GET /api/latest`
- `POST /api/telemetry` with `X-Device-Token`; request identifies each sample
  using `schema_version`, `board_id`, `boot_id`, and `sequence`. Temperature is
  stored as `temperature_c`, `light_lux`, and `soil` points A/B. One physical
  soil probe reports normalized `raw_adc` at A; B is explicitly `null` to meet
  the Pi contract. Pi supplies `received_at`.

The ESP32 firmware uses this fixed P0 temperature channel and does not call a
config route. Keep the Pi service running; its existing route is not the
Cloudflare edge-agent `/v1/config` or `/v1/telemetry` API.

`Preferences` keeps config, measurement point, calibration, config version, and sequence across
restart. Wi-Fi starts once and uses the driver's auto-reconnect; HTTP connect/read
timeouts stay below the task-watchdog window. SHT30 init and non-finite reads get
bounded retries; a failed read is skipped and never posted as a valid temperature.

Use a common ground and separate SDA/SCL pull-ups to 3.3 V on each bus.
With the ADS1115 powered at 3.3 V, keep AO within 0–3.3 V.
Serial reports a nine-sample median in mV. Record stable medians at the chosen
dry and wet references and set `SOIL_DRY_MV` and `SOIL_WET_MV` in
`src/local_config.h`. The firmware maps those measured endpoints to the Pi's
legacy `raw_adc` endpoints 2559 and 589. Until calibrated, or after an ADS
read failure, soil A is null. A disconnected analog probe cannot be inferred
from ADC voltage alone. Temperature, humidity and light retain Median3.
Firmware routes the SHT30 to
unscoped legacy config or point A. Point B returns `quality: "invalid"` until a
separately verified endpoint/multiplexer adapter is selected. This prevents one
physical reading from being attributed to both points.

## ESP32 → Pi bench test

1. Confirm the Pi's current LAN IP on the Pi; do not assume the historical
   `192.168.2.198` address is still assigned. Set Wi-Fi, `PI_HOSTNAME` (or an explicit `PI_BASE_URL`), `NODE_ID`,
   and the matching LAN node token in the ignored `src/local_config.h` file.
   Never commit that file or print its contents.
2. Confirm `verdant-gateway.service` is running and its `/health` endpoint responds. Confirm `NODE_TOKEN` in the ESP32's
   ignored local config matches the Pi's device token; do not print either value.
3. Build and flash with PlatformIO, then open serial monitor at 115200 baud.
   From the repository root run `pio run -d firmware/esp32 -e esp32dev -t upload`
   then `pio device monitor -b 115200`. Expected sequence: `[SHT30] Connected`,
   `[Wi-Fi] Connected`, then `[TELEMETRY] Pi accepted | HTTP <2xx>`.
4. Check the most recent records in the Pi gateway's SQLite database:

   ```sh
   python3 - <<'PY'
   import sqlite3
   db = sqlite3.connect("file:/home/mai504/pi-gateway/telemetry.sqlite3?mode=ro", uri=True)
   print(db.execute("SELECT board_id,boot_id,sequence,received_at,payload_json FROM telemetry ORDER BY id DESC LIMIT 5").fetchall())
   PY
   ```

   A new row should contain `board_id=ESP32-01`, a boot ID, increasing sequence,
   and `temperature_c`, `light_lux`, and soil A/B values. The active Verdant
   service continues to own this DB.
5. Disconnect the SHT30 and confirm temperature becomes null and other channels still arrive. Restore the sensor after the check.

Any 2xx response proves Pi accepted the sample locally. It does not prove
Tomato bridge or Cloudflare Worker/D1 delivery. LAN HTTP sends the device token
without encryption; test only on the trusted greenhouse network.

Before enabling two physical SHT30 points, verify module address selection on
the exact board. If both modules are fixed at `0x44`, use and verify a
TCA9548A multiplexer; do not assume an address jumper changes the address.
Record mux channel, address, cable length, pull-ups, power, and disconnected
sensor behavior. Alternative adapter must isolate one point's failure from the
other and declare its supported port keys/capabilities.

Current build-time values remain Wi-Fi credentials, Pi URL, node ID, and
per-node LAN token. Provisioning is a later milestone. Do not add cloud HMAC
credentials, plant IDs, or plant names to firmware.

Boards can use different sensor sets. Set a unique `NODE_ID` per board.
Missing/failed SHT30 or BH1750 readings are sent as JSON `null` in
`temperature_c` or `light_lux`; `0` lux remains valid. Soil-only boards
still send telemetry. For boards without a soil probe, set
`#define SOIL_PROBE_PRESENT 0` in local `local_config.h` so point A
`raw_adc` is `null`. The default is `1`. Point B stays `null`.
Verify that the Pi validator accepts nullable temperature before rollout.
