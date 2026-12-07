#pragma once

#include <Arduino.h>
#include <Wire.h>
#include <algorithm>
#include <cmath>

constexpr uint8_t SOIL_SDA_PIN = 21;
constexpr uint8_t SOIL_SCL_PIN = 22;
constexpr uint8_t SOIL_ADS_ADDRESS = 0x48;
constexpr uint8_t SOIL_ADS_CONFIG_REGISTER = 0x01;
constexpr uint8_t SOIL_ADS_CONVERSION_REGISTER = 0x00;
// AIN0 vs GND, +/-4.096 V, single-shot, 128 SPS, comparator disabled.
constexpr uint16_t SOIL_ADS_CONFIG = 0xC383;
constexpr float SOIL_MV_PER_COUNT = 0.125f;
constexpr int SOIL_SAMPLE_COUNT = 9;
constexpr int SOIL_PI_DRY_ADC = 2559;
constexpr int SOIL_PI_WET_ADC = 589;

inline bool readSoilRegister(uint8_t reg, uint16_t& value) {
  Wire.beginTransmission(SOIL_ADS_ADDRESS);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0 ||
      Wire.requestFrom(SOIL_ADS_ADDRESS, uint8_t{2}) != 2) {
    return false;
  }
  const uint16_t highByte = Wire.read();
  value = (highByte << 8) | Wire.read();
  return true;
}

inline bool readSoilMillivolts(float& millivolts) {
  Wire.beginTransmission(SOIL_ADS_ADDRESS);
  Wire.write(SOIL_ADS_CONFIG_REGISTER);
  Wire.write(static_cast<uint8_t>(SOIL_ADS_CONFIG >> 8));
  Wire.write(static_cast<uint8_t>(SOIL_ADS_CONFIG));
  if (Wire.endTransmission() != 0) return false;

  delay(20);
  uint16_t status = 0;
  uint16_t conversion = 0;
  if (!readSoilRegister(SOIL_ADS_CONFIG_REGISTER, status) || status != SOIL_ADS_CONFIG ||
      !readSoilRegister(SOIL_ADS_CONVERSION_REGISTER, conversion)) {
    return false;
  }
  millivolts = static_cast<int16_t>(conversion) * SOIL_MV_PER_COUNT;
  return millivolts >= 0.0f && millivolts <= 3300.0f;
}

inline int soilAdcForPi(float millivolts, float dryMillivolts, float wetMillivolts) {
  if (!(dryMillivolts >= 0.0f && dryMillivolts <= 3300.0f &&
        wetMillivolts >= 0.0f && wetMillivolts <= 3300.0f &&
        dryMillivolts != wetMillivolts)) {
    return -1;
  }
  // The Pi still decodes raw_adc using its legacy dry and wet endpoints.
  const float wetFraction = constrain((millivolts - dryMillivolts) /
                                      (wetMillivolts - dryMillivolts), 0.0f, 1.0f);
  return std::lround(SOIL_PI_DRY_ADC - wetFraction * (SOIL_PI_DRY_ADC - SOIL_PI_WET_ADC));
}

inline void sampleSoilMoisture(int& adc, float dryMillivolts, float wetMillivolts) {
  static uint32_t lastSampleAt = millis() - 1000UL;
  if (millis() - lastSampleAt < 1000UL) return;
  lastSampleAt = millis();

  float samples[SOIL_SAMPLE_COUNT];
  for (float& sample : samples) {
    if (!readSoilMillivolts(sample)) {
      adc = -1;
      Serial.println("[SOIL] ADS1115 read failed");
      return;
    }
  }

  std::sort(samples, samples + SOIL_SAMPLE_COUNT);
  const float median = samples[SOIL_SAMPLE_COUNT / 2];
  adc = soilAdcForPi(median, dryMillivolts, wetMillivolts);
  if (adc < 0) {
    Serial.printf("[SOIL] ADS1115 median: %.3f mV | calibration required\n", median);
  } else {
    const float moisture = (SOIL_PI_DRY_ADC - adc) * 100.0f / (SOIL_PI_DRY_ADC - SOIL_PI_WET_ADC);
    Serial.printf("[SOIL] ADS1115 median: %.3f mV | Moisture: %.2f%% | %s\n",
                  median, moisture, moisture < 30 ? "DRY" : moisture < 70 ? "NORMAL" : "WET");
  }
}
