#include <Arduino.h>
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <ESPmDNS.h>  // Let PlatformIO discover the library through this entry point.
#include <Preferences.h>
#include <Adafruit_SHT31.h>
#include <BH1750.h>
#include <Wire.h>
#include <WiFi.h>
#include <cmath>
#include <cstdio>
#include <ctime>
#include <vector>

#include "../arduino-ide/SHT30_to_Pi/SoilMoisture.h"
#include "../arduino-ide/SHT30_to_Pi/Median3.h"
#include "esp_idf_version.h"
#include "esp_task_wdt.h"

#if __has_include("local_config.h")
#include "local_config.h"
#endif

#ifndef WIFI_SSID
#define WIFI_SSID "replace-me"
#endif
#ifndef WIFI_PASSWORD
#define WIFI_PASSWORD "replace-me"
#endif
#ifndef PI_BASE_URL
#define PI_BASE_URL ""
#endif

#ifndef PI_HOSTNAME
#define PI_HOSTNAME "mai504-desktop"
#endif

#ifndef PI_PORT
#define PI_PORT 8080
#endif
#ifndef SOIL_PROBE_PRESENT
#define SOIL_PROBE_PRESENT 1
#endif

#ifndef SOIL_DRY_MV
#define SOIL_DRY_MV -1
#endif
#ifndef SOIL_WET_MV
#define SOIL_WET_MV -1
#endif

#ifndef NODE_ID
#define NODE_ID "ESP32-01"
#endif

#include "../arduino-ide/SHT30_to_Pi/PiTelemetryEndpoint.h"
#ifndef NODE_TOKEN
#define NODE_TOKEN "replace-with-lan-token"
#endif

constexpr uint8_t SHT30_SDA_PIN = 25;
constexpr uint8_t SHT30_SCL_PIN = 26;
constexpr uint8_t SHT30_ADDRESS = 0x44;
constexpr uint8_t BH1750_ADDRESS_LOW = 0x23;
constexpr uint8_t BH1750_ADDRESS_HIGH = 0x5C;
constexpr uint32_t DEFAULT_INTERVAL_SECONDS = 30;

struct SensorConfig {
  String sensorId;
  String measurementPointId;
  String portKey;
  String metric;
  String unit;
  uint32_t intervalSeconds = DEFAULT_INTERVAL_SECONDS;
  float scale = 1.0f;
  float offset = 0.0f;
  uint32_t configVersion = 1;
  bool enabled = true;
};

enum class SensorQuality { kValid, kSuspect, kInvalid };

Adafruit_SHT31 sht30(&Wire1);
BH1750 bh1750;
bool sht30Ready = false;
bool bh1750Ready = false;
uint8_t bh1750Address = BH1750_ADDRESS_LOW;

class SensorAdapter {
 public:
  virtual ~SensorAdapter() = default;
  virtual SensorQuality readRaw(const SensorConfig& config, float& value) = 0;
};

class Sht30SensorAdapter final : public SensorAdapter {
 public:
  void begin() {
    Wire1.begin(SHT30_SDA_PIN, SHT30_SCL_PIN, 100000);
    Wire1.setTimeOut(20);
    for (uint8_t attempt = 0; attempt < 3 && !sht30Ready; ++attempt) {
      if (attempt) delay(200);
      sht30Ready = sht30.begin(SHT30_ADDRESS);
    }
    Serial.printf("[SHT30] %s | SDA=%u SCL=%u address=0x%02X\n",
                  sht30Ready ? "Connected" : "Not found",
                  SHT30_SDA_PIN,
                  SHT30_SCL_PIN,
                  SHT30_ADDRESS);
    bh1750Ready = bh1750.begin(BH1750::CONTINUOUS_HIGH_RES_MODE, BH1750_ADDRESS_LOW, &Wire1);
    if (!bh1750Ready) {
      bh1750Address = BH1750_ADDRESS_HIGH;
      bh1750Ready = bh1750.begin(BH1750::CONTINUOUS_HIGH_RES_MODE, bh1750Address, &Wire1);
    }
    if (bh1750Ready) bh1750Address = bh1750Address == BH1750_ADDRESS_HIGH ? BH1750_ADDRESS_HIGH : BH1750_ADDRESS_LOW;
    Serial.printf("[BH1750] %s | address=0x%02X\n",
                  bh1750Ready ? "Connected" : "Not found", bh1750Address);
  }

  SensorQuality readRaw(const SensorConfig& config, float& value) override {
    if (!sht30Ready) sht30Ready = sht30.begin(SHT30_ADDRESS);
    if (!sht30Ready) return SensorQuality::kInvalid;
    // The confirmed P0 bus has one SHT30 endpoint. Never reuse it for point B.
    if (!config.portKey.isEmpty() && config.portKey != "A") return SensorQuality::kInvalid;
    if (config.metric == "temperature") {
      value = sht30.readTemperature();
      if (!std::isfinite(value)) {
        delay(50);
        value = sht30.readTemperature();
      }
    } else if (config.metric == "humidity") {
      value = sht30.readHumidity();
      if (!std::isfinite(value)) {
        delay(50);
        value = sht30.readHumidity();
      }
    } else {
      return SensorQuality::kInvalid;
    }
    if (!std::isfinite(value)) {
      Serial.println("[SHT30] Read failed after retry");
      return SensorQuality::kInvalid;
    }
    return SensorQuality::kValid;
  }
};

std::vector<SensorConfig> sensorConfigs;
Sht30SensorAdapter sensorAdapter;
Preferences preferences;
uint32_t sequenceNumber = 0;
int soilRaw = -1;
bool wasWifiConnected = false;
bool wifiConnectionAttempted = false;
bool watchdogEnabled = false;
String bootId;
std::vector<uint32_t> lastPublishedAt;

void feedWatchdog() {
  if (watchdogEnabled) esp_task_wdt_reset();
}

void setupWatchdog() {
  esp_err_t status = esp_task_wdt_status(nullptr);
  if (status == ESP_ERR_INVALID_STATE) {
#if ESP_IDF_VERSION_MAJOR >= 5
    esp_task_wdt_config_t config = {
        .timeout_ms = 10000,
        .idle_core_mask = (1 << portNUM_PROCESSORS) - 1,
        .trigger_panic = true,
    };
    status = esp_task_wdt_init(&config);
#else
    status = esp_task_wdt_init(10, true);
#endif
    if (status != ESP_OK && status != ESP_ERR_INVALID_STATE) {
      Serial.printf("[WDT] Init failed: %d\n", status);
      return;
    }
    status = esp_task_wdt_status(nullptr);
  }

  if (status == ESP_ERR_NOT_FOUND) status = esp_task_wdt_add(nullptr);
  watchdogEnabled = status == ESP_OK;
  if (!watchdogEnabled) Serial.printf("[WDT] Current task not subscribed: %d\n", status);
}

void saveConfig() {
  preferences.begin("greenhouse", false);
  preferences.putULong("sequence", sequenceNumber);
  preferences.end();
}

void loadConfig() {
  preferences.begin("greenhouse", true);
  sequenceNumber = preferences.getULong("sequence", 0);
  preferences.end();
  SensorConfig config;
  config.sensorId = "SEN-ESP32-01-TEMP";
  config.measurementPointId = "ESP32-01-A";
  config.portKey = "A";
  config.metric = "temperature";
  config.unit = "celsius";
  config.intervalSeconds = DEFAULT_INTERVAL_SECONDS;
  config.enabled = true;
  sensorConfigs = {config};
  lastPublishedAt.assign(sensorConfigs.size(), 0);
  char id[17];
  snprintf(id, sizeof(id), "%08lx%08lx",
           static_cast<unsigned long>(esp_random()),
           static_cast<unsigned long>(esp_random()));
  bootId = id;
}

void connectWifi() {
  if (wifiConnectionAttempted) return;
  wifiConnectionAttempted = true;
  Serial.println("[Wi-Fi] Connecting");
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

bool isValidLux(float lux) {
  return std::isfinite(lux) && lux >= 0.0f && lux <= 150000.0f;
}

float filteredTemperature = NAN;
float filteredLux = NAN;

void sampleAirAndLight() {
  static Median3 temperatureMedian;
  static Median3 humidityMedian;
  static Median3 lightMedian;
  static uint32_t lastPrintedAt = 0;
  if (sensorConfigs.empty() || millis() - lastPrintedAt < 2000UL) return;
  lastPrintedAt = millis();

  const SensorConfig& temperatureConfig = sensorConfigs.front();
  float rawTemperature = 0.0f;
  const auto temperatureQuality = sensorAdapter.readRaw(temperatureConfig, rawTemperature);
  const float temperature = rawTemperature * temperatureConfig.scale + temperatureConfig.offset;
  const bool temperatureValid = temperatureQuality == SensorQuality::kValid && std::isfinite(temperature);

  SensorConfig humidityConfig = temperatureConfig;
  humidityConfig.metric = "humidity";
  float humidity = 0.0f;
  const bool humidityValid = sht30Ready
      && sensorAdapter.readRaw(humidityConfig, humidity) == SensorQuality::kValid
      && humidity >= 0.0f && humidity <= 100.0f;
  const float lux = bh1750Ready ? bh1750.readLightLevel() : -1.0f;

  filteredTemperature = temperatureMedian.add(temperatureValid ? temperature : NAN);
  const float filteredHumidity = humidityMedian.add(humidityValid ? humidity : NAN);
  filteredLux = lightMedian.add(isValidLux(lux) ? lux : NAN);

  Serial.printf("[MONITOR] Temperature: %s | Air humidity: %s | Light: %s | Median 3\n",
                std::isfinite(filteredTemperature) ? (String(filteredTemperature, 2) + " C").c_str() : "N/A",
                std::isfinite(filteredHumidity) ? (String(filteredHumidity, 2) + " %RH").c_str() : "N/A",
                std::isfinite(filteredLux) ? (String(filteredLux, 1) + " lux").c_str() : "N/A");
}

bool publishTelemetry() {
  if (WiFi.status() != WL_CONNECTED || sensorConfigs.empty()) return false;
  if (lastPublishedAt.size() != sensorConfigs.size()) lastPublishedAt.assign(sensorConfigs.size(), 0);
  std::vector<size_t> due;
  for (size_t index = 0; index < sensorConfigs.size(); index += 1) {
    if (!sensorConfigs[index].enabled) continue;
    const uint32_t intervalMs = sensorConfigs[index].intervalSeconds * 1000UL;
    if (millis() - lastPublishedAt[index] >= intervalMs) due.push_back(index);
  }
  if (due.empty()) return false;
  const uint32_t sequence = sequenceNumber + 1;
  const float temperature = filteredTemperature;
  const float lux = filteredLux;
  const bool temperatureValid = std::isfinite(temperature);
  const bool luxValid = std::isfinite(lux);

  JsonDocument document;
  document["schema_version"] = 1;
  document["board_id"] = NODE_ID;
  document["boot_id"] = bootId;
  document["sequence"] = sequence;
  if (temperatureValid) document["temperature_c"] = temperature;
  else document["temperature_c"] = nullptr;
  if (luxValid) document["light_lux"] = lux;
  else document["light_lux"] = nullptr;
  JsonArray soil = document["soil"].to<JsonArray>();
  JsonObject pointA = soil.add<JsonObject>();
  pointA["point"] = "A";
  pointA["sensor_id"] = String(NODE_ID) + "-A";
  if (soilRaw >= 0) pointA["raw_adc"] = soilRaw;
  else pointA["raw_adc"] = nullptr;
  JsonObject pointB = soil.add<JsonObject>();
  pointB["point"] = "B";
  pointB["sensor_id"] = String(NODE_ID) + "-B";
  pointB["raw_adc"] = nullptr;
  String encoded;
  serializeJson(document, encoded);

  WiFiClient client;
  HTTPClient http;
  lastPublishedAt.front() = millis();
  const String endpoint = piTelemetryUrl(NODE_ID);
  if (endpoint.isEmpty()) return false;
  if (!http.begin(client, endpoint)) {
    Serial.println("[TELEMETRY] Could not open Pi connection");
    return false;
  }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Token", NODE_TOKEN);
  http.setConnectTimeout(3000);
  http.setTimeout(3000);
  const int status = http.POST(encoded);
  http.end();
  if (status < 200 || status >= 300) {
    Serial.printf("[TELEMETRY] POST failed: HTTP %d\n", status);
    return false;
  }
  sequenceNumber = sequence;
  saveConfig();
  Serial.printf("[TELEMETRY] Pi accepted | HTTP %d | temperature_c=%s | light=%s | soil_A=%s\n",
                status, temperatureValid ? String(temperature, 2).c_str() : "null",
                luxValid ? String(lux, 1).c_str() : "null",
                soilRaw >= 0 ? String(soilRaw).c_str() : "null");
  return true;
}

void setup() {
  Serial.begin(115200);
  delay(1000);
  setupWatchdog();
  if (SOIL_PROBE_PRESENT) {
    Wire.begin(SOIL_SDA_PIN, SOIL_SCL_PIN, 100000);
    Wire.setTimeOut(20);
    Serial.printf("[SOIL] ADS1115 AIN0 | SDA=%u SCL=%u address=0x%02X\n",
                  SOIL_SDA_PIN, SOIL_SCL_PIN, SOIL_ADS_ADDRESS);
  }
  sensorAdapter.begin();
  loadConfig();
  connectWifi();
}

void loop() {
  feedWatchdog();
  if (SOIL_PROBE_PRESENT) sampleSoilMoisture(soilRaw, SOIL_DRY_MV, SOIL_WET_MV);
  sampleAirAndLight();
  connectWifi();
  const bool wifiConnected = WiFi.status() == WL_CONNECTED;
  if (wifiConnected != wasWifiConnected) {
    wasWifiConnected = wifiConnected;
    if (wifiConnected) Serial.printf("[Wi-Fi] Connected, IP=%s\n", WiFi.localIP().toString().c_str());
    else Serial.println("[Wi-Fi] Disconnected");
  }
  if (wifiConnected) {
    publishTelemetry();
  } else {
    static uint32_t lastWifiReportAt = 0;
    const uint32_t now = millis();
    if (now - lastWifiReportAt >= 10000) {
      lastWifiReportAt = now;
      Serial.printf("[Wi-Fi] Waiting for connection (status=%d)\n", static_cast<int>(WiFi.status()));
    }
  }
  delay(100);
}
