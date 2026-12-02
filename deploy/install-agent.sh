#!/usr/bin/env bash
# Install/upgrade the Valheim Command Center host agent and launcher.
# Run as root on the Valheim host:
#   sudo bash /path/to/kit/deploy/install-agent.sh
set -euo pipefail

if [[ ${EUID} -ne 0 ]]; then
  echo "This script must run as root (use sudo)." >&2
  exit 1
fi

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR=/opt/valheim-agent
CONFIG_DIR=/etc/valheim-agent
CONFIG_FILE="${CONFIG_DIR}/config.json"
STATE_DIR=/var/lib/valheim-agent
SOCKET_DIR=/run/valheim-agent
SOCKET_FILE="${SOCKET_DIR}/agent.sock"
ENV_FILE=/etc/valheim/server.env
START_SCRIPT=/usr/local/bin/valheim-start
SERVICE_FILE=/etc/systemd/system/valheim-agent.service
DROPIN_DIR=/etc/systemd/system/valheim.service.d
DASHBOARD_GID="${DASHBOARD_GID:-1000}"
STAMP="$(date +%Y%m%d-%H%M%S)"

fail() { echo "ERROR: $*" >&2; exit 1; }
note() { echo "  $*"; }

echo "==> Checking the Valheim host layout"
[[ -f /home/valheim/server/valheim_server.x86_64 ]] || fail "/home/valheim/server/valheim_server.x86_64 not found"
[[ -d /home/valheim/saves ]] || fail "/home/valheim/saves not found"
[[ -f "$ENV_FILE" ]] || fail "$ENV_FILE not found; create it before installing the agent"
[[ -f "$START_SCRIPT" ]] || fail "$START_SCRIPT not found"
[[ -x /usr/local/bin/valheim-steam-update ]] || note "warning: /usr/local/bin/valheim-steam-update is missing; update checks will not work"
[[ -x /home/valheim/steamcmd/steamcmd.sh ]] || note "warning: SteamCMD not found at /home/valheim/steamcmd/steamcmd.sh"

echo "==> Preparing the dashboard socket group (GID ${DASHBOARD_GID})"
if getent group "${DASHBOARD_GID}" >/dev/null; then
  DASHBOARD_GROUP="$(getent group "${DASHBOARD_GID}" | cut -d: -f1)"
  note "Using existing group ${DASHBOARD_GROUP} (GID ${DASHBOARD_GID})"
else
  groupadd -g "${DASHBOARD_GID}" valheim-dashboard
  DASHBOARD_GROUP=valheim-dashboard
  note "Created group valheim-dashboard (GID ${DASHBOARD_GID})"
fi

echo "==> Creating agent directories"
install -d -m 0755 -o root -g root "$APP_DIR"
install -d -m 0750 -o root -g root "$CONFIG_DIR"
install -d -m 0700 -o root -g root "$STATE_DIR"
install -d -m 0770 -o root -g "$DASHBOARD_GROUP" "$SOCKET_DIR"

echo "==> Backing up current configuration"
if [[ -f "$CONFIG_FILE" ]]; then
  cp -a "$CONFIG_FILE" "${CONFIG_FILE}.bak.${STAMP}"
  note "Saved ${CONFIG_FILE}.bak.${STAMP}"
fi
if [[ -f "$START_SCRIPT" ]]; then
  cp -a "$START_SCRIPT" "${START_SCRIPT}.bak.${STAMP}"
  if [[ ! -f "${START_SCRIPT}.vanilla" ]]; then
    cp -a "$START_SCRIPT" "${START_SCRIPT}.vanilla"
    note "Saved the original launcher as ${START_SCRIPT}.vanilla"
  fi
fi
cp -a "$ENV_FILE" "${ENV_FILE}.bak.${STAMP}"
note "Saved ${ENV_FILE}.bak.${STAMP}"

echo "==> Installing the launcher"
install -m 0755 -o root -g root "${SCRIPT_DIR}/valheim-start" "$START_SCRIPT"
bash -n "$START_SCRIPT"
if [[ -f "${SCRIPT_DIR}/valheim-steam-update" ]]; then
  install -m 0755 -o root -g root "${SCRIPT_DIR}/valheim-steam-update" /usr/local/bin/valheim-steam-update
  note "Installed /usr/local/bin/valheim-steam-update"
fi

echo "==> Preparing the server version pin"
install -d -m 0750 -o root -g root /etc/valheim
if [[ ! -f /etc/valheim/version.json ]]; then
  python3 - <<'PY'
import json

path = "/etc/valheim/version.json"
with open(path, "w", encoding="utf-8") as handle:
    json.dump({"channel": "latest"}, handle, indent=2)
    handle.write("\n")
PY
  chmod 600 /etc/valheim/version.json
  note "Created /etc/valheim/version.json (latest stable)"
else
  note "Keeping the existing /etc/valheim/version.json"
fi

echo "==> Completing /etc/valheim/server.env defaults"
ensure_env() {
  local key="$1" value="$2"
  if ! grep -qE "^[[:space:]]*${key}=" "$ENV_FILE"; then
    printf '%s=%s\n' "$key" "$value" >> "$ENV_FILE"
    note "Added ${key}"
  fi
}
ensure_env SERVER_PUBLIC 0
ensure_env CROSSPLAY 1
ensure_env SAVEDIR /home/valheim/saves
ensure_env SAVE_INTERVAL 1800
ensure_env BACKUPS 4
ensure_env BACKUPSHORT 120
ensure_env BACKUPLONG 720
ensure_env EXTRA_ARGS ""
ensure_env WORLD_PRESET ""
ensure_env WORLD_MODIFIERS ""
ensure_env WORLD_KEYS ""
ensure_env RCON_ENABLED 0
ensure_env RCON_PORT 2460

for key in SERVER_NAME SERVER_PORT WORLD_NAME SERVER_PASS; do
  grep -qE "^[[:space:]]*${key}=" "$ENV_FILE" || fail "$key is missing from $ENV_FILE"
done

# Keep the password out of world-readable files and out of `ps` for non-root users.
chmod 600 "$ENV_FILE"
chown root:root "$ENV_FILE"
chmod 750 /etc/valheim
chown root:root /etc/valheim

echo "==> Reading the current world name"
WORLD_NAME="$(grep -E '^[[:space:]]*WORLD_NAME=' "$ENV_FILE" | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//')"
[[ -n "$WORLD_NAME" ]] || WORLD_NAME=Dedicated
note "World: ${WORLD_NAME}"

echo "==> Preparing the agent token"
TOKEN="$(python3 - "$CONFIG_FILE" <<'PY'
import json
import sys
try:
    with open(sys.argv[1], "r", encoding="utf-8") as handle:
        token = str(json.load(handle).get("token", "")).strip()
except (OSError, ValueError, TypeError):
    token = ""
print(token)
PY
)"
if [[ -z "$TOKEN" ]]; then
  TOKEN="$(python3 - <<'PY'
import secrets
print(secrets.token_hex(32))
PY
)"
  note "Generated a new agent token"
else
  note "Keeping the existing agent token"
fi
umask 077
printf '%s\n' "$TOKEN" > /root/valheim-agent-token.txt
chmod 600 /root/valheim-agent-token.txt
note "Token saved to /root/valheim-agent-token.txt"

echo "==> Writing the agent configuration"
python3 - "$CONFIG_FILE" "$TOKEN" "$WORLD_NAME" "$DASHBOARD_GID" <<'PY'
import json
import os
import sys

path, token, world_name, gid = sys.argv[1:5]
config = {
    "token": token,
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
    "version_local_catalog": "/var/lib/valheim-agent/versions.local.json",
    "app_id": "896660",
    "linux_depot": "896661",
    "backup_dir": "/home/valheim/backups/dashboard",
    "rcon_host": "127.0.0.1",
    "rcon_port": 2460,
    "rcon_password_file": "/etc/valheim-agent/rcon.password",
    "webmap_host": "127.0.0.1",
    "webmap_port": 3000,
    "world_name": world_name,
    "socket": "/run/valheim-agent/agent.sock",
    "valheim_user": "valheim",
    "valheim_group": "valheim",
    "socket_group_gid": int(gid),
    "history_size": 120,
    "log_lines": 300,
}
with open(path, "w", encoding="utf-8") as handle:
    json.dump(config, handle, indent=2)
    handle.write("\n")
os.chmod(path, 0o600)
PY

echo "==> Installing the agent"
install -m 0755 -o root -g root "${SCRIPT_DIR}/../agent/agent.py" "${APP_DIR}/agent.py"
install -m 0644 -o root -g root "${SCRIPT_DIR}/../agent/valheim-versions.json" "${APP_DIR}/valheim-versions.json"
note "Installed the server version catalog"
cat > "${APP_DIR}/README.txt" <<'EOF'
Valheim Command Center host agent.
Managed by /path/to/kit/deploy/install-agent.sh.
Configuration: /etc/valheim-agent/config.json
Service:       systemctl status valheim-agent
Socket:        /run/valheim-agent/agent.sock (root:valheim-dashboard, 0660)
EOF

echo "==> Installing the systemd unit and Valheim hardening drop-in"
install -m 0644 -o root -g root "${SCRIPT_DIR}/valheim-agent.service" "$SERVICE_FILE"
install -d -m 0755 -o root -g root "$DROPIN_DIR"
install -m 0644 -o root -g root "${SCRIPT_DIR}/10-valheim-hardening.conf" "${DROPIN_DIR}/10-command-center-hardening.conf"

echo "==> Starting the agent"
systemctl daemon-reload
systemctl enable valheim-agent.service >/dev/null
systemctl restart valheim-agent.service

for _ in $(seq 1 30); do
  [[ -S "$SOCKET_FILE" ]] && break
  sleep 0.5
done
[[ -S "$SOCKET_FILE" ]] || {
  journalctl -u valheim-agent.service -n 40 --no-pager >&2 || true
  fail "agent socket was not created"
}

if command -v curl >/dev/null 2>&1; then
  HEALTH="$(curl -fsS --unix-socket "$SOCKET_FILE" http://localhost/health || true)"
  [[ "$HEALTH" == *'"ok": true'* ]] || fail "agent health check failed: ${HEALTH:-no response}"
  note "Agent health: ${HEALTH}"
fi

echo
echo "============================================================"
echo " Valheim Command Center agent installed"
echo "============================================================"
echo " Agent token (also in /root/valheim-agent-token.txt):"
echo
echo "   ${TOKEN}"
echo
echo " Next steps:"
echo "   1. Import /path/to/kit/deploy/casaos-compose.yml"
echo "      in CasaOS (or run it with docker compose)."
echo "   2. Open http://<host-ip>:8080 and complete setup with the token above."
echo "   3. Use a strong dashboard password and enable TOTP."
echo "   4. Restart valheim.service when convenient to apply ProtectProc=invisible."
echo
echo " RCON is optional and not installed yet. See deploy/README.md."
echo "============================================================"

# Do not print or restart the game server here. A restart disconnects players.
if systemctl is-active --quiet valheim.service; then
  echo " valheim.service is running; hardening takes effect on its next restart."
fi
