# Feature card: ESP32 to Raspberry Pi telemetry smoke test

- Status: Pi validator and firmware updated for SHT30-only payload; service restart, build, and physical bench test pending.

## Outcome and acceptance criteria

- ESP32 uses the fixed P0 SHT30 temperature config and no longer requests unsupported runtime config from Pi.
- Serial monitor reports Wi-Fi, sensor, and telemetry HTTP outcomes without printing credentials or payloads.
- One valid SHT30 temperature sample reaches Pi `POST /api/telemetry` with `schema_version: 1`, `board_id`, `boot_id`, `sequence`, `temperature_c`, and an empty `soil` list; no soil values are fabricated.
- Invalid sensor reads are not submitted as valid temperature samples.
- Retries retain the same board/boot/sequence identity until a 2xx response.
- Wi-Fi start is not repeated while the station is connecting; HTTP waits are bounded below watchdog timeout.

## Scope

- In: ESP32 compatibility with Pi telemetry route; validator acceptance of sensor-only payloads; local credential config without compiler-flag exposure; Arduino IDE sketch mirror; practical bench checklist.
- Out: Pi-to-Worker delivery, staging/D1 verification, relay control, additional sensors, and hardware commissioning sign-off.
- Areas: Pi `/home/mai504/pi-gateway/server.py`, `firmware/esp32/`, and this feature card.
- Milestone: [PM release readiness](2026-08-11-pm-release-readiness.md); hardware pilot remains gated by its full acceptance matrix.

## Assumptions and risks

- Test board ID is `ESP32-01`; payload temperature field is `temperature_c`; Pi stores `board_id`, `boot_id`, `sequence`, and payload. For this SHT30-only test, `soil` is empty; validator must continue validating A/B when soil points are provided.
- Current Pi LAN address and node token must be confirmed locally before flashing; the historical `192.168.2.198` note may be stale.
- The current firmware supports one SHT30 at I2C `0x44`, SDA 21, SCL 22. Hardware readings and calibration are not verified by software checks.
- Do not log Wi-Fi credentials, LAN token, cloud secrets, or complete telemetry payloads.

## Owner and dependency order

1. Main agent: adapt telemetry contract and validator, preserve soil validation, remove unsupported config fetch, document test steps.
2. User / hardware owner: restart the Pi service, build and flash, run the bench test, record observed results.
3. QA: review captured HTTP/serial and Pi queue evidence; no relay or production action in this slice.
