# ESP32 discovers Pi on the local network

- Outcome: Soil 1A firmware can find the Pi after its DHCP address changes, without configuring the Wi-Fi router.
- Acceptance: both firmware entry points resolve the configured Pi hostname over mDNS before a scheduled POST, retry discovery on the next interval, preserve deliberate fixed-URL overrides, and log disconnected Wi-Fi or discovery failures without printing credentials. POST path and sensor payload stay compatible.
- Scope: firmware source, private local endpoint selection, firmware documentation and compile verification. Flash and live ESP32 telemetry require separate verification.
- Risk: the Pi and node must share a LAN where mDNS is available. Use a fixed URL explicitly on networks that block multicast.
- Owner/order: firmware implementation, then compile QA and physical verification after upload.
