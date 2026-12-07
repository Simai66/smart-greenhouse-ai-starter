#!/usr/bin/env python3
"""Fail-closed Raspberry Pi gateway for LAN sensor nodes and cloud telemetry.

Cloud requests use Cloudflare Access Service Auth plus the per-agent HMAC
secret. LAN requests use separate per-node tokens, so an ESP32 never receives
the cloud credentials. Relay and sensor drivers remain simulators until
hardware commissioning supplies a reviewed pin map and sensor adapter.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import math
import os
import re
import secrets
import shlex
import sqlite3
import shutil
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from PIL import Image

UTC = timezone.utc

API_URL = os.environ.get("GREENHOUSE_API_URL", "").rstrip("/")
AGENT_ID = os.environ.get("GREENHOUSE_AGENT_ID", "")
AGENT_SECRET = os.environ.get("GREENHOUSE_AGENT_SECRET", "")
GREENHOUSE_ID = os.environ.get("GREENHOUSE_ID", "")
ACCESS_CLIENT_ID = os.environ.get("GREENHOUSE_ACCESS_CLIENT_ID", "")
ACCESS_CLIENT_SECRET = os.environ.get("GREENHOUSE_ACCESS_CLIENT_SECRET", "")
STATE_DIR = Path(os.environ.get("GREENHOUSE_STATE_DIR", "/var/lib/greenhouse-agent"))
POLL_SECONDS = max(5, int(os.environ.get("GREENHOUSE_POLL_SECONDS", "15")))
LOCAL_HOST = os.environ.get("GREENHOUSE_LISTEN_HOST", "0.0.0.0")
LOCAL_PORT = max(1, int(os.environ.get("GREENHOUSE_LISTEN_PORT", "8080")))
CAMERA_ID = os.environ.get("GREENHOUSE_CAMERA_ID", "CAM-A-01")
CAMERA_PLANT_ID = os.environ.get("GREENHOUSE_CAMERA_PLANT_ID", "")
CAPTURE_COMMAND = os.environ.get("GREENHOUSE_CAPTURE_COMMAND", "")
CAPTURE_FIXTURE = os.environ.get("GREENHOUSE_CAPTURE_FIXTURE", "")
AI_COMMAND = os.environ.get("GREENHOUSE_AI_COMMAND", "")
DETECTIONS_JSON = os.environ.get("GREENHOUSE_DETECTIONS_JSON", "[]")
CAPTURE_INTERVAL_SECONDS = max(0, int(os.environ.get("GREENHOUSE_CAPTURE_INTERVAL_SECONDS", "300")))
METRICS = {"temperature": "celsius", "humidity": "percent", "soil_moisture": "percent", "light": "lux"}
QUALITIES = {"valid", "suspect", "invalid"}
IMAGE_MAX_BYTES = 10 * 1024 * 1024
IMAGE_CONTENT_TYPES = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}
IMAGE_QUEUE_PATH = "__image_upload__"
NODE_ID_PATTERN = re.compile(r"^[A-Z0-9_-]{3,64}$")
READING_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{2,159}$")


def now() -> datetime:
    return datetime.now(UTC)


def iso(value: datetime | None = None) -> str:
    return (value or now()).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def parse_time(value: str) -> datetime:
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)


def retryable_http(error: urllib.error.HTTPError) -> bool:
    # Keep auth failures queued; operators can rotate credentials without losing readings.
    return error.code in (401, 403, 408, 429) or error.code >= 500


def stable_reading_id(*parts: object) -> str:
    raw = "\x1f".join(str(part) for part in parts).encode()
    return "reading-" + hashlib.sha256(raw).hexdigest()


def parse_mapping(raw: str) -> dict[str, Any]:
    if not raw.strip():
        return {}
    try:
        value = json.loads(raw)
        return value if isinstance(value, dict) else {}
    except json.JSONDecodeError:
        result: dict[str, str] = {}
        for item in raw.split(","):
            node, separator, token = item.partition("=")
            if separator and node.strip() and token.strip():
                result[node.strip()] = token.strip()
        return result


def parse_node_tokens(raw: str) -> dict[str, str]:
    return {node: str(token) for node, token in parse_mapping(raw).items() if NODE_ID_PATTERN.fullmatch(node) and str(token)}


def parse_node_sensors(raw: str) -> dict[str, set[str]]:
    parsed = parse_mapping(raw)
    result: dict[str, set[str]] = {}
    for node, sensors in parsed.items():
        if not NODE_ID_PATTERN.fullmatch(node):
            continue
        if isinstance(sensors, str):
            result[node] = {item.strip() for item in sensors.split("|") if item.strip()}
        elif isinstance(sensors, list):
            result[node] = {str(item) for item in sensors if isinstance(item, str) and item.strip()}
    return result


def parse_point_sources(raw: str) -> dict[str, str]:
    """Return logical point to physical input routes."""
    routes = json.loads(raw) if raw.strip() else {}
    if not isinstance(routes, dict):
        raise ValueError("GREENHOUSE_POINT_ROUTES must be a JSON object.")
    point_pattern = r"[A-Z0-9_-]{3,61}-[AB]"
    sources: dict[str, str] = {}
    for source, target in routes.items():
        if not re.fullmatch(point_pattern, source) or not isinstance(target, str) or not re.fullmatch(point_pattern, target):
            raise ValueError("GREENHOUSE_POINT_ROUTES requires point IDs ending in -A or -B.")
        if target in sources:
            raise ValueError("GREENHOUSE_POINT_ROUTES contains a duplicate destination.")
        sources[target] = source
    return sources


class RelayDriver:
    """Safe simulator: construction and every unrecognised device are OFF."""

    def __init__(self) -> None:
        self._states: dict[str, str] = {}

    def all_off(self) -> None:
        for device_id in list(self._states):
            self._states[device_id] = "off"

    def set_state(self, device_id: str, state: str) -> str:
        if state not in {"on", "off"}:
            raise ValueError("relay state must be on or off")
        self._states[device_id] = state
        return state

    def state(self, device_id: str) -> str:
        return self._states.get(device_id, "off")


class SensorDriver:
    """Simulator input. Replace with reviewed sensor adapters in commissioning."""

    def readings(self, configs: list[dict[str, Any]]) -> list[dict[str, Any]]:
        raw = os.environ.get("GREENHOUSE_SIMULATED_READINGS")
        if raw is not None and raw.strip().lower() in {"", "disabled", "off"}:
            return []
        try:
            parsed = json.loads(raw if raw is not None else '{"temperature":28.0,"humidity":65.0,"soil_moisture":42.0,"light":12500.0}')
            values = parsed if isinstance(parsed, dict) else {}
        except json.JSONDecodeError:
            values = {}
        sampled_at = iso()
        readings: list[dict[str, Any]] = []
        for config in configs:
            if config.get("enabled") is False:
                continue
            metric = config.get("metric")
            if metric not in METRICS:
                continue
            value = values.get(metric)
            valid = isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value))
            readings.append({
                "sensorId": config.get("sensorId"),
                "metric": metric,
                "value": float(value) if valid else 0.0,
                "unit": config.get("unit", METRICS[metric]),
                "sampledAt": sampled_at,
                "quality": "valid" if valid else "invalid",
                "configVersion": int(config.get("configVersion", 1)),
            })
        return readings


class CameraCapture:
    """Capture from a configured command or copy a fixture for hardware-free tests."""

    def capture(self) -> tuple[Path, str] | None:
        if not CAPTURE_COMMAND and not CAPTURE_FIXTURE:
            return None
        image_dir = STATE_DIR / "images"
        image_dir.mkdir(parents=True, exist_ok=True)
        output = image_dir / f"capture-{uuid.uuid4()}.jpg"
        if CAPTURE_FIXTURE:
            fixture = Path(CAPTURE_FIXTURE)
            if not fixture.is_file():
                raise FileNotFoundError(f"Camera fixture was not found: {fixture}")
            shutil.copyfile(fixture, output)
        else:
            if "{output}" not in CAPTURE_COMMAND:
                raise ValueError("GREENHOUSE_CAPTURE_COMMAND must include {output}.")
            command = CAPTURE_COMMAND.format(output=str(output), cameraId=CAMERA_ID)
            subprocess.run(shlex.split(command), check=True, timeout=60, capture_output=True)
        content_type = IMAGE_CONTENT_TYPES.get(output.suffix.lower())
        size = output.stat().st_size
        if not content_type:
            output.unlink(missing_ok=True)
            raise ValueError("Captured image must use JPEG, PNG, or WebP extension.")
        if size < 1 or size > IMAGE_MAX_BYTES:
            output.unlink(missing_ok=True)
            raise ValueError("Captured image must not exceed 10 MiB.")
        return output, content_type

    def detections(self, image_path: Path) -> list[dict[str, Any]]:
        raw = DETECTIONS_JSON
        if AI_COMMAND:
            command = AI_COMMAND.format(image=str(image_path), cameraId=CAMERA_ID)
            result = subprocess.run(shlex.split(command), check=True, timeout=120, capture_output=True, text=True)
            raw = result.stdout
        try:
            value = json.loads(raw or "[]")
        except json.JSONDecodeError:
            return []
        return value if isinstance(value, list) else []

    def compress_for_upload(self, image_path: Path, original_content_type: str) -> tuple[int, str]:
        original_size = image_path.stat().st_size
        temporary = image_path.with_name(f".{image_path.name}.{uuid.uuid4().hex}.tmp")
        content_type = original_content_type
        try:
            with Image.open(image_path) as source:
                source.load()
                content_type = Image.MIME.get(source.format or "", original_content_type)
                orientation = source.getexif().get(274)
                exif = Image.Exif()
                if orientation:
                    exif[274] = orientation
                source.convert("RGB").save(temporary, format="JPEG", quality=85, optimize=True, exif=exif)
            compressed_size = temporary.stat().st_size
            if compressed_size < original_size:
                os.replace(temporary, image_path)
                return compressed_size, "image/jpeg"
        except (OSError, ValueError, Image.DecompressionBombError) as error:
            print(f"image compression skipped; original retained: {error}")
        finally:
            temporary.unlink(missing_ok=True)
        return original_size, content_type


@dataclass(frozen=True)
class Command:
    command_id: str
    device_id: str
    action: str
    idempotency_key: str
    expires_at: str
    max_runtime_seconds: int | None


class Store:
    def __init__(self) -> None:
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(STATE_DIR / "agent.db", check_same_thread=False)
        self.lock = threading.RLock()
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("CREATE TABLE IF NOT EXISTS outbound_queue (id INTEGER PRIMARY KEY, path TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL)")
        self.db.execute("CREATE TABLE IF NOT EXISTS outbound_quarantine (id INTEGER PRIMARY KEY, path TEXT NOT NULL, body TEXT NOT NULL, status_code INTEGER NOT NULL, status_text TEXT NOT NULL, rejected_at TEXT NOT NULL)")
        queue_columns = {row[1] for row in self.db.execute("PRAGMA table_info(outbound_queue)")}
        if "state" not in queue_columns:
            self.db.execute("ALTER TABLE outbound_queue ADD COLUMN state TEXT NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING', 'RETRY'))")
        self.db.execute("CREATE TABLE IF NOT EXISTS processed_commands (idempotency_key TEXT PRIMARY KEY, completed_at TEXT NOT NULL)")
        self.db.execute("CREATE TABLE IF NOT EXISTS policies (device_id TEXT PRIMARY KEY, version INTEGER NOT NULL, policy TEXT NOT NULL)")
        self.db.execute("CREATE TABLE IF NOT EXISTS runtime (device_id TEXT PRIMARY KEY, last_on_at TEXT, last_off_at TEXT)")
        self.db.execute("CREATE TABLE IF NOT EXISTS sensor_configs (sensor_id TEXT PRIMARY KEY, config_version INTEGER NOT NULL, config TEXT NOT NULL, updated_at TEXT NOT NULL)")
        self.db.execute("CREATE TABLE IF NOT EXISTS inbound_readings (reading_id TEXT PRIMARY KEY, node_id TEXT NOT NULL, body TEXT NOT NULL, received_at TEXT NOT NULL, delivered_at TEXT)")
        self.db.commit()

    def queue(self, path: str, body: dict[str, Any]) -> None:
        with self.lock:
            self.db.execute("INSERT INTO outbound_queue(path, body, created_at) VALUES (?, ?, ?)", (path, json.dumps(body, separators=(",", ":")), iso()))
            self.db.commit()

    def queue_image(self, image_path: Path, metadata: dict[str, Any], detections: list[dict[str, Any]]) -> None:
        self.queue(IMAGE_QUEUE_PATH, {"localPath": str(image_path), "metadata": {**metadata, "imageId": f"img_{uuid.uuid4()}"}, "detections": detections})

    def queued(self, path: str | None = None) -> list[tuple[int, str, dict[str, Any]]]:
        with self.lock:
            if path is None:
                rows = self.db.execute("SELECT id, path, body FROM outbound_queue ORDER BY id LIMIT 100")
            else:
                rows = self.db.execute("SELECT id, path, body FROM outbound_queue WHERE path = ? ORDER BY id LIMIT 100", (path,))
            return [(row[0], row[1], json.loads(row[2])) for row in rows]

    def update_queued(self, queue_id: int, body: dict[str, Any]) -> None:
        with self.lock:
            self.db.execute("UPDATE outbound_queue SET body = ? WHERE id = ?", (json.dumps(body, separators=(",", ":")), queue_id))
            self.db.commit()

    def mark_retry(self, queue_id: int) -> None:
        with self.lock:
            self.db.execute("UPDATE outbound_queue SET state = 'RETRY' WHERE id = ?", (queue_id,))
            self.db.commit()

    def remove_queued(self, queue_id: int) -> None:
        with self.lock:
            self.db.execute("DELETE FROM outbound_queue WHERE id = ?", (queue_id,))
            self.db.commit()

    def quarantine(self, queue_id: int, status_code: int, status_text: str, body: dict[str, Any] | None = None) -> None:
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                row = self.db.execute("SELECT path, body FROM outbound_queue WHERE id = ?", (queue_id,)).fetchone()
                if row:
                    self.db.execute(
                        "INSERT INTO outbound_quarantine(path, body, status_code, status_text, rejected_at) VALUES (?, ?, ?, ?, ?)",
                        (row[0], json.dumps(body, separators=(",", ":")) if body is not None else row[1], status_code, status_text[:128], iso()),
                    )
                    self.db.execute("DELETE FROM outbound_queue WHERE id = ?", (queue_id,))
                self.db.commit()
            except Exception:
                self.db.rollback()
                raise

    def quarantined(self, limit: int = 100) -> list[tuple[int, str, dict[str, Any], int, str, str]]:
        with self.lock:
            rows = self.db.execute(
                "SELECT id, path, body, status_code, status_text, rejected_at FROM outbound_quarantine ORDER BY id LIMIT ?",
                (limit,),
            ).fetchall()
        return [(row[0], row[1], json.loads(row[2]), row[3], row[4], row[5]) for row in rows]

    def seen(self, key: str) -> bool:
        with self.lock:
            return self.db.execute("SELECT 1 FROM processed_commands WHERE idempotency_key = ?", (key,)).fetchone() is not None

    def mark_seen(self, key: str) -> None:
        with self.lock:
            self.db.execute("INSERT OR IGNORE INTO processed_commands(idempotency_key, completed_at) VALUES (?, ?)", (key, iso()))
            self.db.commit()

    def save_policy(self, device_id: str, version: int, policy: dict[str, Any]) -> None:
        with self.lock:
            previous = self.db.execute("SELECT version FROM policies WHERE device_id = ?", (device_id,)).fetchone()
            if previous and previous[0] >= version:
                return
            self.db.execute("INSERT INTO policies(device_id, version, policy) VALUES (?, ?, ?) ON CONFLICT(device_id) DO UPDATE SET version=excluded.version, policy=excluded.policy", (device_id, version, json.dumps(policy)))
            self.db.commit()

    def policies(self) -> list[tuple[str, dict[str, Any]]]:
        with self.lock:
            return [(row[0], json.loads(row[1])) for row in self.db.execute("SELECT device_id, policy FROM policies")]

    def runtime(self, device_id: str) -> tuple[datetime | None, datetime | None]:
        with self.lock:
            row = self.db.execute("SELECT last_on_at, last_off_at FROM runtime WHERE device_id = ?", (device_id,)).fetchone()
        return (parse_time(row[0]) if row and row[0] else None, parse_time(row[1]) if row and row[1] else None)

    def set_runtime(self, device_id: str, state: str) -> None:
        on_at, off_at = self.runtime(device_id)
        if state == "on":
            on_at = now()
        else:
            off_at = now()
        with self.lock:
            self.db.execute("INSERT INTO runtime(device_id, last_on_at, last_off_at) VALUES (?, ?, ?) ON CONFLICT(device_id) DO UPDATE SET last_on_at=excluded.last_on_at, last_off_at=excluded.last_off_at", (device_id, iso(on_at) if on_at else None, iso(off_at) if off_at else None))
            self.db.commit()

    def save_sensor_config(self, config: dict[str, Any]) -> None:
        sensor_id = str(config["sensorId"])
        version = int(config.get("configVersion", 1))
        with self.lock:
            previous = self.db.execute("SELECT config_version FROM sensor_configs WHERE sensor_id = ?", (sensor_id,)).fetchone()
            if previous and previous[0] >= version:
                return
            self.db.execute("INSERT INTO sensor_configs(sensor_id, config_version, config, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(sensor_id) DO UPDATE SET config_version=excluded.config_version, config=excluded.config, updated_at=excluded.updated_at", (sensor_id, version, json.dumps(config, separators=(",", ":")), iso()))
            self.db.commit()

    def sensor_configs(self) -> list[dict[str, Any]]:
        with self.lock:
            return [json.loads(row[0]) for row in self.db.execute("SELECT config FROM sensor_configs ORDER BY sensor_id")]

    def sensor_config(self, sensor_id: str) -> dict[str, Any] | None:
        with self.lock:
            row = self.db.execute("SELECT config FROM sensor_configs WHERE sensor_id = ?", (sensor_id,)).fetchone()
        return json.loads(row[0]) if row else None

    def queue_inbound(self, node_id: str, readings: list[dict[str, Any]], queue_body: dict[str, Any]) -> list[dict[str, Any]]:
        fresh: list[dict[str, Any]] = []
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                for reading in readings:
                    cursor = self.db.execute(
                        "INSERT OR IGNORE INTO inbound_readings(reading_id, node_id, body, received_at) VALUES (?, ?, ?, ?)",
                        (reading["readingId"], node_id, json.dumps(reading, separators=(",", ":")), iso()),
                    )
                    if cursor.rowcount == 1:
                        fresh.append(reading)
                if fresh:
                    body = {**queue_body, "readings": fresh}
                    self.db.execute(
                        "INSERT INTO outbound_queue(path, body, created_at) VALUES (?, ?, ?)",
                        ("/api/agent/telemetry", json.dumps(body, separators=(",", ":")), iso()),
                    )
                self.db.commit()
                return fresh
            except Exception:
                self.db.rollback()
                raise


def command_expired(command: Command) -> bool:
    try:
        return parse_time(command.expires_at) <= now()
    except (TypeError, ValueError):
        return True


def canonical_agent_query(path: str, raw_query: str, method: str) -> str | None:
    query_routes = {"/api/agent/config", "/api/agent/commands"}
    static_routes = {
        ("POST", "/api/agent/heartbeat"),
        ("POST", "/api/agent/telemetry"),
        ("POST", "/api/agent/detections"),
        ("POST", "/api/agent/images/upload-url"),
        ("POST", "/api/agent/images/complete"),
        ("GET", "/api/agent/config"),
        ("GET", "/api/agent/commands"),
    }
    if (method, path) not in static_routes and not (method == "POST" and re.fullmatch(r"/api/agent/commands/[A-Za-z0-9_-]{3,128}/ack", path)):
        return None
    if path not in query_routes:
        return "" if not raw_query else None
    if not raw_query or "%" in raw_query or "+" in raw_query:
        return None
    pairs = []
    for part in raw_query.split("&"):
        key, separator, value = part.partition("=")
        if not separator or key not in {"agentId", "greenhouseId"} or not re.fullmatch(r"[A-Za-z0-9._~-]{1,64}", value):
            return None
        pairs.append((key, value))
    if len(pairs) != 2 or {key for key, _ in pairs} != {"agentId", "greenhouseId"}:
        return None
    return "&".join(f"{key}={value}" for key, value in sorted(pairs))


class CloudClient:
    def __init__(self) -> None:
        self.api_url = API_URL
        self.agent_id = AGENT_ID
        self.agent_secret = AGENT_SECRET
        self.greenhouse_id = GREENHOUSE_ID
        self.access_client_id = ACCESS_CLIENT_ID
        self.access_client_secret = ACCESS_CLIENT_SECRET

    def signed_request(self, path: str, method: str = "GET", body: dict[str, Any] | None = None) -> dict[str, Any]:
        if not self.api_url or not self.agent_id or not self.agent_secret or not self.greenhouse_id or not self.access_client_id or not self.access_client_secret:
            raise RuntimeError("GREENHOUSE_API_URL, GREENHOUSE_AGENT_ID, GREENHOUSE_AGENT_SECRET, GREENHOUSE_ID, GREENHOUSE_ACCESS_CLIENT_ID and GREENHOUSE_ACCESS_CLIENT_SECRET are required")
        if len(self.agent_secret) < 32:
            raise RuntimeError("GREENHOUSE_AGENT_SECRET must contain at least 32 characters")
        raw = json.dumps(body, separators=(",", ":"), ensure_ascii=False) if body is not None else ""
        timestamp = iso()
        request_url = urllib.parse.urlsplit(f"{self.api_url}{path}")
        query = canonical_agent_query(request_url.path, request_url.query, method)
        if query is None:
            raise ValueError("Agent request route or query is not allow-listed")
        nonce = secrets.token_hex(16)
        raw_bytes = raw.encode("utf-8")
        canonical = b"\n".join((method.encode("ascii"), request_url.path.encode("ascii"), query.encode("ascii"), timestamp.encode("ascii"), nonce.encode("ascii"))) + b"\n" + raw_bytes
        signature = hmac.new(self.agent_secret.encode(), canonical, hashlib.sha256).hexdigest()
        request = urllib.request.Request(f"{self.api_url}{path}", data=raw_bytes if method != "GET" else None, method=method, headers={"Content-Type": "application/json", "User-Agent": "smart-greenhouse-edge-agent/1.0", "CF-Access-Client-Id": self.access_client_id, "CF-Access-Client-Secret": self.access_client_secret, "X-Greenhouse-Agent": self.agent_id, "X-Greenhouse-Timestamp": timestamp, "X-Greenhouse-Nonce": nonce, "X-Greenhouse-Signature": signature})
        with urllib.request.urlopen(request, timeout=10) as response:
            return json.loads(response.read() or b"{}")


    def upload_image(self, image_path: Path, metadata: dict[str, Any], detections: list[dict[str, Any]]) -> dict[str, Any]:
        upload = self.signed_request("/api/agent/images/upload-url", "POST", metadata)
        image_id = upload.get("imageId")
        if not isinstance(image_id, str) or image_id != metadata.get("imageId"):
            raise RuntimeError("Image upload API must preserve the queued imageId.")
        complete = upload
        if upload.get("status") not in ("ready", "expired"):
            upload_url = upload.get("uploadUrl")
            content_type = metadata.get("contentType")
            if not isinstance(upload_url, str) or not isinstance(content_type, str):
                raise RuntimeError("Image upload URL response is invalid.")
            # A previous PUT may have succeeded even when its response was lost.
            try:
                complete = self.signed_request("/api/agent/images/complete", "POST", {"imageId": image_id})
            except urllib.error.HTTPError as error:
                if error.code != 409:
                    raise
                try:
                    missing = json.load(error).get("error", {}).get("code") == "UPLOAD_NOT_FOUND"
                except (ValueError, AttributeError):
                    missing = False
                if not missing:
                    raise
                data = image_path.read_bytes()
                request = urllib.request.Request(upload_url, data=data, method="PUT", headers={"Content-Type": content_type, "Content-Length": str(len(data)), "User-Agent": "smart-greenhouse-edge-agent/1.0"})
                with urllib.request.urlopen(request, timeout=60):
                    pass
                complete = self.signed_request("/api/agent/images/complete", "POST", {"imageId": image_id})
        if detections:
            self.signed_request("/api/agent/detections", "POST", {"greenhouseId": self.greenhouse_id, "imageId": image_id, "modelVersion": "configured-agent", "detectedAt": metadata["capturedAt"], "results": detections})
        return complete


class Agent:
    def __init__(self) -> None:
        self.telemetry_only = os.environ.get("GREENHOUSE_TELEMETRY_ONLY") == "1"
        self.store = Store()
        self.cloud = CloudClient()
        self.relays = RelayDriver()
        self.sensors = SensorDriver()
        self.camera = CameraCapture()
        self.last_capture_at: datetime | None = None
        self.node_tokens = parse_node_tokens(os.environ.get("GREENHOUSE_NODE_TOKENS", ""))
        self.node_sensors = parse_node_sensors(os.environ.get("GREENHOUSE_NODE_SENSORS", ""))
        self.point_sources = parse_point_sources(os.environ.get("GREENHOUSE_POINT_ROUTES", ""))
        if not self.telemetry_only:
            self.relays.all_off()

    def authenticate_node(self, node_id: str, token: str) -> bool:
        expected = self.node_tokens.get(node_id)
        return bool(NODE_ID_PATTERN.fullmatch(node_id) and expected and hmac.compare_digest(expected, token))

    def source_port(self, node_id: str, config: dict[str, Any]) -> str | None:
        point_id, port = config.get("measurementPointId"), config.get("measurementPointPortKey")
        if not isinstance(point_id, str) or port not in ("A", "B"):
            return None
        source = self.point_sources.get(point_id)
        if source is not None:
            source_node, _, source_port = source.rpartition("-")
            return source_port if source_node == node_id else None
        if point_id == f"{node_id}-{port}" and point_id not in self.point_sources.values():
            return port
        return None

    def allowed_sensor(self, node_id: str, sensor_id: str) -> bool:
        config = self.store.sensor_config(sensor_id)
        if not config:
            return False
        if config.get("measurementPointId") and self.source_port(node_id, config) is None:
            return False
        if node_id in self.node_sensors:
            return sensor_id in self.node_sensors[node_id]
        return True

    def validate_local_telemetry(self, node_id: str, payload: object) -> tuple[dict[str, Any] | None, str | None, int]:
        if not NODE_ID_PATTERN.fullmatch(node_id):
            return None, "Invalid node identity.", 400
        if not isinstance(payload, dict) or payload.get("nodeId", node_id) != node_id or not isinstance(payload.get("readings"), list) or not payload["readings"] or len(payload["readings"]) > 100:
            return None, "Invalid telemetry envelope.", 400
        normalized: list[dict[str, Any]] = []
        for reading in payload["readings"]:
            if not isinstance(reading, dict):
                return None, "Invalid telemetry reading.", 400
            sensor_id = reading.get("sensorId")
            config = self.store.sensor_config(sensor_id) if isinstance(sensor_id, str) else None
            metric = reading.get("metric")
            unit = reading.get("unit")
            value = reading.get("value")
            quality = reading.get("quality")
            try:
                sampled_at = parse_time(str(reading.get("sampledAt")))
            except (TypeError, ValueError):
                return None, "A telemetry reading has an invalid timestamp.", 400
            age = now() - sampled_at
            if not isinstance(sensor_id, str) or not config or not self.allowed_sensor(node_id, sensor_id):
                return None, "Telemetry contains an unregistered sensor.", 403
            if metric != config.get("metric") or unit != config.get("unit") or metric not in METRICS or unit != METRICS[metric]:
                return None, "Telemetry metric or unit does not match local config.", 400
            if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(float(value)) or quality not in QUALITIES or age > timedelta(hours=24) or age < -timedelta(minutes=5):
                return None, "A telemetry reading is invalid, stale, or from the future.", 400
            supplied_id = reading.get("readingId")
            reading_id = supplied_id if isinstance(supplied_id, str) and READING_ID_PATTERN.fullmatch(supplied_id) else stable_reading_id(node_id, sensor_id, metric, unit, iso(sampled_at), value)
            config_version = reading.get("configVersion", config.get("configVersion", 1))
            if not isinstance(config_version, int) or isinstance(config_version, bool) or config_version < 1:
                return None, "configVersion must be a positive integer.", 400
            normalized.append({"readingId": reading_id, "sensorId": sensor_id, "metric": metric, "value": float(value), "unit": unit, "sampledAt": iso(sampled_at), "quality": quality, "configVersion": config_version})
        base = {"greenhouseId": GREENHOUSE_ID, "agentId": AGENT_ID}
        fresh = self.store.queue_inbound(node_id, normalized, base)
        duplicates = len(normalized) - len(fresh)
        return {"accepted": len(fresh), "duplicates": duplicates, "configVersion": max((item["configVersion"] for item in normalized), default=1), "receivedAt": iso()}, None, 202

    def ingest_esp32_telemetry(self, payload: object, token: str) -> tuple[dict[str, Any] | None, str | None, int]:
        node_id = payload.get("board_id") if isinstance(payload, dict) else None
        if not isinstance(node_id, str) or not self.authenticate_node(node_id, token):
            return None, "Invalid node authentication.", 401
        boot_id, sequence = payload.get("boot_id"), payload.get("sequence")
        soil = payload.get("soil")
        if (type(payload.get("schema_version")) is not int or payload["schema_version"] != 1
                or not isinstance(boot_id, str) or not re.fullmatch(r"[0-9a-f]{16}", boot_id)
                or type(sequence) is not int or not 1 <= sequence <= 0xFFFFFFFF
                or not isinstance(soil, list) or len(soil) > 2):
            return None, "Invalid ESP32 telemetry envelope.", 400

        values = {
            ("A", "temperature"): payload.get("temperature_c"),
            ("A", "light"): payload.get("light_lux"),
        }
        for point in soil:
            port = point.get("point") if isinstance(point, dict) else None
            if port not in ("A", "B") or (port, "soil_moisture") in values:
                return None, "Invalid or duplicate soil point.", 400
            adc = point.get("raw_adc")
            if adc is not None and (type(adc) is not int or not 0 <= adc <= 4095):
                return None, "Invalid soil ADC.", 400
            values[port, "soil_moisture"] = None if adc is None else max(0, min(100, (2559 - adc) / 1970 * 100))

        for metric, low, high in (("temperature", -40, 125), ("light", 0, 150000)):
            value = values["A", metric]
            if value is not None and (type(value) not in (int, float) or not low <= value <= high):
                return None, "Invalid ESP32 sensor reading.", 400

        sampled_at = iso()
        readings = []
        for config in self.local_config(node_id)["sensors"]:
            port, metric = self.source_port(node_id, config), config.get("metric")
            if port is None or not config.get("enabled", True):
                continue
            value = values.get((port, metric))
            if value is None:
                continue
            sensor_id = config["sensorId"]
            readings.append({"readingId": stable_reading_id(node_id, boot_id, sequence, sensor_id),
                             "sensorId": sensor_id, "metric": metric, "value": value, "unit": METRICS[metric],
                             "sampledAt": sampled_at, "quality": "valid", "configVersion": config.get("configVersion", 1)})
        if not readings:
            return {"accepted": 0, "duplicates": 0, "receivedAt": sampled_at}, None, 202
        return self.validate_local_telemetry(node_id, {"nodeId": node_id, "readings": readings})

    def local_config(self, node_id: str) -> dict[str, Any]:
        configs = [config for config in self.store.sensor_configs() if self.allowed_sensor(node_id, str(config.get("sensorId", "")))]
        return {"greenhouseId": GREENHOUSE_ID, "agentId": AGENT_ID, "nodeId": node_id, "configVersion": max((int(config.get("configVersion", 1)) for config in configs), default=0), "sensors": configs}

    def ack(self, command_id: str, status: str, reported_status: str | None = None, reason: str | None = None) -> None:
        body: dict[str, Any] = {"greenhouseId": GREENHOUSE_ID, "agentId": AGENT_ID, "status": status}
        if reported_status:
            body["reportedStatus"] = reported_status
        if reason:
            body["reason"] = reason
        path = f"/api/agent/commands/{urllib.parse.quote(command_id)}/ack"
        try:
            self.cloud.signed_request(path, "POST", body)
        except urllib.error.HTTPError as error:
            if retryable_http(error):
                self.store.queue(path, body)
        except (urllib.error.URLError, TimeoutError, OSError, RuntimeError):
            self.store.queue(path, body)

    def flush_queue(self) -> None:
        telemetry_path = "/api/agent/telemetry" if self.telemetry_only else None
        for queue_id, path, body in self.store.queued(telemetry_path):
            try:
                if path == IMAGE_QUEUE_PATH:
                    if not body["metadata"].get("imageId"):
                        body["metadata"]["imageId"] = f"img_{uuid.uuid4()}"
                        self.store.update_queued(queue_id, body)
                    image_path = Path(str(body["localPath"]))
                    self.cloud.upload_image(image_path, body["metadata"], body.get("detections", []))
                    image_path.unlink(missing_ok=True)
                else:
                    response = self.cloud.signed_request(path, "POST", body)
                    if path == "/api/agent/telemetry":
                        if not isinstance(response, dict):
                            self.store.mark_retry(queue_id)
                            return
                        # Older all-or-nothing API versions omit rejected; counts must still cover every reading.
                        rejected = response.get("rejected", [])
                        readings = body.get("readings")
                        if not isinstance(rejected, list) or not isinstance(readings, list):
                            self.store.mark_retry(queue_id)
                            return
                        indexes = [item.get("index") for item in rejected if isinstance(item, dict)]
                        accepted = response.get("accepted")
                        duplicates = response.get("duplicates")
                        if (
                            len(indexes) != len(rejected)
                            or any(not isinstance(index, int) or isinstance(index, bool) or index < 0 or index >= len(readings) for index in indexes)
                            or len(set(indexes)) != len(indexes)
                            or not isinstance(accepted, int) or isinstance(accepted, bool) or accepted < 0
                            or not isinstance(duplicates, int) or isinstance(duplicates, bool) or duplicates < 0
                            or accepted + duplicates + len(indexes) != len(readings)
                        ):
                            self.store.mark_retry(queue_id)
                            return
                        if indexes:
                            rejected_body = {**body, "readings": [readings[index] for index in indexes], "rejectionDetails": rejected}
                            self.store.quarantine(queue_id, 422, "Partial telemetry rejection", rejected_body)
                            continue
                self.store.remove_queued(queue_id)
            except urllib.error.HTTPError as error:
                if retryable_http(error):
                    self.store.mark_retry(queue_id)
                    return
                self.store.quarantine(queue_id, error.code, str(error.reason))
            except (urllib.error.URLError, TimeoutError, OSError, RuntimeError, json.JSONDecodeError):
                self.store.mark_retry(queue_id)
                return

    def capture_once(self, force: bool = False) -> None:
        captured_at = now()
        if not force and (CAPTURE_INTERVAL_SECONDS < 1 or (self.last_capture_at and captured_at < self.last_capture_at + timedelta(seconds=CAPTURE_INTERVAL_SECONDS))):
            return
        self.last_capture_at = captured_at
        try:
            captured = self.camera.capture()
            if not captured:
                return
            image_path, content_type = captured
            detections = self.camera.detections(image_path)
            byte_size, content_type = self.camera.compress_for_upload(image_path, content_type)
            metadata: dict[str, Any] = {"greenhouseId": GREENHOUSE_ID, "cameraId": CAMERA_ID, "plantId": CAMERA_PLANT_ID or None, "capturedAt": iso(captured_at), "contentType": content_type, "byteSize": byte_size}
            self.store.queue_image(image_path, metadata, detections)
            self.flush_queue()
        except (FileNotFoundError, OSError, ValueError, subprocess.SubprocessError, json.JSONDecodeError) as error:
            print(f"camera capture unavailable: {error}")

    def apply_command(self, command: Command) -> None:
        if self.store.seen(command.idempotency_key):
            self.ack(command.command_id, "acknowledged", self.relays.state(command.device_id) if command.device_id != "ALL" else "off")
            return
        if command_expired(command):
            self.store.mark_seen(command.idempotency_key)
            self.ack(command.command_id, "failed", reason="Command expired before local execution.")
            return
        try:
            if command.action == "emergency_stop" and command.device_id == "ALL":
                self.relays.all_off()
                for device_id, _ in self.store.policies():
                    self.store.set_runtime(device_id, "off")
                state = "off"
            elif command.action in {"turn_on", "turn_off"}:
                state = "on" if command.action == "turn_on" else "off"
                policy = next((policy for device_id, policy in self.store.policies() if device_id == command.device_id), None)
                if not policy or not policy.get("manualAllowed", False):
                    raise PermissionError("Manual control is disabled by the local policy.")
                _, last_off = self.store.runtime(command.device_id)
                cooldown = int(policy.get("cooldownSeconds", 0))
                if state == "on" and last_off and now() < last_off + timedelta(seconds=cooldown):
                    raise PermissionError("Device cooldown is still active.")
                if state == "on" and command.max_runtime_seconds and command.max_runtime_seconds > int(policy.get("maxRuntimeSeconds", 0)):
                    raise PermissionError("Command runtime exceeds local policy.")
                self.relays.set_state(command.device_id, state)
                self.store.set_runtime(command.device_id, state)
            else:
                raise ValueError("Unsupported command.")
            self.store.mark_seen(command.idempotency_key)
            self.ack(command.command_id, "acknowledged", state)
        except (ValueError, PermissionError) as error:
            self.store.mark_seen(command.idempotency_key)
            self.ack(command.command_id, "failed", reason=str(error))

    def enforce_local_safety(self) -> None:
        for device_id, policy in self.store.policies():
            on_at, _ = self.store.runtime(device_id)
            if self.relays.state(device_id) == "on" and on_at and now() >= on_at + timedelta(seconds=int(policy["maxRuntimeSeconds"])):
                self.relays.set_state(device_id, "off")
                self.store.set_runtime(device_id, "off")

    def run_local_automation(self, readings: list[dict[str, Any]]) -> None:
        """Run only existing device policies; sensor config thresholds never relay-control."""
        values = {reading["metric"]: reading["value"] for reading in readings if reading.get("quality") != "invalid"}
        for device_id, policy in self.store.policies():
            threshold = policy.get("threshold")
            if policy.get("mode") != "auto" or not isinstance(threshold, dict):
                continue
            value = values.get(threshold.get("metric"))
            if not isinstance(value, (int, float)):
                continue
            should_run = value > threshold.get("value", float("inf")) if threshold.get("operator") == "above" else value < threshold.get("value", float("-inf"))
            _, last_off = self.store.runtime(device_id)
            cooldown = int(policy.get("cooldownSeconds", 0))
            if should_run and self.relays.state(device_id) == "off" and (not last_off or now() >= last_off + timedelta(seconds=cooldown)):
                self.relays.set_state(device_id, "on")
                self.store.set_runtime(device_id, "on")
            elif not should_run and self.relays.state(device_id) == "on":
                self.relays.set_state(device_id, "off")
                self.store.set_runtime(device_id, "off")

    def submit_telemetry(self, readings: list[dict[str, Any]]) -> None:
        normalized_readings: list[dict[str, Any]] = []
        for reading in readings:
            sensor_id = reading.get("sensorId")
            reading_id = reading.get("readingId") or stable_reading_id(AGENT_ID, sensor_id, reading.get("metric"), reading.get("sampledAt"), reading.get("value"))
            normalized_readings.append({**reading, "readingId": reading_id})
        base = {"greenhouseId": GREENHOUSE_ID, "agentId": AGENT_ID}
        if self.store.queue_inbound("agent", normalized_readings, base):
            self.flush_queue()

    def sync_config(self) -> None:
        payload = self.cloud.signed_request(f"/api/agent/config?greenhouseId={urllib.parse.quote(GREENHOUSE_ID)}&agentId={urllib.parse.quote(AGENT_ID)}")
        for config in payload.get("sensors", []):
            if isinstance(config, dict) and isinstance(config.get("sensorId"), str):
                self.store.save_sensor_config(config)
        if self.telemetry_only:
            return
        for config in payload.get("config", []):
            if isinstance(config, dict) and isinstance(config.get("deviceId"), str):
                self.store.save_policy(config["deviceId"], int(config["version"]), config["policy"])

    def heartbeat(self) -> None:
        devices = []
        if not self.telemetry_only:
            devices = [{"deviceId": device_id, "status": self.relays.state(device_id), "configVersion": 1} for device_id, _ in self.store.policies()]
        self.cloud.signed_request("/api/agent/heartbeat", "POST", {"greenhouseId": GREENHOUSE_ID, "agentId": AGENT_ID, "devices": devices})

    def cycle(self) -> None:
        readings: list[dict[str, Any]] = []
        if not self.telemetry_only:
            self.enforce_local_safety()
            readings = self.sensors.readings(self.store.sensor_configs())
            self.run_local_automation(readings)
        try:
            self.flush_queue()
            self.sync_config()
            self.heartbeat()
            if self.telemetry_only:
                return
            self.submit_telemetry(readings)
            response = self.cloud.signed_request(f"/api/agent/commands?greenhouseId={urllib.parse.quote(GREENHOUSE_ID)}&agentId={urllib.parse.quote(AGENT_ID)}")
            for item in response.get("commands", []):
                self.apply_command(Command(item["commandId"], item["deviceId"], item["action"], item["idempotencyKey"], item["expiresAt"], item.get("maxRuntimeSeconds")))
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError, RuntimeError) as error:
            print(f"cloud unavailable: {error}")
        if not self.telemetry_only:
            self.capture_once()

    def start_local_server(self) -> ThreadingHTTPServer:
        agent = self

        class Handler(BaseHTTPRequestHandler):
            def _write(self, payload: dict[str, Any], status: int) -> None:
                encoded = json.dumps(payload, separators=(",", ":")).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(encoded)))
                self.end_headers()
                self.wfile.write(encoded)

            def _node(self) -> tuple[str, bool]:
                node_id = self.headers.get("X-Greenhouse-Node", "")
                token = self.headers.get("X-Greenhouse-Token", "")
                return node_id, agent.authenticate_node(node_id, token)

            def do_GET(self) -> None:  # noqa: N802
                if self.path != "/v1/config":
                    self._write({"error": "Not found."}, 404)
                    return
                node_id, authenticated = self._node()
                if not authenticated:
                    self._write({"error": "Invalid node authentication."}, 401)
                    return
                self._write(agent.local_config(node_id), 200)

            def do_POST(self) -> None:  # noqa: N802
                if self.path not in ("/v1/telemetry", "/api/telemetry"):
                    self._write({"error": "Not found."}, 404)
                    return
                node_id, authenticated = self._node()
                if self.path == "/v1/telemetry" and not authenticated:
                    self._write({"error": "Invalid node authentication."}, 401)
                    return
                try:
                    length = int(self.headers.get("Content-Length", "0"))
                    if length < 1 or length > 1_000_000:
                        raise ValueError
                    payload = json.loads(self.rfile.read(length))
                except (ValueError, json.JSONDecodeError):
                    self._write({"error": "Request body must be valid JSON."}, 400)
                    return
                if self.path == "/api/telemetry":
                    result, error, status = agent.ingest_esp32_telemetry(payload, self.headers.get("X-Device-Token", ""))
                else:
                    result, error, status = agent.validate_local_telemetry(node_id, payload)
                self._write(result or {"error": error or "Telemetry rejected."}, status)

            def log_message(self, _format: str, *_args: object) -> None:
                return

        server = ThreadingHTTPServer((LOCAL_HOST, LOCAL_PORT), Handler)
        threading.Thread(target=server.serve_forever, name="greenhouse-local-http", daemon=True).start()
        return server

    def run(self) -> None:
        self.start_local_server()
        while True:
            self.cycle()
            time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    Agent().run()
