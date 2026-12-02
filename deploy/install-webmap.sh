#!/usr/bin/env bash
# Install the optional server-side WebMap plugin for the dashboard terrain layer.
# Requires BepInEx (installed by install-rcon.sh). Clients still install nothing.
# Run as root:
#   sudo bash /path/to/kit/deploy/install-webmap.sh
#
# Rollback at any time with:
#   sudo bash /path/to/kit/deploy/disable-webmap.sh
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
SERVICE=valheim.service
WEBMAP_PORT=3000
STAMP="$(date +%Y%m%d-%H%M%S)"
WEBMAP_URL="https://thunderstore.io/package/download/Mubs/WebMap/2.10.0/"
WEBMAP_PLUGIN_DIR="${SERVER_DIR}/BepInEx/plugins/WebMap"
WEBMAP_CONFIG="${SERVER_DIR}/BepInEx/config/com.github.h0tw1r3.valheim.webmap.cfg"
FIREWALL_UNIT=/etc/systemd/system/valheim-webmap-firewall.service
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

restrict_port() {
  echo "==> Restricting WebMap port ${WEBMAP_PORT} to loopback"
  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q '^Status: active'; then
    if ! ufw status 2>/dev/null | grep -Eq "${WEBMAP_PORT}/tcp[[:space:]]+DENY IN"; then
      ufw deny "${WEBMAP_PORT}/tcp" comment 'valheim-webmap loopback only' >/dev/null
      note "Added ufw deny rule for ${WEBMAP_PORT}/tcp"
    else
      note "ufw deny rule already present"
    fi
    return
  fi

  if command -v iptables >/dev/null 2>&1; then
    local rule=(-p tcp --dport "$WEBMAP_PORT" ! -i lo -j DROP -m comment --comment valheim-webmap-loopback-only)
    iptables -C INPUT "${rule[@]}" 2>/dev/null || iptables -I INPUT 1 "${rule[@]}"
    if command -v ip6tables >/dev/null 2>&1; then
      ip6tables -C INPUT "${rule[@]}" 2>/dev/null || ip6tables -I INPUT 1 "${rule[@]}"
    fi
    cat > "$FIREWALL_UNIT" <<EOF
[Unit]
Description=Keep Valheim WebMap port ${WEBMAP_PORT} loopback-only
After=network.target

[Service]
Type=oneshot
ExecStart=/bin/sh -c '/sbin/iptables -C INPUT -p tcp --dport ${WEBMAP_PORT} ! -i lo -j DROP -m comment --comment valheim-webmap-loopback-only || /sbin/iptables -I INPUT 1 -p tcp --dport ${WEBMAP_PORT} ! -i lo -j DROP -m comment --comment valheim-webmap-loopback-only'

[Install]
WantedBy=multi-user.target
EOF
    chmod 644 "$FIREWALL_UNIT"
    systemctl daemon-reload
    systemctl enable valheim-webmap-firewall.service >/dev/null 2>&1 || true
    note "Added iptables drop rule and boot persistence (${FIREWALL_UNIT})"
    return
  fi

  fail "Neither active ufw nor iptables is available; refusing to expose WebMap on the LAN"
}

echo "==> Checking prerequisites"
[[ -f "${SERVER_DIR}/valheim_server.x86_64" ]] || fail "${SERVER_DIR}/valheim_server.x86_64 not found"
[[ -f "$ENV_FILE" ]] || fail "$ENV_FILE not found"
[[ -f "$AGENT_CONFIG" ]] || fail "Install the host agent first: deploy/install-agent.sh"
[[ -f "${SERVER_DIR}/BepInEx/core/BepInEx.Preloader.dll" ]] || fail "BepInEx is not installed. Run deploy/install-rcon.sh first."
command -v curl >/dev/null || fail "curl is required"
command -v unzip >/dev/null || fail "unzip is required"
command -v python3 >/dev/null || fail "python3 is required"

if systemctl is-active --quiet "$SERVICE" && [[ $FORCE -eq 0 ]]; then
  echo
  echo "valheim.service is running. WebMap only loads after a restart."
  read -r -p "Restart the server now and disconnect online players? [y/N] " answer
  if [[ ! "$answer" =~ ^[Yy]$ ]]; then
    echo "Aborted. Nothing was changed."
    exit 0
  fi
fi

echo "==> Downloading WebMap"
TMP="$(mktemp -d)"
curl -fL --retry 3 -o "${TMP}/webmap.zip" "$WEBMAP_URL"
unzip -q "${TMP}/webmap.zip" -d "${TMP}/webmap"
[[ -f "${TMP}/webmap/WebMap.dll" ]] || fail "WebMap.dll not found in package"
[[ -f "${TMP}/webmap/websocket-sharp.dll" ]] || fail "websocket-sharp.dll not found in package"
[[ -d "${TMP}/webmap/web" ]] || fail "WebMap web assets not found in package"

echo "==> Stopping ${SERVICE} for a consistent backup"
systemctl stop "$SERVICE" || true
STOPPED=1

echo "==> Creating a safety backup"
BACKUP_DIR="/home/valheim/backups/dashboard"
install -d -m 0750 -o valheim -g valheim "$BACKUP_DIR"
SAFETY="${BACKUP_DIR}/pre-webmap-${STAMP}.tar.gz"
BACKUP_ITEMS=()
[[ -e "$WEBMAP_PLUGIN_DIR" ]] && BACKUP_ITEMS+=("BepInEx/plugins/WebMap")
[[ -e "$WEBMAP_CONFIG" ]] && BACKUP_ITEMS+=("BepInEx/config/com.github.h0tw1r3.valheim.webmap.cfg")
if ((${#BACKUP_ITEMS[@]})); then
  tar -C "$SERVER_DIR" -czf "$SAFETY" "${BACKUP_ITEMS[@]}"
  chown valheim:valheim "$SAFETY"
  note "Saved ${SAFETY}"
else
  note "No previous WebMap files to back up"
fi
cp -a "$ENV_FILE" "${ENV_FILE}.bak.webmap.${STAMP}"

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
    -X POST -d '{"note":"Before WebMap installation"}' \
    http://localhost/actions/backup 2>/dev/null || true)"
  if [[ "$BACKUP_RESPONSE" == *'"ok": true'* || "$BACKUP_RESPONSE" == *'"ok":true'* ]]; then
    note "World backup created"
  else
    note "warning: world backup failed; continuing with the plugin safety archive"
  fi
fi

echo "==> Installing WebMap into ${WEBMAP_PLUGIN_DIR}"
install -d -m 0755 -o valheim -g valheim "$WEBMAP_PLUGIN_DIR"
install -m 0644 -o valheim -g valheim "${TMP}/webmap/WebMap.dll" "${WEBMAP_PLUGIN_DIR}/WebMap.dll"
install -m 0644 -o valheim -g valheim "${TMP}/webmap/websocket-sharp.dll" "${WEBMAP_PLUGIN_DIR}/websocket-sharp.dll"
rm -rf "${WEBMAP_PLUGIN_DIR}/web"
cp -a "${TMP}/webmap/web" "${WEBMAP_PLUGIN_DIR}/web"
chown -R valheim:valheim "$WEBMAP_PLUGIN_DIR"

echo "==> Writing WebMap configuration"
install -d -m 0755 -o valheim -g valheim "${SERVER_DIR}/BepInEx/config"
cat > "$WEBMAP_CONFIG" <<EOF
[Server]
server_port = ${WEBMAP_PORT}
cache_server_files = true
debug = false

[Texture]
render_size = 2048

[User]
always_map = false
always_visible = false
EOF
chown valheim:valheim "$WEBMAP_CONFIG"
chmod 640 "$WEBMAP_CONFIG"

restrict_port

echo "==> Starting Valheim with WebMap"
systemctl start "$SERVICE"
STOPPED=0

echo "==> Waiting for the terrain map on 127.0.0.1:${WEBMAP_PORT}"
MAP_OK=0
for _ in $(seq 1 45); do
  if curl -fsS --max-time 4 "http://127.0.0.1:${WEBMAP_PORT}/config" >/dev/null 2>&1; then
    MAP_OK=1
    break
  fi
  sleep 2
done

if [[ $MAP_OK -ne 1 ]]; then
  echo
  echo "WARNING: WebMap did not answer yet. Check the server log:"
  echo "  journalctl -u ${SERVICE} -n 120 --no-pager"
  echo "  sudo ss -ltnp | grep ${WEBMAP_PORT}"
  echo
  echo "If crossplay or the server breaks, roll back with:"
  echo "  sudo bash ${SCRIPT_DIR}/disable-webmap.sh"
  exit 2
fi

echo
echo "============================================================"
echo " WebMap installed on 127.0.0.1:${WEBMAP_PORT}"
echo "============================================================"
echo " The dashboard proxies the map through the host agent."
echo " Port ${WEBMAP_PORT} is blocked from the LAN; do not open it in the router."
echo
echo " Verify with Steam clients first. Then join from a console/Xbox"
echo " client as the crossplay canary. If anything fails:"
echo "   sudo bash ${SCRIPT_DIR}/disable-webmap.sh"
echo "============================================================"
