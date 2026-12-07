# Edge agent operations

The agent runs AI detection against each original capture, then encodes a same-resolution JPEG at quality 85 for upload and offline queue. It replaces the original only when the encoded file is smaller; encoding errors preserve the original. Docker installs the pinned Pillow dependency. Run local Python tests after installing `requirements.txt`.

## SQLite backup

Build/restart the gateway image before using the packaged backup utility. Create a new timestamped destination on the persistent state volume; the command fails if the destination exists and verifies SQLite integrity before publishing the backup.

```sh
cd edge-agent
docker compose -f docker-compose.example.yml exec greenhouse-agent mkdir -p /var/lib/greenhouse-agent/backups
docker compose -f docker-compose.example.yml exec greenhouse-agent \
  python /app/backup_agent_db.py \
  /var/lib/greenhouse-agent/agent.db \
  /var/lib/greenhouse-agent/backups/agent-YYYYMMDD-HHMMSS.db
```

Create the `backups` directory with permissions available to the gateway's unprivileged UID before running. Copy verified backups off the Pi to separate storage. Test recovery on a copy: stop the gateway, preserve the current DB, restore the backup as `agent.db`, start the gateway, and verify readings/queue state. Do not overwrite the only copy or restore while the gateway is running. Define retention and capacity with the operator before scheduling automatic cleanup.

### Outbound queue upgrade

Before upgrading the agent image, create and verify a separate SQLite backup.
On first start, the agent additively adds `outbound_queue.state`; existing rows
become `PENDING`. Transient delivery failures become `RETRY`. Permanent HTTP
rejections remain in `outbound_quarantine`; successful delivery keeps existing
behavior and removes the queue row. The migration does not rewrite or prune
queue/quarantine payloads. If startup or post-upgrade checks fail, stop the agent
and restore the verified backup using the recovery steps above.

After startup, inspect active states on the Pi without selecting payloads:

```sql
SELECT state, COUNT(*) FROM outbound_queue GROUP BY state;
SELECT COUNT(*) FROM outbound_quarantine;
PRAGMA integrity_check;
```

### ESP32 firmware telemetry

The edge agent can receive the firmware's `POST /api/telemetry` directly on its
LAN listener. Point the ESP32's `PI_BASE_URL` at that listener. Provision each
`NODE_ID` and its matching `X-Device-Token` via `GREENHOUSE_NODE_TOKENS`, and
use `GREENHOUSE_NODE_SENSORS` to restrict assigned sensor IDs. Register enabled
sensor configs in the web app with measurement point IDs such as `ESP32-01-A`.
Temperature and light map to A; soil maps to the A/B point in the payload.
Null channels are omitted from cloud telemetry. ADC is converted to percentage
with the firmware calibration, 2559 dry and 589 wet. Inspect acceptance counts
and queue delivery to verify the mapping. On a Pi also running the standalone
gateway, select a separate agent listener port and use that port in `PI_BASE_URL`.

#### Sensor-only staging pilot

Set `GREENHOUSE_TELEMETRY_ONLY=1` on a separate listener and state volume. This mode
accepts authenticated ESP32 samples, syncs sensor config, retries queued telemetry
and sends an agent heartbeat. Simulator readings, device command polling,
automation, camera capture and non-telemetry outbox items are skipped. Keep the
standalone gateway and its SQLite unchanged while commissioning the separate
listener. Restore the prior ESP32 destination to roll back the pilot.

#### Two boards for planting points 1A and 1B

Use `pi-1a-1b.env.example` as a template for the Pi Edge Agent environment.
In Docker Compose, apply these three variables under the Agent's
`environment` section, or use an env file and remove corresponding overrides
from `environment`. Keep any other sensor IDs already allowed for each board.

Register soil sensors `SEN-ESP32-01-SOIL` at `ESP32-01-A` (1A) and
`SEN-ESP32-01-SOIL-B` at `ESP32-01-B` (1B) under the same Edge Agent.
Set `NODE_ID` and `NODE_TOKEN` per board and point both `PI_BASE_URL` values
at the Edge Agent listener. Both boards physically send port A.
The optional routes reserve listed destinations to their mapped source.
Boards without explicit routes use their own point IDs when unreserved.
To roll back, restore the previous Edge Agent and environment and restart it.
