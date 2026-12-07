# SHT30 to Raspberry Pi (Arduino IDE)

1. Open `SHT30_to_Pi.ino` in Arduino IDE.
2. Install `ArduinoJson` 7.x, `Adafruit SHT31 Library`, and `BH1750` by Christopher Laws from Library Manager.
3. Select **ESP32 Dev Module** and the correct serial port.
4. Create `local_config.h` beside the sketch with local values:

   ```cpp
   #pragma once
   #define WIFI_SSID "your-wifi-name"
   #define WIFI_PASSWORD "your-wifi-password"
   #define PI_HOSTNAME "mai504-desktop"
   #define PI_PORT 8080
   #define NODE_ID "ESP32-01"
   #define NODE_TOKEN "your-esp32-lan-token"
   ```

5. Upload sketch and open Serial Monitor at `115200` baud.

`local_config.h` contains credentials. Keep it local; never commit or share it.
This sketch mirrors the PlatformIO source in `../../src/main.cpp`; keep both
copies synchronized when firmware behavior changes.

The node resolves `PI_HOSTNAME` over mDNS before sending telemetry. Use the name
without `.local`. Remove or comment out an existing `PI_BASE_URL` definition to
use discovery. Set `PI_BASE_URL` explicitly for networks where multicast is
unavailable. Keep the Pi and the node on a LAN that can reach the gateway.

Wire ADS1115 (ADDR to GND, soil AO to AIN0) to SDA GPIO21/SCL GPIO22.
Wire SHT30 and BH1750 to SDA GPIO25/SCL GPIO26. Use a common ground and
3.3 V pull-ups on both buses.

Serial reports the nine-sample ADS1115 median in mV even before calibration.
Set `SOIL_DRY_MV` and `SOIL_WET_MV` in `local_config.h` using measured
endpoint medians. The firmware encodes the calibrated value on the Pi's legacy
`raw_adc` scale. Soil A is null until calibrated and on ADS1115 read errors.
Temperature, air humidity and light retain Median3.

Boards can use different sensor sets. Set a unique `NODE_ID` per board.
Missing/failed SHT30 or BH1750 readings are sent as JSON `null` in
`temperature_c` or `light_lux`; `0` lux remains valid. Soil-only boards
still send telemetry. For boards without a soil probe, set
`#define SOIL_PROBE_PRESENT 0` in local `local_config.h` so point A
`raw_adc` is `null`. The default is `1`. Point B stays `null`.
Verify that the Pi validator accepts nullable temperature before rollout.
