#!/usr/bin/env bash
# Install server-side BepInEx + ValheimRcon on the existing bare-metal server.
# No client mods are required. Run as root:
#   sudo bash /path/to/kit/deploy/install-rcon.sh
#
# Rollback at any time with:
#   sudo bash /path/to/kit/deploy/disable-rcon.sh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ ${EUID} -ne 0 ]]; then
  echo "This script must run as root (use sudo)." >&2
  exit 1
fi

FORCE=0
if [[ "${1:-}" == "--yes" || "${1:-}" == "-y" ]]; then
  FORCE=1
fi

SERVER_DIR=/home/valheim/server
ENV_FILE=/etc/valheim/server.env
AGENT_CONFIG=/etc/valheim-agent/config.json
RCON_PASSWORD_FILE=/etc/valheim-agent/rcon.password
RCON_PORT=2460
SERVICE=valheim.service
STAMP="$(date +%Y%m%d-%H%M%S)"
BEPINEX_URL="https://thunderstore.io/package/download/denikson/BepInExPack_Valheim/5.4.2360/"
RCON_URL="https://thunderstore.io/package/download/Tristan/ValheimRcon/1.6.4/"
TMP=""
STOPPED=0

fail() { echo "ERROR: $*" >&2; restart_on_error; exit 1; }
note() { echo "  $*"; }
cleanup() { [[ -n "$TMP" && -d "$TMP" ]] && rm -rf "$TMP"; }
restart_on_error() {
  if [[ $STOPPED -eq 1 ]]; then
    echo "Install failed while the server was stopped. Attempting to restart ${SERVICE}..." >&2
    systemctl start "$SERVICE" || true
  fi
}
trap cleanup EXIT
trap restart_on_error ERR

set_env() {
  local key="$1" value="$2"
  python3 - "$ENV_FILE" "$key" "$value" <<'PY'
import sys

path, key, value = sys.argv[1:4]
try:
    with open(path, "r", encoding="utf-8") as handle:
        lines = handle.read().splitlines()
except FileNotFoundError:
    lines = []
out = []
found = False
for line in lines:
    if line.strip().startswith(key + "="):
        out.append(f"{key}={value}")
        found = True
    else:
        out.append(line)
if not found:
    out.append(f"{key}={value}")
with open(path, "w", encoding="utf-8") as handle:
    handle.write("\n".join(out) + "\n")
PY
}

echo "==> Checking prerequisites"
[[ -f "${SERVER_DIR}/valheim_server.x86_64" ]] || fail "${SERVER_DIR}/valheim_server.x86_64 not found"
[[ -f "$ENV_FILE" ]] || fail "$ENV_FILE not found"
[[ -f "$AGENT_CONFIG" ]] || fail "Install the host agent first: deploy/install-agent.sh"
command -v curl >/dev/null || fail "curl is required"
command -v unzip >/dev/null || fail "unzip is required"
command -v python3 >/dev/null || fail "python3 is required"

if systemctl is-active --quiet "$SERVICE" && [[ $FORCE -eq 0 ]]; then
  echo
  echo "valheim.service is running. RCON/BepInEx only loads after a restart."
  read -r -p "Restart the server now and disconnect online players? [y/N] " answer
  if [[ ! "$answer" =~ ^[Yy]$ ]]; then
    echo "Aborted. Nothing was changed."
    exit 0
  fi
fi

echo "==> Downloading BepInEx and ValheimRcon"
TMP="$(mktemp -d)"
curl -fL --retry 3 -o "${TMP}/bepinex.zip" "$BEPINEX_URL"
curl -fL --retry 3 -o "${TMP}/rcon.zip" "$RCON_URL"
unzip -q "${TMP}/bepinex.zip" -d "${TMP}/bepinex"
unzip -q "${TMP}/rcon.zip" -d "${TMP}/rcon"

BEPINEX_ROOT="${TMP}/bepinex/BepInExPack_Valheim"
if [[ ! -d "${BEPINEX_ROOT}/BepInEx" ]]; then
  BEPINEX_ROOT="${TMP}/bepinex"
fi
[[ -f "${BEPINEX_ROOT}/BepInEx/core/BepInEx.Preloader.dll" ]] || fail "BepInEx package layout was not recognized"
[[ -f "${TMP}/rcon/ValheimRcon.dll" ]] || fail "ValheimRcon.dll not found in package"

echo "==> Stopping ${SERVICE} for a consistent backup"
systemctl stop "$SERVICE" || true
STOPPED=1

echo "==> Creating a safety backup of the current server files"
BACKUP_DIR="/home/valheim/backups/dashboard"
install -d -m 0750 -o valheim -g valheim "$BACKUP_DIR"
SAFETY="${BACKUP_DIR}/pre-rcon-${STAMP}.tar.gz"
EXISTING=()
for item in BepInEx doorstop_libs winhttp.dll doorstop_config.ini start_server_bepinex.sh .doorstop_version; do
  [[ -e "${SERVER_DIR}/${item}" ]] && EXISTING+=("$item")
done
if ((${#EXISTING[@]})); then
  tar -C "$SERVER_DIR" -czf "$SAFETY" "${EXISTING[@]}"
  chown valheim:valheim "$SAFETY"
  note "Saved ${SAFETY}"
else
  note "No previous BepInEx files to back up"
fi
cp -a "$ENV_FILE" "${ENV_FILE}.bak.rcon.${STAMP}"

TOKEN="$(python3 - "$AGENT_CONFIG" <<'PY'
import json
import sys
with open(sys.argv[1], "r", encoding="utf-8") as handle:
    print(json.load(handle).get("token", ""))
PY
)"
[[ -n "$TOKEN" ]] || fail "could not read the agent token from ${AGENT_CONFIG}"

echo "==> Creating a world backup through the host agent"
if command -v curl >/dev/null 2>&1; then
  BACKUP_RESPONSE="$(curl -fsS --max-time 300 \
    --unix-socket /run/valheim-agent/agent.sock \
    -H "Authorization: Bearer ${TOKEN}" \
    -H "Content-Type: application/json" \
    -X POST -d '{"note":"Before RCON installation"}' \
    http://localhost/actions/backup 2>/dev/null || true)"
  if [[ "$BACKUP_RESPONSE" == *'"ok": true'* || "$BACKUP_RESPONSE" == *'"ok":true'* ]]; then
    note "World backup created"
  else
    note "warning: world backup failed; continuing with the BepInEx safety archive"
  fi
fi

echo "==> Installing BepInEx into ${SERVER_DIR}"
cp -a "${BEPINEX_ROOT}/." "${SERVER_DIR}/"
install -d -m 0755 -o valheim -g valheim "${SERVER_DIR}/BepInEx/plugins/ValheimRcon"
install -m 0644 -o valheim -g valheim "${TMP}/rcon/ValheimRcon.dll" \
  "${SERVER_DIR}/BepInEx/plugins/ValheimRcon/ValheimRcon.dll"

# Keep the BepInEx launcher files owned by the game user.
chown -R valheim:valheim \
  "${SERVER_DIR}/BepInEx" \
  "${SERVER_DIR}/doorstop_libs" \
  "${SERVER_DIR}/winhttp.dll" \
  "${SERVER_DIR}/doorstop_config.ini" \
  "${SERVER_DIR}/start_server_bepinex.sh" \
  "${SERVER_DIR}/.doorstop_version" 2>/dev/null || true

echo "==> Generating the RCON password"
install -d -m 0750 -o root -g root /etc/valheim-agent
if [[ -s "$RCON_PASSWORD_FILE" ]]; then
  RCON_PASSWORD="$(cat "$RCON_PASSWORD_FILE")"
  note "Keeping the existing RCON password"
else
  RCON_PASSWORD="$(python3 - <<'PY'
import secrets
alphabet = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789-_"
print("".join(secrets.choice(alphabet) for _ in range(28)))
PY
)"
  umask 077
  printf '%s\n' "$RCON_PASSWORD" > "$RCON_PASSWORD_FILE"
  chmod 600 "$RCON_PASSWORD_FILE"
  chown root:root "$RCON_PASSWORD_FILE"
  note "Saved ${RCON_PASSWORD_FILE}"
fi

echo "==> Writing ValheimRcon configuration"
CONFIG_DIR="${SERVER_DIR}/BepInEx/config"
install -d -m 0755 -o valheim -g valheim "$CONFIG_DIR"
CONFIG_FILE="${CONFIG_DIR}/org.tristan.rcon.cfg"
if [[ -f "$CONFIG_FILE" ]]; then
  cp -a "$CONFIG_FILE" "${CONFIG_FILE}.bak.${STAMP}"
fi
cat > "$CONFIG_FILE" <<EOF
[1. Rcon]

## Port to receive RCON commands. [Server restart required for update]
# Setting type: Int32
# Default value: 2458
Port = ${RCON_PORT}

## Password for RCON packages validation. Empty password means plugin will not work! [Server restart required for update]
# Setting type: String
# Default value:
Password = ${RCON_PASSWORD}

## Comma-separated list of IP addresses or masks (e.g., 198.51.100.0/24, 203.0.113.10)
# Setting type: String
# Default value:
Whitelist IP mask = 127.0.0.1/32

## Comma-separated list of IP addresses or masks (e.g., 198.51.100.0/24, 203.0.113.10)
# Setting type: String
# Default value:
Blacklist IP mask =
EOF
chown valheim:valheim "$CONFIG_FILE"
chmod 640 "$CONFIG_FILE"

echo "==> Enabling RCON in /etc/valheim/server.env"
set_env RCON_ENABLED 1
set_env RCON_PORT "$RCON_PORT"
chmod 600 "$ENV_FILE"

echo "==> Starting Valheim with BepInEx"
systemctl start "$SERVICE"
STOPPED=0

echo "==> Waiting for RCON on 127.0.0.1:${RCON_PORT}"
RCON_OK=0
for _ in $(seq 1 60); do
  if command -v curl >/dev/null 2>&1; then
    RESPONSE="$(curl -fsS --max-time 8 \
      --unix-socket /run/valheim-agent/agent.sock \
      -H "Authorization: Bearer ${TOKEN}" \
      -X POST http://localhost/rcon/test 2>/dev/null || true)"
    if [[ "$RESPONSE" == *'"connected": true'* || "$RESPONSE" == *'"connected":true'* ]]; then
      RCON_OK=1
      note "RCON connected: ${RESPONSE}"
      break
    fi
  fi
  sleep 2
done

if [[ $RCON_OK -ne 1 ]]; then
  echo
  echo "WARNING: RCON did not answer yet. Check the server log:"
  echo "  journalctl -u ${SERVICE} -n 120 --no-pager"
  echo "  sudo ss -ltnp | grep ${RCON_PORT}"
  echo
  echo "If crossplay or the server breaks, roll back with:"
  echo "  sudo bash ${SCRIPT_DIR}/disable-rcon.sh"
  exit 2
fi

echo
echo "============================================================"
echo " RCON installed on 127.0.0.1:${RCON_PORT}"
echo "============================================================"
echo " Password: ${RCON_PASSWORD}"
echo " Password file: ${RCON_PASSWORD_FILE}"
echo
echo " RCON is restricted to localhost by the ValheimRcon IP whitelist."
echo " Do not expose port ${RCON_PORT} through the router or firewall."
echo
echo " Verify with Steam clients first. Then join from a console/Xbox"
echo " client as the crossplay canary. If anything fails:"
echo "   sudo bash ${SCRIPT_DIR}/disable-rcon.sh"
echo "============================================================"
