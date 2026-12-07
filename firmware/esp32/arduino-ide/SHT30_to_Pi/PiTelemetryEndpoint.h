#pragma once

#include <Arduino.h>
#include <ESPmDNS.h>

inline String piTelemetryUrl(const char *nodeId) {
  const String overrideUrl = PI_BASE_URL;
  if (!overrideUrl.isEmpty()) return overrideUrl + "/api/telemetry";

  static bool mdnsStarted = false;
  if (!mdnsStarted) {
    mdnsStarted = MDNS.begin(nodeId);
    if (!mdnsStarted) {
      Serial.println("[TELEMETRY] Could not start mDNS; retrying on next interval");
      return "";
    }
  }

  const IPAddress address = MDNS.queryHost(PI_HOSTNAME, 1500);
  if (address == IPAddress(0, 0, 0, 0)) {
    Serial.printf("[TELEMETRY] Cannot resolve %s.local; retrying on next interval\n", PI_HOSTNAME);
    return "";
  }

  Serial.printf("[TELEMETRY] Pi %s.local -> %s:%u\n",
                PI_HOSTNAME, address.toString().c_str(), static_cast<unsigned>(PI_PORT));
  return "http://" + address.toString() + ":" + String(PI_PORT) + "/api/telemetry";
}
