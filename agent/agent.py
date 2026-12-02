#!/usr/bin/env python3
"""Valheim Command Center host agent.

A small, dependency-free root service that exposes a Unix-socket HTTP API for
the dashboard container. It intentionally has no network listener.
"""

from __future__ import annotations

import base64
import datetime as dt
import glob
import grp
import hmac
import json
import os
import pwd
import re
import secrets
import select
import shutil
import signal
import socket
import socketserver
import struct
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import deque
from http.server import BaseHTTPRequestHandler
from typing import Any

VERSION = "1.0.0"
CONFIG_PATH = os.environ.get("VCC_AGENT_CONFIG", "/etc/valheim-agent/config.json")
STATE_DIR = os.environ.get("VCC_AGENT_STATE", "/var/lib/valheim-agent")
PLAYER_REGISTRY_FILE = os.path.join(STATE_DIR, "players.json")
JOURNALCTL = shutil.which("journalctl") or "/usr/bin/journalctl"
SYSTEMCTL = shutil.which("systemctl") or "/usr/bin/systemctl"
RUNUSER = shutil.which("runuser") or "/usr/sbin/runuser"

DEFAULT_CONFIG: dict[str, Any] = {
    "token": "",
    "service": "valheim.service",
    "server_dir": "/home/valheim/server",
    "saves_dir": "/home/valheim/saves",
    "env_file": "/etc/valheim/server.env",
    "start_script": "/usr/local/bin/valheim-start",
    "steam_update_script": "/usr/local/bin/valheim-steam-update",
    "steamcmd": "/home/valheim/steamcmd/steamcmd.sh",
    "version_file": "/etc/valheim/version.json",
    "installed_version_file": "/etc/valheim/installed-version.json",
    "version_catalog": "/opt/valheim-agent/valheim-versions.json",
    "version_local_catalog": os.path.join(STATE_DIR, "versions.local.json"),
    "app_id": "896660",
    "linux_depot": "896661",
    "backup_dir": "/home/valheim/backups/dashboard",
    "rcon_host": "127.0.0.1",
    "rcon_port": 2460,
    "rcon_password_file": "/etc/valheim-agent/rcon.password",
    "webmap_host": "127.0.0.1",
    "webmap_port": 3000,
    "world_name": "Dedicated",
    "socket": "/run/valheim-agent/agent.sock",
    "valheim_user": "valheim",
    "valheim_group": "valheim",
    "socket_group_gid": 1000,
    "history_size": 120,
    "log_lines": 300,
}

DEFAULT_SERVER_ENV: dict[str, str] = {
    "SERVER_NAME": "Valheim",
    "SERVER_PORT": "2456",
    "WORLD_NAME": "Dedicated",
    "SERVER_PASS": "",
    "SERVER_PUBLIC": "1",
    "CROSSPLAY": "1",
    "SAVE_INTERVAL": "1800",
    "BACKUPS": "4",
    "BACKUPSHORT": "120",
    "BACKUPLONG": "720",
    "SAVEDIR": "/home/valheim/saves",
    "EXTRA_ARGS": "",
    "WORLD_PRESET": "",
    "WORLD_MODIFIERS": "",
    "WORLD_KEYS": "",
    "RCON_ENABLED": "0",
    "RCON_PORT": "2460",
}

ENV_ORDER = [
    "SERVER_NAME",
    "SERVER_PORT",
    "WORLD_NAME",
    "SERVER_PASS",
    "SERVER_PUBLIC",
    "CROSSPLAY",
    "SAVE_INTERVAL",
    "BACKUPS",
    "BACKUPSHORT",
    "BACKUPLONG",
    "SAVEDIR",
    "WORLD_PRESET",
    "WORLD_MODIFIERS",
    "WORLD_KEYS",
    "EXTRA_ARGS",
    "RCON_ENABLED",
    "RCON_PORT",
]


class AgentError(Exception):
    def __init__(self, status: int, message: str, code: str = "agent_error"):
        super().__init__(message)
        self.status = status
        self.message = message
        self.code = code


def now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat()


def log(message: str) -> None:
    stamp = dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    print(f"[{stamp}] {message}", flush=True)


def parse_bool(value: Any, default: bool = False) -> bool:
    if isinstance(value, bool):
        return value
    return str(value).strip().lower() in {"1", "true", "yes", "on"}


def parse_int(value: Any, default: int) -> int:
    try:
        return int(str(value).strip())
    except (TypeError, ValueError):
        return default


VDF_TOKEN = re.compile(r'"((?:[^"\\]|\\.)*)"|([{}])')


def parse_vdf(text: str) -> dict[str, Any]:
    """Parse the subset of Valve KeyValues used by SteamCMD app info.

    SteamCMD's ``+app_info_print`` and Steam's ``appmanifest_*.acf`` files are
    KeyValues text: quoted keys and values, nested braces, no arrays. That is
    all this parser needs, which keeps the agent dependency-free.
    """
    tokens: list[str] = []
    for match in VDF_TOKEN.finditer(text):
        if match.group(1) is not None:
            tokens.append(match.group(1).replace('\\"', '"').replace("\\\\", "\\"))
        else:
            tokens.append(match.group(2))

    root: dict[str, Any] = {}
    stack: list[dict[str, Any]] = [root]
    key: str | None = None
    for token in tokens:
        if token == "{":
            child: dict[str, Any] = {}
            if key is not None:
                stack[-1][key] = child
            stack.append(child)
            key = None
        elif token == "}":
            if len(stack) > 1:
                stack.pop()
            key = None
        elif key is None:
            key = token
        else:
            stack[-1][key] = token
            key = None
    return root


def parse_app_info(text: str, app_id: str) -> dict[str, Any]:
    """Return the app block from ``steamcmd +app_info_print`` output."""
    anchor = f'"{app_id}"'
    start = text.find(anchor)
    while start != -1:
        parsed = parse_vdf(text[start:])
        app = parsed.get(app_id)
        if isinstance(app, dict):
            return app
        start = text.find(anchor, start + 1)
    return {}



def unquote_env(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
        inner = value[1:-1]
        if value[0] == '"':
            inner = inner.replace("\\n", "\n").replace('\\"', '"').replace("\\\\", "\\").replace("\\$", "$")
        return inner
    return value


def quote_env(value: Any) -> str:
    text = str(value)
    if re.fullmatch(r"[A-Za-z0-9_./:@%+,=-]*", text):
        return text
    text = text.replace("\\", "\\\\").replace('"', '\\"').replace("$", "\\$")
    return f'"{text}"'


def read_env_file(path: str) -> dict[str, str]:
    values: dict[str, str] = {}
    try:
        with open(path, "r", encoding="utf-8") as handle:
            for raw in handle:
                line = raw.strip()
                if not line or line.startswith("#"):
                    continue
                if line.startswith("export "):
                    line = line[7:].lstrip()
                if "=" not in line:
                    continue
                key, value = line.split("=", 1)
                key = key.strip()
                if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", key):
                    continue
                values[key] = unquote_env(value)
    except FileNotFoundError:
        return {}
    except OSError as exc:
        raise AgentError(500, f"Could not read {path}: {exc}", "env_read_failed")
    return values


def write_env_file(path: str, values: dict[str, str]) -> None:
    directory = os.path.dirname(path) or "."
    os.makedirs(directory, exist_ok=True)
    lines = [
        "# Valheim server settings — managed by Valheim Command Center",
        "# This file is read by systemd as an EnvironmentFile.",
        "",
    ]
    for key in ENV_ORDER:
        if key not in values:
            continue
        if key in {"BACKUPSHORT", "BACKUPLONG", "WORLD_PRESET", "WORLD_MODIFIERS", "WORLD_KEYS", "EXTRA_ARGS"} and not values[key]:
            continue
        lines.append(f"{key}={quote_env(values[key])}")
    for key in sorted(values):
        if key not in ENV_ORDER:
            lines.append(f"{key}={quote_env(values[key])}")
    payload = "\n".join(lines) + "\n"
    fd, tmp = tempfile.mkstemp(prefix=".server.env.", dir=directory)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(tmp, 0o600)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def dir_size(path: str) -> int:
    total = 0
    try:
        for root, _dirs, files in os.walk(path):
            for name in files:
                try:
                    total += os.path.getsize(os.path.join(root, name))
                except OSError:
                    pass
    except OSError:
        return 0
    return total


def chown_tree(path: str, uid: int, gid: int) -> None:
    try:
        os.chown(path, uid, gid)
    except OSError:
        pass
    if os.path.isdir(path):
        for root, dirs, files in os.walk(path):
            for name in dirs + files:
                try:
                    os.chown(os.path.join(root, name), uid, gid)
                except OSError:
                    pass


def parse_timestamp_micros(value: Any) -> str | None:
    try:
        micros = int(str(value))
    except (TypeError, ValueError):
        return None
    return dt.datetime.fromtimestamp(micros / 1_000_000, dt.timezone.utc).isoformat()


def journal_priority_level(priority: Any) -> str:
    try:
        number = int(priority)
    except (TypeError, ValueError):
        return "info"
    if number <= 3:
        return "error"
    if number == 4:
        return "warn"
    if number >= 7:
        return "debug"
    return "info"


def parse_journal_entry(line: str) -> dict[str, Any] | None:
    line = line.strip()
    if not line:
        return None
    try:
        raw = json.loads(line)
    except json.JSONDecodeError:
        return {"ts": now_iso(), "level": "info", "message": line, "source": "journal"}
    message = raw.get("MESSAGE", "")
    if isinstance(message, list):
        try:
            message = bytes(message).decode("utf-8", "replace")
        except (TypeError, ValueError):
            message = str(message)
    message = str(message).rstrip("\n")
    return {
        "ts": parse_timestamp_micros(raw.get("__REALTIME_TIMESTAMP")) or now_iso(),
        "level": journal_priority_level(raw.get("PRIORITY")),
        "message": message,
        "source": raw.get("SYSLOG_IDENTIFIER") or raw.get("_COMM") or "valheim.service",
    }


def run_command(
    command: list[str],
    timeout: int = 30,
    user: str | None = None,
    check: bool = False,
) -> subprocess.CompletedProcess[str]:
    env = {**os.environ, "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
    if user:
        command = [RUNUSER, "-u", user, "--"] + command
        try:
            account = pwd.getpwnam(user)
            env.update({"HOME": account.pw_dir, "USER": user, "LOGNAME": user})
        except KeyError:
            pass
    try:
        result = subprocess.run(
            command,
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
            env=env,
        )
    except FileNotFoundError as exc:
        raise AgentError(500, f"Command not found: {command[0]}", "command_missing") from exc
    except subprocess.TimeoutExpired as exc:
        raise AgentError(504, f"Command timed out: {' '.join(command)}", "command_timeout") from exc
    if check and result.returncode != 0:
        detail = (result.stderr or result.stdout or "").strip()
        raise AgentError(500, detail or f"Command failed: {' '.join(command)}", "command_failed")
    return result


class RconClient:
    SERVERDATA_AUTH = 3
    SERVERDATA_AUTH_RESPONSE = 2
    SERVERDATA_EXECCOMMAND = 2
    SERVERDATA_RESPONSE_VALUE = 0

    def __init__(self, host: str, port: int, password: str, timeout: float = 5.0):
        self.host = host
        self.port = port
        self.password = password
        self.timeout = timeout
        self.sock: socket.socket | None = None
        self.request_id = 1

    def connect(self) -> None:
        self.sock = socket.create_connection((self.host, self.port), timeout=self.timeout)
        self.sock.settimeout(self.timeout)
        self._send(self.SERVERDATA_AUTH, self.password)
        deadline = time.time() + self.timeout
        while time.time() < deadline:
            packet = self._recv()
            if packet is None:
                continue
            req_id, pkt_type, _body = packet
            if req_id == -1:
                raise AgentError(401, "RCON authentication failed", "rcon_auth_failed")
            if pkt_type == self.SERVERDATA_AUTH_RESPONSE and req_id == self.request_id:
                return
        raise AgentError(504, "RCON authentication timed out", "rcon_timeout")

    def _send(self, packet_type: int, body: str) -> int:
        if self.sock is None:
            raise AgentError(500, "RCON socket is not connected", "rcon_not_connected")
        payload = body.encode("utf-8") + b"\x00\x00"
        packet = struct.pack("<iii", len(payload) + 8, self.request_id, packet_type) + payload
        self.sock.sendall(packet)
        return self.request_id

    def _recv(self) -> tuple[int, int, str] | None:
        if self.sock is None:
            return None
        header = self._recv_exact(4)
        if header is None:
            return None
        (size,) = struct.unpack("<i", header)
        if size < 10 or size > 8 * 1024 * 1024:
            raise AgentError(502, f"Invalid RCON packet size: {size}", "rcon_protocol_error")
        data = self._recv_exact(size)
        if data is None:
            return None
        req_id, pkt_type = struct.unpack("<ii", data[:8])
        body = data[8:-2].decode("utf-8", "replace")
        return req_id, pkt_type, body

    def _recv_exact(self, length: int) -> bytes | None:
        if self.sock is None:
            return None
        chunks = bytearray()
        while len(chunks) < length:
            try:
                chunk = self.sock.recv(length - len(chunks))
            except socket.timeout:
                return None
            if not chunk:
                return None
            chunks.extend(chunk)
        return bytes(chunks)

    def command(self, command: str) -> str:
        if self.sock is None:
            self.connect()
        self.request_id += 1
        req_id = self.request_id
        payload = command.encode("utf-8") + b"\x00\x00"
        packet = struct.pack("<iii", len(payload) + 8, req_id, self.SERVERDATA_EXECCOMMAND) + payload
        assert self.sock is not None
        self.sock.sendall(packet)
        chunks: list[str] = []
        deadline = time.time() + self.timeout
        while time.time() < deadline:
            try:
                packet_data = self._recv()
            except socket.timeout:
                break
            if packet_data is None:
                break
            pkt_id, pkt_type, body = packet_data
            if pkt_id == req_id:
                if pkt_type == self.SERVERDATA_RESPONSE_VALUE:
                    if body:
                        chunks.append(body)
                    continue
                if pkt_type == self.SERVERDATA_AUTH_RESPONSE:
                    if body:
                        chunks.append(body)
                    break
                if body:
                    chunks.append(body)
                break
        return "".join(chunks).strip()

    def close(self) -> None:
        if self.sock is not None:
            try:
                self.sock.close()
            except OSError:
                pass
            self.sock = None


class Agent:
    def __init__(self, config_path: str = CONFIG_PATH):
        self.config_path = config_path
        self.lock = threading.RLock()
        self.metrics_lock = threading.Lock()
        self.audit_lock = threading.Lock()
        self.cache_lock = threading.Lock()
        self.config = self._load_config()
        self.started_at = now_iso()
        self.metrics_history: deque[dict[str, Any]] = deque(maxlen=max(30, int(self.config.get("history_size", 120))))
        self._last_cpu: tuple[int, int] | None = None
        self._last_cpu_percent = 0.0
        self._last_cpu_ts = 0.0
        self._cache: dict[str, tuple[float, Any]] = {}
        self._last_player_count = 0
        self._ensure_dirs()

    # ------------------------------------------------------------------
    # Configuration and filesystem
    # ------------------------------------------------------------------

    def _load_config(self) -> dict[str, Any]:
        cfg = dict(DEFAULT_CONFIG)
        try:
            with open(self.config_path, "r", encoding="utf-8") as handle:
                loaded = json.load(handle)
            if isinstance(loaded, dict):
                cfg.update(loaded)
        except FileNotFoundError:
            pass
        except (OSError, json.JSONDecodeError) as exc:
            log(f"config read failed ({self.config_path}): {exc}")
        if not cfg.get("token"):
            cfg["token"] = secrets.token_hex(32)
            log(f"generated agent token (also written to {self.config_path})")
            try:
                os.makedirs(os.path.dirname(self.config_path) or ".", exist_ok=True)
                fd, tmp = tempfile.mkstemp(prefix=".agent-config.", dir=os.path.dirname(self.config_path) or ".")
                with os.fdopen(fd, "w", encoding="utf-8") as handle:
                    json.dump(cfg, handle, indent=2)
                    handle.write("\n")
                os.chmod(tmp, 0o600)
                os.replace(tmp, self.config_path)
            except OSError as exc:
                log(f"could not persist generated config: {exc}")
        return cfg

    def _save_config(self) -> None:
        try:
            os.makedirs(os.path.dirname(self.config_path) or ".", exist_ok=True)
            fd, tmp = tempfile.mkstemp(prefix=".agent-config.", dir=os.path.dirname(self.config_path) or ".")
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(self.config, handle, indent=2)
                handle.write("\n")
            os.chmod(tmp, 0o600)
            os.replace(tmp, self.config_path)
        except OSError as exc:
            log(f"could not save agent config: {exc}")

    def _valheim_ids(self) -> tuple[int, int] | None:
        try:
            user = pwd.getpwnam(str(self.config.get("valheim_user", "valheim")))
            group = grp.getgrnam(str(self.config.get("valheim_group", "valheim")))
            return user.pw_uid, group.gr_gid
        except KeyError:
            return None

    def _ensure_dirs(self) -> None:
        for directory, mode in [
            (STATE_DIR, 0o700),
            (str(self.config.get("backup_dir")), 0o750),
            (os.path.dirname(str(self.config.get("socket"))), 0o770),
        ]:
            try:
                os.makedirs(directory, exist_ok=True)
                os.chmod(directory, mode)
            except OSError as exc:
                log(f"could not prepare {directory}: {exc}")
        ids = self._valheim_ids()
        backup_dir = str(self.config.get("backup_dir"))
        if ids and os.path.isdir(backup_dir):
            try:
                os.chown(backup_dir, ids[0], ids[1])
            except OSError:
                pass
        socket_dir = os.path.dirname(str(self.config.get("socket")))
        gid = int(self.config.get("socket_group_gid", 1000))
        if os.path.isdir(socket_dir):
            try:
                os.chown(socket_dir, 0, gid)
            except OSError:
                pass

    def _cache_get(self, key: str, ttl: float) -> Any:
        with self.cache_lock:
            item = self._cache.get(key)
            if item and time.time() - item[0] <= ttl:
                return item[1]
        return None

    def _cache_set(self, key: str, value: Any) -> None:
        with self.cache_lock:
            self._cache[key] = (time.time(), value)

    def _cache_delete(self, key: str) -> None:
        with self.cache_lock:
            self._cache.pop(key, None)

    def _audit(self, action: str, detail: str | None = None, ok: bool = True) -> None:
        entry = {
            "id": secrets.token_hex(8),
            "ts": now_iso(),
            "action": action,
            "detail": detail,
            "ok": ok,
        }
        try:
            with self.audit_lock:
                os.makedirs(STATE_DIR, exist_ok=True)
                with open(os.path.join(STATE_DIR, "audit.jsonl"), "a", encoding="utf-8") as handle:
                    handle.write(json.dumps(entry) + "\n")
        except OSError as exc:
            log(f"audit write failed: {exc}")

    def audit_entries(self, limit: int = 80) -> list[dict[str, Any]]:
        path = os.path.join(STATE_DIR, "audit.jsonl")
        entries: list[dict[str, Any]] = []
        try:
            with open(path, "r", encoding="utf-8") as handle:
                for line in handle:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        entries.append(json.loads(line))
                    except json.JSONDecodeError:
                        continue
        except FileNotFoundError:
            return []
        except OSError:
            return []
        return list(reversed(entries[-limit:]))

    # ------------------------------------------------------------------
    # Server configuration
    # ------------------------------------------------------------------

    def server_env(self) -> dict[str, str]:
        values = dict(DEFAULT_SERVER_ENV)
        values.update(read_env_file(str(self.config.get("env_file"))))
        return values

    def get_config(self) -> dict[str, Any]:
        env = self.server_env()
        save_dir = env.get("SAVEDIR") or str(self.config.get("saves_dir"))
        return {
            "serverName": env.get("SERVER_NAME", "Valheim"),
            "serverPort": parse_int(env.get("SERVER_PORT"), 2456),
            "worldName": env.get("WORLD_NAME", str(self.config.get("world_name", "Dedicated"))),
            "serverPass": env.get("SERVER_PASS", ""),
            "serverPassSet": bool(env.get("SERVER_PASS")),
            "serverPublic": parse_bool(env.get("SERVER_PUBLIC"), False),
            "crossplay": parse_bool(env.get("CROSSPLAY"), True),
            "saveInterval": parse_int(env.get("SAVE_INTERVAL"), 1800),
            "backups": parse_int(env.get("BACKUPS"), 4),
            "backupsShort": parse_int(env.get("BACKUPSHORT"), 0),
            "backupsLong": parse_int(env.get("BACKUPLONG"), 0),
            "saveDir": save_dir,
            "extraArgs": env.get("EXTRA_ARGS", ""),
            "worldPreset": env.get("WORLD_PRESET", ""),
            "worldModifiers": env.get("WORLD_MODIFIERS", ""),
            "worldKeys": env.get("WORLD_KEYS", ""),
            "rconEnabled": parse_bool(env.get("RCON_ENABLED"), False),
            "rconPort": parse_int(env.get("RCON_PORT"), int(self.config.get("rcon_port", 2460))),
        }

    def public_config(self) -> dict[str, Any]:
        cfg = self.get_config()
        cfg.pop("serverPass", None)
        return cfg

    def _validate_config(self, body: dict[str, Any], current: dict[str, str]) -> dict[str, str]:
        next_values = dict(current)

        def text(name: str, value: Any, minimum: int = 1, maximum: int = 100) -> str:
            result = str(value or "").strip()
            if "\n" in result or "\r" in result:
                raise AgentError(400, f"{name} cannot contain newlines", "invalid_config")
            if len(result) < minimum or len(result) > maximum:
                raise AgentError(400, f"{name} must be {minimum}-{maximum} characters", "invalid_config")
            return result

        def integer(name: str, value: Any, minimum: int, maximum: int) -> str:
            try:
                result = int(str(value).strip())
            except (TypeError, ValueError) as exc:
                raise AgentError(400, f"{name} must be a number", "invalid_config") from exc
            if result < minimum or result > maximum:
                raise AgentError(400, f"{name} must be between {minimum} and {maximum}", "invalid_config")
            return str(result)

        allowed_world_keys = {
            "deathkeepinventory",
            "deathkeepequip",
            "deathdeleteitems",
            "deathdeleteunequipped",
            "deathskillsreset",
            "nobuildcost",
            "nocraftcost",
            "nomap",
            "passivemobs",
            "playerevents",
            "allpiecesunlocked",
            "allrecipesunlocked",
        }

        def world_keys(value: Any) -> str:
            raw = str(value or "").strip()
            if not raw:
                return ""
            parts = [part.strip().lower() for part in raw.split(",")]
            parts = [part for part in parts if part]
            if len(parts) > 20:
                raise AgentError(400, "Too many world keys", "invalid_config")
            for part in parts:
                if part not in allowed_world_keys:
                    raise AgentError(400, f"Unknown world key: {part}", "invalid_config")
            return ",".join(dict.fromkeys(parts))

        if "serverName" in body:
            next_values["SERVER_NAME"] = text("Server name", body["serverName"], 1, 64)
        if "serverPort" in body:
            next_values["SERVER_PORT"] = integer("Server port", body["serverPort"], 1024, 65535)
        if "worldName" in body:
            world = text("World name", body["worldName"], 1, 64)
            if any(ch in world for ch in "/\\\x00"):
                raise AgentError(400, "World name cannot contain path separators", "invalid_config")
            next_values["WORLD_NAME"] = world
        if "serverPass" in body and str(body["serverPass"] or "").strip():
            password = text("Server password", body["serverPass"], 5, 64)
            if any(ch in password for ch in "\"\\$`"):
                raise AgentError(400, "Server password cannot contain quotes, backslashes, $ or backticks", "invalid_config")
            next_values["SERVER_PASS"] = password
        if "serverPublic" in body:
            next_values["SERVER_PUBLIC"] = "1" if parse_bool(body["serverPublic"]) else "0"
        if "crossplay" in body:
            next_values["CROSSPLAY"] = "1" if parse_bool(body["crossplay"]) else "0"
        if "saveInterval" in body:
            next_values["SAVE_INTERVAL"] = integer("Save interval", body["saveInterval"], 60, 86400)
        if "backups" in body:
            next_values["BACKUPS"] = integer("Backups", body["backups"], 1, 20)
        if "backupsShort" in body:
            next_values["BACKUPSHORT"] = integer("Short backup interval", body["backupsShort"], 0, 10080)
        if "backupsLong" in body:
            next_values["BACKUPLONG"] = integer("Long backup interval", body["backupsLong"], 0, 43200)
        if "saveDir" in body:
            save_dir = text("Save directory", body["saveDir"], 1, 240)
            if not os.path.isabs(save_dir) or ".." in save_dir:
                raise AgentError(400, "Save directory must be an absolute path without ..", "invalid_config")
            next_values["SAVEDIR"] = save_dir
        if "worldPreset" in body:
            preset = str(body["worldPreset"] or "").strip()
            if preset and preset not in {"normal", "casual", "hard", "hardcore", "immersive", "hammer"}:
                raise AgentError(400, "Unknown world preset", "invalid_config")
            next_values["WORLD_PRESET"] = preset
        if "worldModifiers" in body:
            next_values["WORLD_MODIFIERS"] = text("World modifiers", body["worldModifiers"], 0, 300)
        if "worldKeys" in body:
            next_values["WORLD_KEYS"] = world_keys(body["worldKeys"])
        if "extraArgs" in body:
            next_values["EXTRA_ARGS"] = text("Extra arguments", body["extraArgs"], 0, 500)
        if "rconEnabled" in body:
            next_values["RCON_ENABLED"] = "1" if parse_bool(body["rconEnabled"]) else "0"
        if "rconPort" in body:
            next_values["RCON_PORT"] = integer("RCON port", body["rconPort"], 1024, 65535)
        if not next_values.get("SERVER_PASS"):
            raise AgentError(400, "A server password is required", "invalid_config")
        return next_values

    def update_config(self, body: dict[str, Any]) -> dict[str, Any]:
        with self.lock:
            current = self.server_env()
            next_values = self._validate_config(body, current)
            env_path = str(self.config.get("env_file"))
            try:
                os.makedirs(os.path.join(STATE_DIR, "env-backups"), exist_ok=True)
                if os.path.exists(env_path):
                    shutil.copy2(env_path, os.path.join(STATE_DIR, "env-backups", f"server.env.{int(time.time())}"))
            except OSError as exc:
                log(f"env backup failed: {exc}")
            write_env_file(env_path, next_values)
            self._audit("config.update", "Server environment updated")
            restart = parse_bool(body.get("restart"), False)
            if restart:
                self.restart_service()
                return {
                    "ok": True,
                    "config": self.public_config(),
                    "message": "Settings saved. Server restarted.",
                }
            return {
                "ok": True,
                "config": self.public_config(),
                "message": "Settings saved. Restart the server to apply changes.",
                "restartRequired": True,
            }

    # ------------------------------------------------------------------
    # Systemd, metrics, logs
    # ------------------------------------------------------------------

    def _systemctl(self, *args: str, timeout: int = 30) -> subprocess.CompletedProcess[str]:
        return run_command([SYSTEMCTL, *args], timeout=timeout, check=True)

    def service_status(self) -> dict[str, Any]:
        service = str(self.config.get("service", "valheim.service"))
        props = ",".join(
            [
                "ActiveState",
                "SubState",
                "MainPID",
                "MemoryCurrent",
                "CPUUsageNSec",
                "NRestarts",
                "ActiveEnterTimestampMonotonic",
                "ActiveEnterTimestamp",
            ]
        )
        result = run_command([SYSTEMCTL, "show", service, f"--property={props}", "--no-pager"], timeout=15)
        values: dict[str, str] = {}
        for line in result.stdout.splitlines():
            if "=" in line:
                key, value = line.split("=", 1)
                values[key.strip()] = value.strip()
        active = values.get("ActiveState", "unknown")
        sub = values.get("SubState", "")
        state = "unknown"
        if active == "active":
            state = "running"
        elif active == "activating":
            state = "starting"
        elif active == "deactivating":
            state = "stopping"
        elif active == "failed":
            state = "failed"
        elif active == "inactive":
            state = "stopped"
        pid = parse_int(values.get("MainPID"), 0)
        memory = parse_int(values.get("MemoryCurrent"), 0)
        if memory <= 0 and pid > 0:
            try:
                with open(f"/proc/{pid}/status", "r", encoding="utf-8") as handle:
                    for line in handle:
                        if line.startswith("VmRSS:"):
                            memory = int(line.split()[1]) * 1024
                            break
            except OSError:
                pass
        cpu_ns = parse_int(values.get("CPUUsageNSec"), 0)
        monotonic_us = parse_int(values.get("ActiveEnterTimestampMonotonic"), 0)
        active_since = None
        uptime = 0
        if monotonic_us > 0:
            try:
                with open("/proc/uptime", "r", encoding="utf-8") as handle:
                    system_uptime = float(handle.read().split()[0])
                boot_time = time.time() - system_uptime
                active_ts = boot_time + monotonic_us / 1_000_000
                active_since = dt.datetime.fromtimestamp(active_ts, dt.timezone.utc).isoformat()
                if state == "running":
                    uptime = max(0, int(time.time() - active_ts))
            except (OSError, ValueError):
                pass
        return {
            "state": state,
            "activeState": active,
            "subState": sub,
            "mainPid": pid,
            "memoryBytes": memory or None,
            "cpuSeconds": round(cpu_ns / 1_000_000_000, 2) if cpu_ns else 0,
            "restarts": parse_int(values.get("NRestarts"), 0),
            "activeSince": active_since,
            "uptimeSeconds": uptime,
        }

    def _cpu_sample(self) -> tuple[int, int]:
        try:
            with open("/proc/stat", "r", encoding="utf-8") as handle:
                fields = handle.readline().split()
            values = [int(v) for v in fields[1:9]]
            idle = values[3] + values[4]
            total = sum(values)
            return total, idle
        except (OSError, ValueError, IndexError):
            return 0, 0

    def host_metrics(self) -> dict[str, Any]:
        with self.metrics_lock:
            total, idle = self._cpu_sample()
            now = time.time()
            cpu_percent = self._last_cpu_percent
            if self._last_cpu and total > self._last_cpu[0] and now - self._last_cpu_ts >= 0.4:
                total_delta = total - self._last_cpu[0]
                idle_delta = idle - self._last_cpu[1]
                if total_delta > 0:
                    cpu_percent = max(0.0, min(100.0, 100.0 * (total_delta - idle_delta) / total_delta))
                    self._last_cpu_percent = cpu_percent
                    self._last_cpu_ts = now
            self._last_cpu = (total, idle)

        memory_total = memory_available = 0
        try:
            with open("/proc/meminfo", "r", encoding="utf-8") as handle:
                mem = {}
                for line in handle:
                    parts = line.split()
                    if len(parts) >= 2:
                        mem[parts[0].rstrip(":")] = int(parts[1]) * 1024
            memory_total = mem.get("MemTotal", 0)
            memory_available = mem.get("MemAvailable", mem.get("MemFree", 0))
        except (OSError, ValueError):
            pass

        cfg = self.get_config()
        save_dir = cfg.get("saveDir") or "/"
        try:
            usage = shutil.disk_usage(save_dir if os.path.exists(save_dir) else "/")
            disk_total, disk_free = usage.total, usage.free
        except OSError:
            disk_total = disk_free = 0

        try:
            load1, load5, load15 = os.getloadavg()
        except OSError:
            load1 = load5 = load15 = 0.0

        net_rx = net_tx = 0
        try:
            with open("/proc/net/dev", "r", encoding="utf-8") as handle:
                for line in handle.readlines()[2:]:
                    if ":" not in line:
                        continue
                    name, data = line.split(":", 1)
                    if name.strip() == "lo":
                        continue
                    fields = data.split()
                    if len(fields) >= 9:
                        net_rx += int(fields[0])
                        net_tx += int(fields[8])
        except (OSError, ValueError):
            pass

        try:
            with open("/proc/uptime", "r", encoding="utf-8") as handle:
                system_uptime = float(handle.read().split()[0])
        except (OSError, ValueError):
            system_uptime = 0

        return {
            "cpuPercent": round(cpu_percent, 1),
            "memoryUsedBytes": max(0, memory_total - memory_available),
            "memoryTotalBytes": memory_total,
            "diskUsedBytes": max(0, disk_total - disk_free),
            "diskTotalBytes": disk_total,
            "load1": round(load1, 2),
            "load5": round(load5, 2),
            "load15": round(load15, 2),
            "netRxBytes": net_rx,
            "netTxBytes": net_tx,
            "uptimeSeconds": int(system_uptime),
            "cpuCount": os.cpu_count() or 1,
        }

    def metrics(self) -> dict[str, Any]:
        current = self.host_metrics()
        point = {"ts": now_iso(), **current, "players": self._last_player_count}
        with self.metrics_lock:
            self.metrics_history.append(point)
            history = list(self.metrics_history)
        return {"current": point, "history": history, "host": current}

    def _journal_entries(self, lines: int = 300) -> list[dict[str, Any]]:
        service = str(self.config.get("service", "valheim.service"))
        result = run_command(
            [JOURNALCTL, "-u", service, "-n", str(max(1, min(lines, 5000))), "--no-pager", "-o", "json"],
            timeout=25,
        )
        if result.returncode != 0:
            raise AgentError(500, (result.stderr or "journalctl failed").strip(), "journal_failed")
        entries = []
        for line in result.stdout.splitlines():
            parsed = parse_journal_entry(line)
            if parsed:
                entries.append(parsed)
        return entries

    def logs(self, lines: int = 300) -> list[dict[str, Any]]:
        return self._journal_entries(lines)

    def stream_logs(self, write) -> None:
        service = str(self.config.get("service", "valheim.service"))
        command = [JOURNALCTL, "-u", service, "-n", "80", "-f", "--no-pager", "-o", "json"]
        try:
            process = subprocess.Popen(
                command,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                text=True,
                bufsize=1,
                env={**os.environ, "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"},
            )
        except OSError as exc:
            write(f"data: {json.dumps({'ts': now_iso(), 'level': 'error', 'message': f'journalctl unavailable: {exc}'})}\n\n")
            return
        try:
            assert process.stdout is not None
            last_ping = time.time()
            while True:
                ready, _, _ = select.select([process.stdout], [], [], 15)
                if not ready:
                    write(": ping\n\n")
                    last_ping = time.time()
                    continue
                line = process.stdout.readline()
                if not line:
                    break
                parsed = parse_journal_entry(line)
                if parsed:
                    write(f"data: {json.dumps(parsed, ensure_ascii=False)}\n\n")
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            try:
                process.terminate()
                process.wait(timeout=3)
            except (OSError, subprocess.TimeoutExpired):
                try:
                    process.kill()
                except OSError:
                    pass

    def last_save_time(self) -> str | None:
        cached = self._cache_get("last_save", 20)
        if cached is not None:
            return cached or None
        found = None
        try:
            for entry in reversed(self._journal_entries(1200)):
                message = str(entry.get("message", "")).lower()
                if ("world save" in message and ("done" in message or "saved" in message)) or "world saved" in message:
                    found = entry.get("ts")
                    break
        except AgentError:
            found = None
        self._cache_set("last_save", found or "")
        return found

    # ------------------------------------------------------------------
    # World and RCON
    # ------------------------------------------------------------------

    def world_info(self, cfg: dict[str, Any] | None = None) -> dict[str, Any]:
        cfg = cfg or self.get_config()
        save_dir = str(cfg.get("saveDir") or self.config.get("saves_dir"))
        world = str(cfg.get("worldName") or self.config.get("world_name"))
        world_dir = os.path.join(save_dir, world)
        paths: list[str] = []
        if os.path.isdir(world_dir):
            paths.append(world_dir)
        else:
            for suffix in (".db", ".fwl", ".db.old", ".fwl.old"):
                candidate = os.path.join(save_dir, f"{world}{suffix}")
                if os.path.exists(candidate):
                    paths.append(candidate)
        size = 0
        newest = 0.0
        for item in paths:
            if os.path.isdir(item):
                size += dir_size(item)
            else:
                try:
                    size += os.path.getsize(item)
                except OSError:
                    pass
            try:
                newest = max(newest, os.path.getmtime(item))
            except OSError:
                pass
        native = 0
        try:
            native += len(glob.glob(os.path.join(save_dir, f"{world}_backup_*")))
            native += len(glob.glob(os.path.join(save_dir, f"{world}.db.*")))
            native += len(glob.glob(os.path.join(save_dir, f"{world}.fwl.*")))
        except OSError:
            pass
        return {
            "name": world,
            "saveDir": save_dir,
            "sizeBytes": size,
            "lastModified": dt.datetime.fromtimestamp(newest, dt.timezone.utc).isoformat() if newest else None,
            "nativeBackups": native,
        }

    def _rcon_settings(self) -> tuple[str, int, str] | None:
        cfg = self.get_config()
        if not cfg.get("rconEnabled"):
            return None
        password_path = str(self.config.get("rcon_password_file"))
        try:
            with open(password_path, "r", encoding="utf-8") as handle:
                password = handle.read().strip()
        except FileNotFoundError as exc:
            raise AgentError(409, f"RCON password file is missing: {password_path}", "rcon_not_configured") from exc
        except OSError as exc:
            raise AgentError(500, f"Could not read RCON password: {exc}", "rcon_not_configured") from exc
        if not password:
            raise AgentError(409, "RCON password is empty", "rcon_not_configured")
        host = str(self.config.get("rcon_host", "127.0.0.1"))
        port = int(cfg.get("rconPort") or self.config.get("rcon_port", 2460))
        return host, port, password

    def rcon_health(self, force: bool = False) -> dict[str, Any]:
        if not force:
            cached = self._cache_get("rcon_health", 10)
            if cached is not None:
                return cached
        cfg = self.get_config()
        result: dict[str, Any] = {
            "enabled": bool(cfg.get("rconEnabled")),
            "connected": False,
            "port": cfg.get("rconPort"),
        }
        if not result["enabled"]:
            self._cache_set("rcon_health", result)
            return result
        client = None
        try:
            settings = self._rcon_settings()
            if settings is None:
                raise AgentError(409, "RCON is disabled", "rcon_disabled")
            host, port, password = settings
            client = RconClient(host, port, password, timeout=3.0)
            client.connect()
            result["connected"] = True
        except AgentError as exc:
            result["error"] = exc.message
        except (OSError, ValueError) as exc:
            result["error"] = str(exc)
        finally:
            if client:
                client.close()
        self._cache_set("rcon_health", result)
        return result

    def _rcon_raw(self, command: str, timeout: float = 6.0) -> str:
        settings = self._rcon_settings()
        if settings is None:
            raise AgentError(409, "RCON is not enabled. Install the server RCON plugin first.", "rcon_disabled")
        host, port, password = settings
        client = RconClient(host, port, password, timeout=timeout)
        try:
            client.connect()
            return client.command(command)
        finally:
            client.close()

    def rcon_command(self, command: str) -> dict[str, Any]:
        command = str(command or "").strip()
        if not command:
            raise AgentError(400, "RCON command is empty", "invalid_command")
        if "\n" in command or "\r" in command:
            raise AgentError(400, "RCON commands cannot contain newlines", "invalid_command")
        if len(command) > 1000:
            raise AgentError(400, "RCON command is too long", "invalid_command")
        try:
            output = self._rcon_raw(command)
            self._audit("rcon.command", command[:160], True)
            return {"ok": True, "output": output}
        except AgentError as exc:
            self._audit("rcon.command", f"{command[:120]}: {exc.message}", False)
            raise

    PLAYER_INFO_LABELS = [
        "Steam ID",
        "Position",
        "Zone",
        "Player ID",
        "HP",
        "Public position",
        "Platform name",
    ]

    def _labeled_value(self, line: str, label: str) -> str | None:
        alternatives = "|".join(re.escape(item) for item in self.PLAYER_INFO_LABELS)
        match = re.search(
            rf"(?:^|\s){re.escape(label)}\s*:\s*(.*?)(?=\s+(?:{alternatives})\s*:|$)",
            line,
            flags=re.IGNORECASE,
        )
        return match.group(1).strip() if match else None

    @staticmethod
    def _vector(value: str | None, count: int) -> dict[str, float] | None:
        if not value:
            return None
        # ValheimRcon prints vectors as "(-40.24 33.24 20.27)" while older
        # versions used commas. Accept both forms.
        cleaned = value.strip().replace("(", " ").replace(")", " ")
        parts = [part for part in re.split(r"[\s,]+", cleaned) if part]
        if len(parts) < count:
            return None
        try:
            numbers = [float(part) for part in parts[:count]]
        except ValueError:
            return None
        keys = ("x", "y", "z") if count == 3 else ("x", "z")
        return {key: number for key, number in zip(keys, numbers)}

    @staticmethod
    def _clean_player_name(value: str | None) -> str:
        """Keep only the Viking's name, never RCON labels or coordinates."""
        text = str(value or "").strip()
        if not text:
            return ""
        stop = re.search(
            r"\b(?:Steam\s*ID|Position|Zone|Player\s*ID|HP|Public\s+position|Platform\s+name)\s*:",
            text,
            flags=re.IGNORECASE,
        )
        if stop:
            text = text[: stop.start()]
        text = re.sub(r"\s*\([^)]*\)\s*$", "", text)
        text = re.sub(r"^(?:player|viking)\s+", "", text, flags=re.IGNORECASE)
        return text.strip(" \t-|:")[:64]

    def _parse_player_info_line(self, line: str) -> dict[str, Any] | None:
        if not re.search(r"\bSteam\s*ID\s*:", line, flags=re.IGNORECASE):
            return None
        name_match = re.match(r"^(.*?)\s+Steam\s*ID\s*:", line, flags=re.IGNORECASE)
        name = self._clean_player_name(name_match.group(1) if name_match else line)
        if not name:
            # Some crossplay lines start with "Steam ID:". The platform name is
            # then the only human-readable identity in the line.
            name = self._clean_player_name(self._labeled_value(line, "Platform name"))
        if not name or len(name) > 64:
            return None
        player_id = self._labeled_value(line, "Steam ID")
        position_text = self._labeled_value(line, "Position")
        position = self._vector(position_text, 3)
        zone = self._vector(self._labeled_value(line, "Zone"), 2)
        hp_text = self._labeled_value(line, "HP") or ""
        hp_match = re.match(r"^(\d+(?:\.\d+)?)\s*/\s*(\d+(?:\.\d+)?)", hp_text)
        platform_name = self._labeled_value(line, "Platform name")
        public_text = self._labeled_value(line, "Public position")
        player: dict[str, Any] = {
            "name": name,
            "online": True,
            "platform": platform_name or ("Steam" if player_id and player_id.isdigit() else None),
            "sessionSeconds": 0,
            "steamId": player_id,
            "playerId": player_id,
            "position": ", ".join(re.split(r"[\s,]+", position_text.strip().strip("()"))) if position_text else None,
            "coordinates": position,
            "zone": zone,
            "hp": float(hp_match.group(1)) if hp_match else None,
            "maxHp": float(hp_match.group(2)) if hp_match else None,
            "publicPosition": parse_bool(public_text) if public_text is not None else None,
            "platformName": platform_name,
            "raw": line.strip(),
        }
        return {key: value for key, value in player.items() if value is not None}

    def parse_players(self, output: str) -> list[dict[str, Any]]:
        text = (output or "").strip()
        if not text:
            return []
        if text.startswith("[") or text.startswith("{"):
            try:
                data = json.loads(text)
                if isinstance(data, dict):
                    data = data.get("players", data.get("result", []))
                if isinstance(data, list):
                    players = []
                    for item in data:
                        if isinstance(item, str):
                            players.append({"name": item, "online": True})
                        elif isinstance(item, dict):
                            name = item.get("name") or item.get("player") or item.get("username")
                            if not name:
                                continue
                            player = {
                                "name": str(name),
                                "online": bool(item.get("online", True)),
                                "platform": item.get("platform"),
                                "sessionSeconds": parse_int(item.get("sessionSeconds"), 0),
                                "steamId": item.get("steamId") or item.get("playerId") or item.get("id"),
                                "playerId": item.get("playerId") or item.get("steamId") or item.get("id"),
                                "coordinates": self._vector(str(item.get("position") or ""), 3),
                                "zone": self._vector(str(item.get("zone") or ""), 2),
                                "hp": item.get("hp"),
                                "maxHp": item.get("maxHp"),
                            }
                            players.append({key: value for key, value in player.items() if value is not None})
                    return players
            except (json.JSONDecodeError, TypeError):
                pass
        players = []
        for raw in text.splitlines():
            line = raw.strip()
            if not line:
                continue
            lowered = line.lower()
            if lowered.startswith("players") or lowered.startswith("online ") or lowered in {"online", "none"} or "no players" in lowered:
                continue
            line = re.sub(r"^\d+[\).]\s*", "", line)
            line = re.sub(r"^[-*]\s*", "", line)
            parsed = self._parse_player_info_line(line)
            if parsed:
                players.append(parsed)
                continue
            platform = None
            match = re.match(r"^(.*?)\s*\(([^)]+)\)", line)
            if match:
                platform = match.group(2).strip()
            name = self._clean_player_name(line)
            if not name or len(name) > 64:
                continue
            if name.lower() in {"players", "player", "steamid"}:
                continue
            players.append({"name": name, "online": True, "platform": platform, "sessionSeconds": 0})
        return players

    # ------------------------------------------------------------------
    # Known-player registry
    # ------------------------------------------------------------------

    @staticmethod
    def _player_key(player: dict[str, Any]) -> str:
        for field in ("steamId", "playerId"):
            value = str(player.get(field) or "").strip()
            if value:
                return f"{field.lower()}:{value}"
        return "name:" + str(player.get("name") or "").strip().lower()

    def _load_player_registry(self) -> dict[str, dict[str, Any]]:
        try:
            with open(PLAYER_REGISTRY_FILE, "r", encoding="utf-8") as handle:
                data = json.load(handle)
        except FileNotFoundError:
            return {}
        except (OSError, json.JSONDecodeError) as exc:
            log(f"player registry read failed: {exc}")
            return {}
        players = data.get("players") if isinstance(data, dict) else None
        if not isinstance(players, dict):
            return {}
        registry: dict[str, dict[str, Any]] = {}
        for key, value in players.items():
            if not isinstance(value, dict):
                continue
            entry = dict(value)
            entry["name"] = self._clean_player_name(entry.get("name"))
            if not entry["name"]:
                continue
            stored_key = str(key)
            registry[self._player_key(entry) if stored_key.startswith("name:") else stored_key] = entry
        return registry

    def _save_player_registry(self, registry: dict[str, dict[str, Any]]) -> None:
        try:
            os.makedirs(STATE_DIR, exist_ok=True)
            fd, tmp_path = tempfile.mkstemp(prefix=".players.", dir=STATE_DIR)
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump({"players": registry, "updatedAt": now_iso()}, handle, indent=2, ensure_ascii=False)
                handle.write("\n")
            os.chmod(tmp_path, 0o600)
            os.replace(tmp_path, PLAYER_REGISTRY_FILE)
        except OSError as exc:
            log(f"player registry write failed: {exc}")

    def _update_roster(self, online_players: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Remember everyone seen and return online + previously seen players."""
        with self.lock:
            registry = self._load_player_registry()
            stamp = now_iso()
            updated_online: list[dict[str, Any]] = []
            online_keys: set[str] = set()

            for player in online_players:
                if not player.get("online", True) or not player.get("name"):
                    continue
                key = self._player_key(player)
                online_keys.add(key)
                previous = registry.get(key, {})
                entry = dict(player)
                entry["online"] = True
                entry["sessionSeconds"] = parse_int(player.get("sessionSeconds"), 0)
                entry["firstSeen"] = previous.get("firstSeen") or stamp
                entry["lastSeen"] = stamp
                if "admin" in previous:
                    entry["admin"] = previous["admin"]
                registry[key] = entry
                updated_online.append(entry)

            offline: list[dict[str, Any]] = []
            for key, entry in registry.items():
                if key in online_keys:
                    continue
                offline_player = dict(entry)
                offline_player["online"] = False
                offline_player["sessionSeconds"] = 0
                offline_player["lastSeen"] = entry.get("lastSeen") or entry.get("firstSeen") or stamp
                offline.append(offline_player)

            self._save_player_registry(registry)

        offline.sort(key=lambda player: str(player.get("lastSeen") or ""), reverse=True)
        return updated_online + offline

    def players(self) -> list[dict[str, Any]]:
        cached = self._cache_get("players", 5)
        if cached is not None:
            return cached
        cfg = self.get_config()
        if not cfg.get("rconEnabled"):
            known = self._update_roster([])
            self._cache_set("players", known)
            return known
        try:
            output = self._rcon_raw("players", timeout=4.0)
            players = self.parse_players(output)
            self._last_player_count = sum(1 for p in players if p.get("online"))
            roster = self._update_roster(players)
            self._cache_set("players", roster)
            return roster
        except AgentError as exc:
            log(f"player list unavailable: {exc.message}")
            known = self._update_roster([])
            self._cache_set("players", known)
            return known

    def admin_ids(self, force: bool = False) -> list[str]:
        cached = self._cache_get("admins", 10)
        if cached is not None and not force:
            return cached
        if not self.get_config().get("rconEnabled"):
            return []
        try:
            output = self._rcon_raw("adminlist", timeout=4.0)
        except AgentError as exc:
            log(f"admin list unavailable: {exc.message}")
            return []
        ids = []
        for raw in output.splitlines():
            value = raw.strip()
            if not value:
                continue
            lowered = value.lower()
            if lowered.startswith(("admin", "steam", "list", "players online", "there are")):
                continue
            if re.fullmatch(r"[A-Za-z0-9_.:@-]{4,128}", value):
                ids.append(value)
        self._cache_set("admins", ids)
        return ids

    @staticmethod
    def _id_list(output: str) -> list[str]:
        ids = []
        for raw in (output or "").splitlines():
            value = raw.strip()
            if value and re.fullmatch(r"[A-Za-z0-9_.:@-]{4,128}", value):
                ids.append(value)
        return ids

    def _resolve_player_id(self, identity: str) -> str:
        identity = str(identity or "").strip()
        if not identity or "\n" in identity or "\r" in identity or len(identity) > 128:
            raise AgentError(400, "Invalid player identifier", "invalid_player")
        if re.fullmatch(r"[A-Za-z0-9_.:@-]{4,128}", identity):
            return identity
        for player in self.players():
            if str(player.get("name", "")).casefold() == identity.casefold():
                found = str(player.get("playerId") or player.get("steamId") or "").strip()
                if found:
                    return found
        raise AgentError(400, "Player identifier contains unsupported characters", "invalid_player")

    def player_details(self, identity: str) -> dict[str, Any]:
        player_id = self._resolve_player_id(identity)
        output = self._rcon_raw(f"findPlayer {player_id}", timeout=5.0)
        lowered = output.lower()
        if "not found" in lowered or "no player" in lowered:
            raise AgentError(404, f"Player not found: {player_id}", "player_not_found")
        info_line = next((line.strip() for line in output.splitlines() if "Steam ID:" in line), "")
        parsed = self._parse_player_info_line(info_line)
        if not parsed:
            match = next(
                (item for item in self.players() if str(item.get("playerId") or item.get("steamId") or "") == player_id),
                None,
            )
            parsed = dict(match) if match else {"name": identity, "playerId": player_id, "online": True}
        admin_ids = set(self.admin_ids())
        admin = any(
            str(parsed.get(key) or "") in admin_ids
            for key in ("playerId", "steamId", "name")
        )
        parsed["admin"] = admin
        return {
            "player": parsed,
            "admin": admin,
            "raw": output.strip(),
            "source": "rcon",
        }

    def set_player_admin(self, identity: str, enabled: bool) -> dict[str, Any]:
        player_id = self._resolve_player_id(identity)
        command = f"{'addAdmin' if enabled else 'removeAdmin'} {player_id}"
        output = self._rcon_raw(command)
        self._cache_delete("admins")
        self._audit(f"player.admin.{'add' if enabled else 'remove'}", player_id, True)
        return {
            "ok": True,
            "playerId": player_id,
            "admin": bool(enabled),
            "output": output,
        }

    def privileges_response(self) -> dict[str, Any]:
        cfg = self.get_config()
        if not cfg.get("rconEnabled"):
            return {"admins": [], "source": "rcon_disabled"}
        return {"admins": self.admin_ids(), "source": "rcon"}

    def players_response(self) -> dict[str, Any]:
        cfg = self.get_config()
        rcon_enabled = bool(cfg.get("rconEnabled"))
        players = self.players()
        admins: set[str] = set()
        error: str | None = None
        if rcon_enabled:
            try:
                admins = set(self.admin_ids())
            except AgentError as exc:
                error = exc.message
        for player in players:
            player["admin"] = any(
                str(player.get(key) or "") in admins
                for key in ("playerId", "steamId", "name")
            )
        source = "rcon" if rcon_enabled else "rcon_disabled"
        response: dict[str, Any] = {"players": players, "admins": sorted(admins), "source": source}
        if error:
            response["error"] = error
        return response

    def forget_player(self, identity: str) -> dict[str, Any]:
        """Remove a known player from the dashboard roster only.

        No RCON command is sent: this does not kick, ban, or touch save data.
        The player is remembered again if they join and are seen by RCON.
        """
        needle = str(identity or "").strip().lower()
        if not needle or len(needle) > 128 or any(ch in needle for ch in "\r\n"):
            raise AgentError(400, "Invalid player identifier", "invalid_player")
        with self.lock:
            registry = self._load_player_registry()
            removed: dict[str, Any] | None = None
            for key, entry in list(registry.items()):
                candidates = (
                    key,
                    entry.get("name"),
                    entry.get("steamId"),
                    entry.get("playerId"),
                )
                if any(str(value or "").strip().lower() == needle for value in candidates):
                    removed = registry.pop(key)
                    break
            if removed is None:
                raise AgentError(404, f"Player is not in the roster: {identity}", "player_not_found")
            self._save_player_registry(registry)
            self._cache_delete("players")
        name = str(removed.get("name") or identity)
        self._audit("player.forget", name, True)
        return {"ok": True, "player": name, "message": "Removed from dashboard roster"}

    WEBMAP_PATHS = {
        "/map.jpg": "image/jpeg",
        "/fog": "image/png",
        "/state": "application/json",
        "/players": "application/json",
        "/portals": "application/json",
        "/config": "application/json",
    }
    WEBMAP_CACHE_SECONDS = {
        "/map.jpg": 15,
        "/fog": 30,
        "/state": 5,
        "/players": 5,
        "/portals": 30,
        "/config": 60,
    }

    def webmap_get(self, path: str, timeout: float = 8.0) -> dict[str, Any]:
        path = str(path or "")
        if path not in self.WEBMAP_PATHS:
            raise AgentError(400, "Unsupported terrain map path", "invalid_map_path")
        host = str(self.config.get("webmap_host") or "127.0.0.1")
        port = parse_int(self.config.get("webmap_port"), 3000)
        cache_key = f"webmap:{path}"
        cached = self._cache_get(cache_key, self.WEBMAP_CACHE_SECONDS[path])
        if cached is not None:
            return cached
        url = f"http://{host}:{port}{path}"
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            with opener.open(url, timeout=timeout) as response:
                raw = response.read(12 * 1024 * 1024 + 1)
                content_type = response.headers.get("Content-Type", self.WEBMAP_PATHS[path])
        except (urllib.error.URLError, urllib.error.HTTPError, OSError, ValueError) as exc:
            raise AgentError(502, f"Terrain map is unavailable on {host}:{port}: {exc}", "map_unavailable") from exc
        if len(raw) > 12 * 1024 * 1024:
            raise AgentError(502, "Terrain map response is too large", "map_unavailable")
        result = {
            "path": path,
            "contentType": str(content_type).split(";", 1)[0].strip() or self.WEBMAP_PATHS[path],
            "data": base64.b64encode(raw).decode("ascii"),
            "bytes": len(raw),
            "fetchedAt": now_iso(),
        }
        self._cache_set(cache_key, result)
        return result

    def webmap_health(self, force: bool = False) -> dict[str, Any]:
        if not force:
            cached = self._cache_get("webmap_health", 15)
            if cached is not None:
                return cached
        port = parse_int(self.config.get("webmap_port"), 3000)
        result: dict[str, Any] = {"enabled": False, "connected": False, "port": port}
        try:
            self.webmap_get("/state", timeout=3.0)
            result["enabled"] = True
            result["connected"] = True
        except AgentError as exc:
            result["error"] = exc.message
        self._cache_set("webmap_health", result)
        return result

    def kick_player(self, name: str, reason: str | None = None) -> dict[str, Any]:
        name = str(name or "").strip()
        if not name or any(ch in name for ch in "\r\n"):
            raise AgentError(400, "Invalid player name", "invalid_player")
        command = f"kick {name}"
        output = self._rcon_raw(command)
        self._audit("player.kick", name, True)
        return {"ok": True, "output": output}

    def ban_player(self, name: str) -> dict[str, Any]:
        name = str(name or "").strip()
        if not name or any(ch in name for ch in "\r\n"):
            raise AgentError(400, "Invalid player name", "invalid_player")
        output = self._rcon_raw(f"ban {name}")
        self._audit("player.ban", name, True)
        return {"ok": True, "output": output}

    # ------------------------------------------------------------------
    # Backups
    # ------------------------------------------------------------------

    def _backup_dir(self) -> str:
        directory = str(self.config.get("backup_dir"))
        os.makedirs(directory, exist_ok=True)
        return directory

    def _backup_kind(self, name: str) -> str:
        for kind in ("pre-update", "pre-restore", "manual", "auto"):
            if name.startswith(kind):
                return kind
        return "unknown"

    def _backup_meta(self, path: str) -> dict[str, Any]:
        name = os.path.basename(path)
        backup_id = name[:-7] if name.endswith(".tar.gz") else name
        try:
            stat = os.stat(path)
            size = stat.st_size
            created = dt.datetime.fromtimestamp(stat.st_mtime, dt.timezone.utc).isoformat()
        except OSError:
            size = 0
            created = now_iso()
        cfg = self.get_config()
        return {
            "id": backup_id,
            "name": name,
            "sizeBytes": size,
            "createdAt": created,
            "type": self._backup_kind(name),
            "world": cfg.get("worldName"),
            "downloadable": True,
        }

    def list_backups(self) -> list[dict[str, Any]]:
        directory = self._backup_dir()
        paths = glob.glob(os.path.join(directory, "*.tar.gz"))
        backups = [self._backup_meta(path) for path in paths if os.path.isfile(path)]
        backups.sort(key=lambda item: item.get("createdAt", ""), reverse=True)
        return backups

    def backup_file(self, backup_id: str) -> str:
        if not re.fullmatch(r"[A-Za-z0-9._-]{1,160}", backup_id or ""):
            raise AgentError(400, "Invalid backup id", "invalid_backup")
        path = os.path.join(self._backup_dir(), f"{backup_id}.tar.gz")
        if not os.path.isfile(path):
            raise AgentError(404, "Backup not found", "backup_not_found")
        return path

    def create_backup(self, note: str | None = None, kind: str = "manual", skip_save: bool = False) -> dict[str, Any]:
        cfg = self.get_config()
        world = str(cfg.get("worldName") or "Dedicated")
        save_dir = str(cfg.get("saveDir") or self.config.get("saves_dir"))
        if not skip_save and cfg.get("rconEnabled"):
            try:
                self._rcon_raw("save", timeout=5.0)
                time.sleep(1.0)
            except AgentError as exc:
                log(f"pre-backup save failed: {exc.message}")
        world_dir = os.path.join(save_dir, world)
        paths: list[str] = []
        if os.path.isdir(world_dir):
            paths.append(world_dir)
        else:
            for suffix in (".db", ".fwl", ".db.old", ".fwl.old"):
                candidate = os.path.join(save_dir, f"{world}{suffix}")
                if os.path.exists(candidate):
                    paths.append(candidate)
        for name in ("adminlist.txt", "bannedlist.txt", "permittedlist.txt"):
            candidate = os.path.join(save_dir, name)
            if os.path.exists(candidate):
                paths.append(candidate)
        if not paths:
            raise AgentError(404, f"No world files found for {world} in {save_dir}", "world_not_found")
        directory = self._backup_dir()
        stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
        backup_id = f"{kind}-{stamp}"
        suffix = 1
        while os.path.exists(os.path.join(directory, f"{backup_id}.tar.gz")):
            backup_id = f"{kind}-{stamp}-{suffix}"
            suffix += 1
        final_path = os.path.join(directory, f"{backup_id}.tar.gz")
        tmp_path = os.path.join(directory, f".{backup_id}.partial")
        try:
            with tarfile.open(tmp_path, "w:gz") as archive:
                for item in paths:
                    archive.add(item, arcname=os.path.relpath(item, save_dir), recursive=True)
            os.chmod(tmp_path, 0o640)
            ids = self._valheim_ids()
            if ids:
                os.chown(tmp_path, ids[0], ids[1])
            os.replace(tmp_path, final_path)
        finally:
            if os.path.exists(tmp_path):
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass
        meta = self._backup_meta(final_path)
        if note:
            meta["note"] = str(note)[:200]
        self._audit("backup.create", meta["name"], True)
        return meta

    def delete_backup(self, backup_id: str) -> dict[str, Any]:
        path = self.backup_file(backup_id)
        os.unlink(path)
        self._audit("backup.delete", backup_id, True)
        return {"ok": True}

    def restore_backup(self, backup_id: str) -> dict[str, Any]:
        path = self.backup_file(backup_id)
        cfg = self.get_config()
        save_dir = str(cfg.get("saveDir") or self.config.get("saves_dir"))
        self.stop_service()
        temp_root = tempfile.mkdtemp(prefix="restore-", dir=STATE_DIR)
        try:
            self.create_backup("Automatic safety backup before restore", "pre-restore", skip_save=True)
            with tarfile.open(path, "r:gz") as archive:
                try:
                    archive.extractall(path=temp_root, filter="data")
                except TypeError:
                    archive.extractall(path=temp_root)
            top_level = [name for name in os.listdir(temp_root) if name not in {".", ".."}]
            if not top_level:
                raise AgentError(400, "Backup archive is empty", "backup_empty")
            pre_restore = os.path.join(save_dir, f".pre-restore-{int(time.time())}")
            os.makedirs(pre_restore, exist_ok=True)
            for name in top_level:
                source = os.path.join(temp_root, name)
                destination = os.path.join(save_dir, name)
                if os.path.exists(destination):
                    shutil.move(destination, os.path.join(pre_restore, name))
                if os.path.isdir(source):
                    shutil.copytree(source, destination, dirs_exist_ok=True)
                else:
                    shutil.copy2(source, destination)
            ids = self._valheim_ids()
            if ids:
                for name in top_level:
                    chown_tree(os.path.join(save_dir, name), ids[0], ids[1])
            self._audit("backup.restore", backup_id, True)
            self.start_service()
            return {"ok": True, "message": "World restored and server restarted."}
        except Exception as exc:
            self._audit("backup.restore", f"{backup_id}: {exc}", False)
            try:
                self.start_service()
            except AgentError:
                pass
            if isinstance(exc, AgentError):
                raise
            raise AgentError(500, f"Restore failed: {exc}", "restore_failed") from exc
        finally:
            shutil.rmtree(temp_root, ignore_errors=True)

    # ------------------------------------------------------------------
    # Updates
    # ------------------------------------------------------------------

    def _update_cache_path(self) -> str:
        return os.path.join(STATE_DIR, "update.json")

    def _load_update_cache(self) -> dict[str, Any]:
        try:
            with open(self._update_cache_path(), "r", encoding="utf-8") as handle:
                data = json.load(handle)
            return data if isinstance(data, dict) else {}
        except (OSError, json.JSONDecodeError):
            return {}

    def _save_update_cache(self, data: dict[str, Any]) -> None:
        try:
            os.makedirs(STATE_DIR, exist_ok=True)
            tmp = self._update_cache_path() + ".tmp"
            with open(tmp, "w", encoding="utf-8") as handle:
                json.dump(data, handle, indent=2)
            os.chmod(tmp, 0o600)
            os.replace(tmp, self._update_cache_path())
        except OSError as exc:
            log(f"update cache write failed: {exc}")

    def _manifest_paths(self) -> list[str]:
        server_dir = str(self.config.get("server_dir"))
        return [
            os.path.join(server_dir, "steamapps", "appmanifest_896660.acf"),
            os.path.join(os.path.dirname(server_dir), "steamapps", "appmanifest_896660.acf"),
            "/home/valheim/steamapps/appmanifest_896660.acf",
            "/home/valheim/steamcmd/steamapps/appmanifest_896660.acf",
        ]

    def local_build(self) -> str | None:
        for path in self._manifest_paths():
            try:
                with open(path, "r", encoding="utf-8", errors="replace") as handle:
                    content = handle.read()
            except OSError:
                continue
            app = parse_vdf(content).get("AppState")
            if isinstance(app, dict) and app.get("buildid"):
                return str(app["buildid"])
            matches = re.findall(r'"buildid"\s+"(\d+)"', content)
            if matches:
                return str(matches[-1])
        return None

    def _installed_build(self) -> str | None:
        pin = self._read_version_pin()
        if pin.get("channel") == "manifest":
            marker = self._read_installed_marker()
            if marker.get("build"):
                return str(marker["build"])
        return self.local_build()

    def installed_manifest(self) -> str | None:
        pin = self._read_version_pin()
        if pin.get("channel") == "manifest":
            marker = self._read_installed_marker()
            if marker.get("manifest"):
                return str(marker["manifest"])
        depot = str(self.config.get("linux_depot", "896661"))
        for path in self._manifest_paths():
            try:
                with open(path, "r", encoding="utf-8", errors="replace") as handle:
                    content = handle.read()
            except OSError:
                continue
            app = parse_vdf(content).get("AppState")
            if isinstance(app, dict):
                depots = app.get("InstalledDepots")
                if isinstance(depots, dict):
                    entry = depots.get(depot)
                    if isinstance(entry, dict) and entry.get("manifest"):
                        return str(entry["manifest"])
            scoped = re.search(rf'"{re.escape(depot)}"\s*\{{[\s\S]{{0,600}}?"manifest"\s*"(\d+)"', content)
            if scoped:
                return str(scoped.group(1))
        return None

    def _read_version_pin(self) -> dict[str, Any]:
        default = {"channel": "latest", "branch": None, "manifest": None, "version": None, "build": None, "password": None}
        path = str(self.config.get("version_file"))
        try:
            with open(path, "r", encoding="utf-8") as handle:
                data = json.load(handle)
        except (OSError, ValueError):
            return default
        if not isinstance(data, dict) or data.get("channel") not in {"latest", "branch", "manifest"}:
            return default
        result = dict(default)
        for key in ("channel", "branch", "manifest", "version", "build", "password", "updatedAt", "updatedBy"):
            if key in data:
                result[key] = data.get(key)
        return result

    def _write_version_pin(self, data: dict[str, Any], updated_by: str = "dashboard") -> None:
        path = str(self.config.get("version_file"))
        payload: dict[str, Any] = {
            "channel": data.get("channel") or "latest",
            "branch": data.get("branch") or None,
            "manifest": data.get("manifest") or None,
            "version": data.get("version") or None,
            "build": data.get("build") or None,
            "updatedAt": now_iso(),
            "updatedBy": updated_by,
        }
        if data.get("password"):
            payload["password"] = str(data["password"])
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, indent=2)
            handle.write("\n")
        os.chmod(tmp, 0o600)
        os.replace(tmp, path)

    def _read_installed_marker(self) -> dict[str, Any]:
        path = str(self.config.get("installed_version_file"))
        try:
            with open(path, "r", encoding="utf-8") as handle:
                data = json.load(handle)
        except (OSError, ValueError):
            return {}
        return data if isinstance(data, dict) else {}

    def _version_catalog(self) -> dict[str, Any]:
        catalog: dict[str, Any] = {"versions": [], "branches": {}}
        for path in (self.config.get("version_catalog"), self.config.get("version_local_catalog")):
            if not path:
                continue
            try:
                with open(str(path), "r", encoding="utf-8") as handle:
                    data = json.load(handle)
            except (OSError, ValueError):
                continue
            if not isinstance(data, dict):
                continue
            versions = data.get("versions")
            if isinstance(versions, list):
                for entry in versions:
                    if isinstance(entry, dict) and entry.get("manifest"):
                        catalog["versions"].append(entry)
            branches = data.get("branches")
            if isinstance(branches, dict):
                for name, label in branches.items():
                    catalog["branches"][str(name)] = str(label)
        by_manifest: dict[str, dict[str, Any]] = {}
        for entry in catalog["versions"]:
            by_manifest[str(entry["manifest"])] = entry
        catalog["versions"] = list(by_manifest.values())
        return catalog

    def _remember_version(self, entry: dict[str, Any]) -> None:
        if not entry.get("manifest"):
            return
        path = str(self.config.get("version_local_catalog"))
        data: dict[str, Any] = {"versions": []}
        try:
            with open(path, "r", encoding="utf-8") as handle:
                loaded = json.load(handle)
            if isinstance(loaded, dict):
                data = loaded
        except (OSError, ValueError):
            pass
        versions = [item for item in data.get("versions") or [] if isinstance(item, dict)]
        versions = [item for item in versions if str(item.get("manifest")) != str(entry["manifest"])]
        versions.append(entry)
        data["versions"] = versions
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as handle:
            json.dump(data, handle, indent=2)
            handle.write("\n")
        os.replace(tmp, path)

    @staticmethod
    def _label_for_manifest(manifest: Any, catalog: dict[str, Any]) -> str | None:
        if not manifest:
            return None
        for entry in catalog.get("versions") or []:
            if str(entry.get("manifest")) == str(manifest):
                version = str(entry.get("version") or "").strip()
                return version or None
        return None

    @staticmethod
    def _cached_branches(cached: dict[str, Any]) -> dict[str, dict[str, Any]]:
        branches = cached.get("branches")
        if not isinstance(branches, dict):
            return {}
        return {str(name): info for name, info in branches.items() if isinstance(info, dict)}

    def _branches_from_app_info(self, app: dict[str, Any], depot: str) -> dict[str, dict[str, Any]]:
        depots = app.get("depots")
        depot_info = depots.get(depot) if isinstance(depots, dict) and isinstance(depots.get(depot), dict) else {}
        manifests = depot_info.get("manifests")
        manifests = manifests if isinstance(manifests, dict) else {}
        meta = app.get("branches")
        meta = meta if isinstance(meta, dict) else {}
        branches: dict[str, dict[str, Any]] = {}
        for name in sorted(set(manifests) | set(meta)):
            if not isinstance(name, str):
                continue
            info = meta.get(name) if isinstance(meta.get(name), dict) else {}
            manifest_info = manifests.get(name) if isinstance(manifests.get(name), dict) else {}
            manifest = manifest_info.get("gid")
            if not manifest and name == "public":
                alt = manifests.get("default")
                manifest = alt.get("gid") if isinstance(alt, dict) else None
            if not manifest and name == "default":
                alt = manifests.get("public")
                manifest = alt.get("gid") if isinstance(alt, dict) else None
            branches[name] = {
                "build": str(info.get("buildid")) if info.get("buildid") else None,
                "manifest": str(manifest) if manifest else None,
                "description": str(info.get("description") or ""),
                "timeUpdated": str(info.get("timeupdated")) if info.get("timeupdated") else None,
                "passwordRequired": str(info.get("pwdrequired") or "0") == "1",
            }
        return branches

    def update_info(self) -> dict[str, Any]:
        cached = self._load_update_cache()
        pin = self._read_version_pin()
        current = self._installed_build()
        latest = cached.get("latestBuild")
        pinned = pin.get("channel") != "latest"
        version = pin.get("version") if pinned else None
        installed_manifest = self.installed_manifest()
        if not version:
            version = self._label_for_manifest(installed_manifest, self._version_catalog())
        branches = self._cached_branches(cached)
        latest_branch = branches.get("default") or branches.get("public") or {}
        return {
            "currentBuild": current,
            "latestBuild": latest,
            "updateAvailable": bool(not pinned and current and latest and str(current) != str(latest)),
            "lastChecked": cached.get("lastChecked"),
            "branch": pin.get("branch") or cached.get("branch", "public"),
            "error": cached.get("error"),
            "channel": pin.get("channel"),
            "pinned": pinned,
            "version": version,
            "installedManifest": installed_manifest,
            "latestManifest": latest_branch.get("manifest"),
        }

    def check_update(self) -> dict[str, Any]:
        steamcmd = str(self.config.get("steamcmd"))
        if not os.path.exists(steamcmd):
            raise AgentError(500, f"SteamCMD not found at {steamcmd}", "steamcmd_missing")
        user = str(self.config.get("valheim_user", "valheim"))
        app_id = str(self.config.get("app_id", "896660"))
        depot = str(self.config.get("linux_depot", "896661"))
        result = run_command(
            [steamcmd, "+login", "anonymous", "+app_info_print", app_id, "+quit"],
            timeout=180,
            user=user,
        )
        output = (result.stdout or "") + "\n" + (result.stderr or "")
        if result.returncode != 0 and "buildid" not in output.lower():
            raise AgentError(500, (result.stderr or result.stdout or "SteamCMD update check failed").strip()[-800:], "update_check_failed")
        app = parse_app_info(output, app_id)
        branches = self._branches_from_app_info(app, depot)
        default = branches.get("default") or branches.get("public") or {}
        latest = default.get("build")
        if not branches or not latest:
            matches = re.findall(r'"buildid"\s+"(\d+)"', output)
            latest = matches[-1] if matches else latest
            if latest and not branches:
                branches = {"default": {"build": latest, "manifest": None, "description": "", "timeUpdated": None, "passwordRequired": False}}
        data = {
            "latestBuild": latest,
            "branches": branches,
            "lastChecked": now_iso(),
            "branch": "public",
            "error": None if latest else "SteamCMD did not return a build id",
        }
        self._save_update_cache(data)
        self._audit("update.check", f"Latest build: {latest or 'unknown'}", bool(latest))
        return self.update_info()

    def version_info(self, refresh: bool = False) -> dict[str, Any]:
        cached = self._load_update_cache()
        if refresh or not self._cached_branches(cached):
            try:
                self.check_update()
                cached = self._load_update_cache()
            except AgentError as exc:
                log(f"version check failed: {exc.message}")
        branches = self._cached_branches(cached)
        catalog = self._version_catalog()
        pin = self._read_version_pin()
        installed_manifest = self.installed_manifest()
        installed_build = self._installed_build()
        latest_info = branches.get("default") or branches.get("public") or {}

        def version_for(manifest: Any) -> str | None:
            return self._label_for_manifest(manifest, catalog)

        def is_current(option: dict[str, Any]) -> bool:
            if option["channel"] == "latest":
                return pin.get("channel") == "latest"
            if option["channel"] == "branch":
                return pin.get("channel") == "branch" and str(pin.get("branch") or "") == str(option.get("branch") or "")
            return pin.get("channel") == "manifest" and str(pin.get("manifest") or "") == str(option.get("manifest") or "")

        options: list[dict[str, Any]] = []
        latest_option: dict[str, Any] = {
            "id": "latest",
            "channel": "latest",
            "label": "Latest stable",
            "version": version_for(latest_info.get("manifest")),
            "build": latest_info.get("build"),
            "manifest": latest_info.get("manifest"),
            "note": "SteamCMD -beta default",
        }
        latest_option["current"] = is_current(latest_option)
        options.append(latest_option)

        branch_options: list[dict[str, Any]] = []
        for name in sorted(branches):
            if name in {"default", "public"}:
                continue
            info = branches[name]
            version = version_for(info.get("manifest"))
            friendly = catalog.get("branches", {}).get(name) or info.get("description") or name
            label = f"{version} — {friendly}" if version else friendly
            option: dict[str, Any] = {
                "id": f"branch:{name}",
                "channel": "branch",
                "branch": name,
                "label": label,
                "version": version,
                "build": info.get("build"),
                "manifest": info.get("manifest"),
                "note": friendly,
                "passwordRequired": bool(info.get("passwordRequired")),
            }
            option["current"] = is_current(option)
            branch_options.append(option)
        branch_options.sort(key=lambda item: (item.get("version") is None, str(item.get("version") or ""), item["label"]))
        options.extend(branch_options)

        represented = {str(latest_info.get("manifest") or "")}
        for info in branches.values():
            represented.add(str(info.get("manifest") or ""))
        extras = [entry for entry in catalog.get("versions") or [] if str(entry.get("manifest") or "") not in represented]
        extras.sort(key=lambda entry: str(entry.get("released") or ""), reverse=True)
        for entry in extras:
            option = {
                "id": f"manifest:{entry['manifest']}",
                "channel": "manifest",
                "label": f"{entry.get('version')} — pinned build" if entry.get("version") else f"Build {entry['manifest']}",
                "version": entry.get("version"),
                "build": entry.get("build"),
                "manifest": str(entry["manifest"]),
                "note": entry.get("note") or "",
            }
            option["current"] = is_current(option)
            options.append(option)

        installed_version = pin.get("version") if pin.get("channel") in {"branch", "manifest"} else None
        installed_version = installed_version or version_for(installed_manifest)
        installed_label = installed_version or (f"build {installed_build}" if installed_build else "unknown")
        return {
            "pinned": pin.get("channel") != "latest",
            "channel": pin.get("channel"),
            "branch": pin.get("branch"),
            "manifest": pin.get("manifest"),
            "version": installed_version,
            "build": installed_build,
            "label": installed_label,
            "installed": {
                "version": installed_version,
                "build": installed_build,
                "manifest": installed_manifest,
                "channel": pin.get("channel"),
                "branch": pin.get("branch"),
            },
            "latest": {
                "version": version_for(latest_info.get("manifest")),
                "build": latest_info.get("build"),
                "manifest": latest_info.get("manifest"),
            },
            "options": options,
            "lastChecked": cached.get("lastChecked"),
            "error": cached.get("error"),
        }

    def apply_version(self, body: dict[str, Any]) -> dict[str, Any]:
        channel = str(body.get("channel") or "").strip()
        if channel not in {"latest", "branch", "manifest"}:
            raise AgentError(400, "channel must be latest, branch or manifest", "invalid_version")
        cached = self._load_update_cache()
        branches = self._cached_branches(cached)
        if channel in {"latest", "branch"} and not branches:
            try:
                self.check_update()
                branches = self._cached_branches(self._load_update_cache())
            except AgentError as exc:
                raise AgentError(503, f"Could not read Steam branches: {exc.message}", "version_check_failed") from exc
        catalog = self._version_catalog()
        pin = self._read_version_pin()
        previous = dict(pin)
        password = str(body.get("password") or "").strip() or None

        if channel == "latest":
            info = branches.get("default") or branches.get("public") or {}
            target = {
                "channel": "latest",
                "branch": None,
                "manifest": None,
                "version": self._label_for_manifest(info.get("manifest"), catalog),
                "build": info.get("build"),
            }
            label = target["version"] or "latest stable"
        elif channel == "branch":
            branch = str(body.get("branch") or "").strip()
            if not re.fullmatch(r"[A-Za-z0-9._-]{1,40}", branch):
                raise AgentError(400, "Invalid branch name", "invalid_branch")
            info = branches.get(branch)
            if not info:
                raise AgentError(400, f"Steam branch '{branch}' is not available", "unknown_branch")
            if info.get("passwordRequired") and not password:
                raise AgentError(400, f"Steam branch '{branch}' requires a password", "branch_password_required")
            target = {
                "channel": "branch",
                "branch": branch,
                "manifest": info.get("manifest"),
                "password": password if info.get("passwordRequired") else None,
                "version": self._label_for_manifest(info.get("manifest"), catalog),
                "build": info.get("build"),
            }
            label = target["version"] or f"{branch} ({info.get('build') or 'unknown build'})"
        else:
            manifest = str(body.get("manifest") or "").strip()
            if not re.fullmatch(r"\d{10,20}", manifest):
                raise AgentError(400, "Manifest must be a numeric Steam manifest id", "invalid_manifest")
            entry = next((item for item in catalog.get("versions") or [] if str(item.get("manifest")) == manifest), None)
            requested = str(body.get("version") or "").strip()
            if requested and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 ._+-]{0,39}", requested):
                raise AgentError(400, "Version label contains unsupported characters", "invalid_version_label")
            version_label = requested or (str(entry.get("version")) if entry and entry.get("version") else None)
            target = {
                "channel": "manifest",
                "branch": None,
                "manifest": manifest,
                "version": version_label,
                "build": str(entry.get("build")) if entry and entry.get("build") else None,
            }
            label = version_label or f"build {manifest}"

        if (
            pin.get("channel") == target["channel"]
            and (pin.get("branch") or None) == (target.get("branch") or None)
            and (pin.get("manifest") or None) == (target.get("manifest") or None)
            and (pin.get("password") or None) == (target.get("password") or None)
        ):
            marker = self._read_installed_marker()
            if channel == "manifest" and marker.get("manifest") == target.get("manifest"):
                return {"ok": True, "message": f"Server is already on {label}.", "version": self.version_info()}
            if channel in {"latest", "branch"} and target.get("build") and str(self.local_build() or "") == str(target["build"]):
                return {"ok": True, "message": f"Server is already on {label}.", "version": self.version_info()}

        if channel == "manifest":
            self._remember_version({
                "version": target.get("version") or f"Build {target['manifest']}",
                "manifest": target["manifest"],
                "build": target.get("build"),
                "note": "Pinned from the dashboard.",
            })

        self.stop_service()
        try:
            self.create_backup(f"Before switching to {label}", "pre-version", skip_save=True)
        except AgentError as exc:
            log(f"pre-version backup failed: {exc.message}")

        try:
            self._write_version_pin(target)
            steam_update = str(self.config.get("steam_update_script"))
            if not os.access(steam_update, os.X_OK):
                raise AgentError(500, f"{steam_update} is missing or not executable", "steamcmd_missing")
            result = run_command([steam_update], timeout=3600)
            if result.returncode != 0:
                detail = (result.stderr or result.stdout or "SteamCMD version change failed").strip()[-1200:]
                raise AgentError(500, detail, "version_change_failed")
            with self.cache_lock:
                self._cache.pop("rcon_health", None)
            self.start_service()
            current = self.installed_manifest()
            self._audit("version.apply", f"Switched to {label}" + (f" (manifest {current})" if current else ""), True)
            return {
                "ok": True,
                "message": f"Server switched to {label} and restarted.",
                "version": self.version_info(),
            }
        except Exception as exc:
            self._audit("version.apply", str(exc), False)
            try:
                self._write_version_pin(previous, updated_by="rollback")
            except OSError:
                log("could not restore the previous version pin")
            try:
                self.start_service()
            except AgentError:
                pass
            if isinstance(exc, AgentError):
                raise
            raise AgentError(500, f"Version change failed: {exc}", "version_change_failed") from exc


    def apply_update(self) -> dict[str, Any]:
        pin = self._read_version_pin()
        if pin.get("channel") != "latest":
            label = pin.get("version") or pin.get("branch") or pin.get("manifest") or "a pinned build"
            raise AgentError(
                409,
                f"The server is pinned to {label}. Return to latest stable before applying updates.",
                "version_pinned",
            )
        cfg = self.get_config()
        user = str(self.config.get("valheim_user", "valheim"))
        server_dir = str(self.config.get("server_dir"))
        steam_update = str(self.config.get("steam_update_script"))
        steamcmd = str(self.config.get("steamcmd"))
        self.stop_service()
        try:
            self.create_backup("Automatic safety backup before update", "pre-update", skip_save=True)
        except AgentError as exc:
            log(f"pre-update backup failed: {exc.message}")
        try:
            if os.path.exists(steam_update):
                # Run as root: the script drops to the valheim user itself.
                result = run_command([steam_update], timeout=1800)
            elif os.path.exists(steamcmd):
                result = run_command(
                    [steamcmd, "+force_install_dir", server_dir, "+login", "anonymous", "+app_update", "896660", "validate", "+quit"],
                    timeout=1800,
                    user=user,
                )
            else:
                raise AgentError(500, "Neither valheim-steam-update nor SteamCMD was found", "steamcmd_missing")
            if result.returncode != 0:
                detail = (result.stderr or result.stdout or "Steam update failed").strip()[-1000:]
                raise AgentError(500, detail, "update_failed")
            with self.cache_lock:
                self._cache.pop("rcon_health", None)
            self.start_service()
            current = self.local_build()
            cached = self._load_update_cache()
            cached.update({"latestBuild": current or cached.get("latestBuild"), "lastChecked": now_iso(), "error": None})
            self._save_update_cache(cached)
            self._audit("update.apply", f"Updated to build {current or 'unknown'}", True)
            return {"ok": True, "message": f"Server updated to build {current or 'latest'} and restarted."}
        except Exception as exc:
            self._audit("update.apply", str(exc), False)
            try:
                self.start_service()
            except AgentError:
                pass
            if isinstance(exc, AgentError):
                raise
            raise AgentError(500, f"Update failed: {exc}", "update_failed") from exc

    # ------------------------------------------------------------------
    # Lifecycle
    # ------------------------------------------------------------------

    def wait_for_state(self, wanted: set[str], timeout: int = 90) -> dict[str, Any]:
        deadline = time.time() + timeout
        last = None
        while time.time() < deadline:
            last = self.service_status()
            if last.get("state") in wanted:
                return last
            time.sleep(1.0)
        raise AgentError(504, f"Timed out waiting for service state {sorted(wanted)} (last: {last})", "state_timeout")

    def start_service(self) -> dict[str, Any]:
        current = self.service_status()
        if current.get("state") == "running":
            return current
        self._systemctl("start", str(self.config.get("service")), timeout=600)
        result = self.wait_for_state({"running"}, timeout=600)
        self._audit("server.start", "Server started", True)
        return result

    def stop_service(self) -> dict[str, Any]:
        current = self.service_status()
        if current.get("state") == "stopped":
            return current
        self._systemctl("stop", str(self.config.get("service")), timeout=90)
        result = self.wait_for_state({"stopped"}, timeout=120)
        self._audit("server.stop", "Server stopped", True)
        return result

    def restart_service(self) -> dict[str, Any]:
        self._systemctl("restart", str(self.config.get("service")), timeout=600)
        result = self.wait_for_state({"running"}, timeout=600)
        self._audit("server.restart", "Server restarted", True)
        return result

    def do_action(self, action: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
        body = body or {}
        if action == "start":
            self.start_service()
            return {"ok": True, "message": "Server started"}
        if action == "stop":
            self.stop_service()
            return {"ok": True, "message": "Server stopped"}
        if action == "restart":
            self.restart_service()
            return {"ok": True, "message": "Server restarted"}
        if action == "save":
            if not self.get_config().get("rconEnabled"):
                raise AgentError(409, "Manual save needs RCON. Install the RCON plugin to enable it.", "rcon_disabled")
            output = self._rcon_raw("save")
            self._audit("server.save", "Manual world save", True)
            return {"ok": True, "message": "World save requested", "output": output}
        if action == "backup":
            backup = self.create_backup(str(body.get("note") or "Manual backup"), "manual")
            return {"ok": True, "backup": backup, "message": "Manual backup created"}
        if action == "check-update":
            update = self.check_update()
            return {"ok": True, "update": update, "message": "Update check complete"}
        if action == "update":
            return self.apply_update()
        raise AgentError(404, f"Unknown action: {action}", "unknown_action")

    def status(self) -> dict[str, Any]:
        cfg = self.get_config()
        service = self.service_status()
        host = self.host_metrics()
        players = self.players()
        rcon = self.rcon_health()
        world = self.world_info(cfg)
        update = self.update_info()
        last_save = self.last_save_time()
        next_save = None
        if last_save:
            try:
                next_save = (
                    dt.datetime.fromisoformat(last_save.replace("Z", "+00:00"))
                    + dt.timedelta(seconds=int(cfg.get("saveInterval") or 1800))
                ).isoformat()
            except ValueError:
                next_save = None
        backups = self.list_backups()
        return {
            "service": service,
            "config": self.public_config(),
            "world": world,
            "players": players,
            "rcon": rcon,
            "update": update,
            "host": host,
            "lastSave": last_save,
            "nextSaveAt": next_save,
            "lastBackup": backups[0] if backups else None,
            "agent": {
                "version": VERSION,
                "hostname": socket.gethostname(),
                "platform": _platform_string(),
                "startedAt": self.started_at,
            },
            "fetchedAt": now_iso(),
        }

def _platform_string() -> str:
    try:
        with open("/etc/os-release", "r", encoding="utf-8") as handle:
            for line in handle:
                if line.startswith("PRETTY_NAME="):
                    return line.split("=", 1)[1].strip().strip('"')
    except OSError:
        pass
    try:
        return f"{os.uname().sysname} {os.uname().release}"
    except OSError:
        return "Linux"


class UnixHTTPServer(socketserver.ThreadingUnixStreamServer):
    daemon_threads = True
    allow_reuse_address = False
    request_queue_size = 64

    def __init__(self, address: str, handler, agent: Agent):
        self.agent = agent
        super().__init__(address, handler)


class AgentHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = f"ValheimAgent/{VERSION}"
    sys_version = ""
    server_name = "valheim-agent"
    server_port = 0

    @property
    def agent(self) -> Agent:
        return self.server.agent  # type: ignore[attr-defined]

    def address_string(self) -> str:
        return "unix"

    def log_message(self, fmt: str, *args: Any) -> None:
        if os.environ.get("VCC_AGENT_QUIET") == "1":
            return
        log(f"http {self.command} {self.path} - {fmt % args}")

    def _send_json(self, status: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            self.close_connection = True

    def _require_auth(self) -> None:
        expected = str(self.agent.config.get("token", ""))
        header = self.headers.get("Authorization", "")
        if not expected or not header.startswith("Bearer "):
            raise AgentError(401, "Unauthorized", "unauthorized")
        provided = header[7:].strip()
        if not hmac.compare_digest(provided, expected):
            raise AgentError(401, "Unauthorized", "unauthorized")

    def _read_json(self) -> dict[str, Any]:
        length = parse_int(self.headers.get("Content-Length"), 0)
        if length <= 0:
            return {}
        if length > 1024 * 1024:
            raise AgentError(413, "Request body too large", "body_too_large")
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise AgentError(400, "Invalid JSON body", "invalid_json") from exc
        if not isinstance(data, dict):
            raise AgentError(400, "JSON body must be an object", "invalid_json")
        return data

    def _stream_logs(self) -> None:
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache, no-transform")
            self.send_header("Connection", "close")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()
            self.close_connection = True
            self.wfile.write(b": connected\n\n")
            self.wfile.flush()

            def write(text: str) -> None:
                self.wfile.write(text.encode("utf-8"))
                self.wfile.flush()

            self.agent.stream_logs(write)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _stream_backup(self, backup_id: str) -> None:
        path = self.agent.backup_file(backup_id)
        try:
            size = os.path.getsize(path)
            self.send_response(200)
            self.send_header("Content-Type", "application/gzip")
            self.send_header("Content-Length", str(size))
            self.send_header("Content-Disposition", f'attachment; filename="{os.path.basename(path)}"')
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.close_connection = True
            with open(path, "rb") as handle:
                while True:
                    chunk = handle.read(1024 * 256)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _route(self, method: str) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)
        try:
            if path == "/health" and method == "GET":
                self._send_json(200, {"ok": True, "version": VERSION, "mode": "agent"})
                return
            self._require_auth()

            if method == "GET" and path == "/status":
                self._send_json(200, self.agent.status())
                return
            if method == "GET" and path == "/metrics":
                self._send_json(200, self.agent.metrics())
                return
            if method == "GET" and path == "/logs":
                lines = parse_int(query.get("lines", ["300"])[0], 300)
                self._send_json(200, {"entries": self.agent.logs(max(20, min(lines, 2000)))})
                return
            if method == "GET" and path == "/logs/stream":
                self._stream_logs()
                return
            if method == "GET" and path == "/config":
                self._send_json(200, {"config": self.agent.public_config()})
                return
            if method == "PUT" and path == "/config":
                body = self._read_json()
                result = self.agent.update_config(body)
                self._send_json(200, result)
                return
            if method == "GET" and path == "/backups":
                self._send_json(200, {"backups": self.agent.list_backups()})
                return
            if method == "POST" and path == "/backups":
                body = self._read_json()
                backup = self.agent.create_backup(str(body.get("note") or "Manual backup"), "manual")
                self._send_json(200, {"ok": True, "backup": backup})
                return
            backup_download = re.match(r"^/backups/([^/]+)/download$", path)
            if method == "GET" and backup_download:
                self._stream_backup(urllib.parse.unquote(backup_download.group(1)))
                return
            backup_restore = re.match(r"^/backups/([^/]+)/restore$", path)
            if method == "POST" and backup_restore:
                result = self.agent.restore_backup(urllib.parse.unquote(backup_restore.group(1)))
                self._send_json(200, result)
                return
            backup_item = re.match(r"^/backups/([^/]+)$", path)
            if method == "DELETE" and backup_item:
                result = self.agent.delete_backup(urllib.parse.unquote(backup_item.group(1)))
                self._send_json(200, result)
                return
            if method == "GET" and path == "/players":
                self._send_json(200, self.agent.players_response())
                return
            if method == "GET" and path == "/privileges":
                self._send_json(200, self.agent.privileges_response())
                return
            player_details = re.match(r"^/players/([^/]+)/details$", path)
            if method == "GET" and player_details:
                identity = urllib.parse.unquote(player_details.group(1))
                self._send_json(200, self.agent.player_details(identity))
                return
            player_admin = re.match(r"^/players/([^/]+)/admin$", path)
            if method == "POST" and player_admin:
                identity = urllib.parse.unquote(player_admin.group(1))
                body = self._read_json()
                if "enabled" not in body:
                    raise AgentError(400, "enabled is required", "invalid_request")
                result = self.agent.set_player_admin(identity, parse_bool(body.get("enabled")))
                self._send_json(200, result)
                return
            forget_match = re.match(r"^/players/([^/]+)$", path)
            if method == "DELETE" and forget_match:
                identity = urllib.parse.unquote(forget_match.group(1))
                self._send_json(200, self.agent.forget_player(identity))
                return
            player_action = re.match(r"^/players/([^/]+)/(kick|ban)$", path)
            if method == "POST" and player_action:
                name = urllib.parse.unquote(player_action.group(1))
                body = self._read_json()
                if player_action.group(2) == "kick":
                    result = self.agent.kick_player(name, body.get("reason"))
                else:
                    result = self.agent.ban_player(name)
                self._send_json(200, result)
                return
            if method == "GET" and path == "/map/health":
                self._send_json(200, {"map": self.agent.webmap_health(force=True)})
                return
            map_match = re.match(r"^/map/(image|fog|state|players|portals|config)$", path)
            if method == "GET" and map_match:
                names = {
                    "image": "/map.jpg",
                    "fog": "/fog",
                    "state": "/state",
                    "players": "/players",
                    "portals": "/portals",
                    "config": "/config",
                }
                self._send_json(200, self.agent.webmap_get(names[map_match.group(1)]))
                return
            if method == "GET" and path == "/rcon/health":
                self._send_json(200, {"rcon": self.agent.rcon_health(force=True)})
                return
            if method == "POST" and path == "/rcon/test":
                self._send_json(200, {"rcon": self.agent.rcon_health(force=True)})
                return
            if method == "POST" and path == "/rcon":
                body = self._read_json()
                self._send_json(200, self.agent.rcon_command(str(body.get("command") or "")))
                return
            if method == "GET" and path == "/versions":
                refresh = query.get("refresh", ["0"])[0].lower() in {"1", "true", "yes"}
                self._send_json(200, {"version": self.agent.version_info(refresh=refresh)})
                return
            if method == "POST" and path == "/versions/apply":
                body = self._read_json()
                self._send_json(200, self.agent.apply_version(body))
                return
            if method == "GET" and path == "/updates":
                self._send_json(200, {"update": self.agent.update_info()})
                return
            if method == "POST" and path == "/updates/check":
                self._send_json(200, {"update": self.agent.check_update()})
                return
            if method == "GET" and path == "/audit":
                limit = parse_int(query.get("limit", ["80"])[0], 80)
                self._send_json(200, {"entries": self.agent.audit_entries(max(1, min(limit, 400)))})
                return
            if method == "GET" and path == "/system":
                self._send_json(200, self.agent.host_metrics())
                return
            action_match = re.match(r"^/actions/([a-z-]+)$", path)
            if method == "POST" and action_match:
                body = self._read_json()
                result = self.agent.do_action(action_match.group(1), body)
                self._send_json(200, result)
                return
            raise AgentError(404, "Agent route not found", "not_found")
        except AgentError as exc:
            self._send_json(exc.status, {"error": exc.message, "code": exc.code})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:  # pragma: no cover - defensive boundary
            log(f"unhandled request error: {exc!r}")
            self._send_json(500, {"error": "Internal agent error", "code": "internal_error"})

    def do_GET(self) -> None:  # noqa: N802
        self._route("GET")

    def do_POST(self) -> None:  # noqa: N802
        self._route("POST")

    def do_PUT(self) -> None:  # noqa: N802
        self._route("PUT")

    def do_DELETE(self) -> None:  # noqa: N802
        self._route("DELETE")


def main() -> int:
    os.umask(0o007)
    agent = Agent()
    socket_path = str(agent.config.get("socket", "/run/valheim-agent/agent.sock"))
    os.makedirs(os.path.dirname(socket_path), exist_ok=True)
    try:
        if os.path.exists(socket_path):
            os.unlink(socket_path)
    except OSError as exc:
        log(f"could not remove stale socket: {exc}")
    server = UnixHTTPServer(socket_path, AgentHandler, agent)
    try:
        os.chmod(socket_path, 0o660)
        gid = int(agent.config.get("socket_group_gid", 1000))
        os.chown(socket_path, 0, gid)
    except OSError as exc:
        log(f"could not set socket ownership: {exc}")
    log(f"Valheim agent {VERSION} listening on {socket_path}")
    log(f"agent token: {agent.config.get('token')}")

    def stop(_signum, _frame):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    try:
        server.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        try:
            os.unlink(socket_path)
        except OSError:
            pass
        log("Valheim agent stopped")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
