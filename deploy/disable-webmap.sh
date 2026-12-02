#!/usr/bin/env bash
# Disable the optional WebMap terrain layer and return it to the pre-install state.
# ValheimRcon/BepInEx is left in place; use disable-rcon.sh for a fully vanilla server.
# Run as root:
#   sudo bash /path/to/kit/deploy/disable-webmap.sh
set -euo pipefail

if [[ ${EUID} -ne 0 ]]; then
  echo "This script must run as root (use sudo)." >&2
  exit 1
fi

SERVER_DIR=/home/valheim/server
SERVICE=valheim.service
WEBMAP_PORT=3000
STAMP="$(date +%Y%m%d-%H%M%S)"
WEBMAP_PLUGIN_DIR="${SERVER_DIR}/BepInEx/plugins/WebMap"
WEBMAP_CONFIG="${SERVER_DIR}/BepInEx/config/com.github.h0tw1r3.valheim.webmap.cfg"
FIREWALL_UNIT=/etc/systemd/system/valheim-webmap-firewall.service
DISABLED_DIR="/home/valheim/backups/dashboard/disabled-webmap/${STAMP}"
STOPPED=0

note() { echo "  $*"; }
restart_on_error() {
  if [[ $STOPPED -eq 1 ]]; then
    echo "Rollback failed while the server was stopped. Attempting to restart ${SERVICE}..." >&2
    systemctl start "$SERVICE" || true
  fi
}
trap restart_on_error ERR

echo "==> Stopping ${SERVICE}"
systemctl stop "$SERVICE" || true
STOPPED=1

echo "==> Moving WebMap files aside"
install -d -m 0750 -o valheim -g valheim "$DISABLED_DIR"
if [[ -e "$WEBMAP_PLUGIN_DIR" ]]; then
  mv "$WEBMAP_PLUGIN_DIR" "${DISABLED_DIR}/WebMap"
  note "Moved ${WEBMAP_PLUGIN_DIR}"
else
  note "No WebMap plugin directory found"
fi
if [[ -e "$WEBMAP_CONFIG" ]]; then
  mv "$WEBMAP_CONFIG" "${DISABLED_DIR}/com.github.h0tw1r3.valheim.webmap.cfg"
  note "Moved ${WEBMAP_CONFIG}"
else
  note "No WebMap config found"
fi
chown -R valheim:valheim "$DISABLED_DIR"

echo "==> Removing the port restriction"
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q '^Status: active'; then
  ufw delete deny "${WEBMAP_PORT}/tcp" >/dev/null 2>&1 || true
  note "Removed ufw deny rule for ${WEBMAP_PORT}/tcp"
elif command -v iptables >/dev/null 2>&1; then
  iptables -D INPUT -p tcp --dport "$WEBMAP_PORT" ! -i lo -j DROP -m comment --comment valheim-webmap-loopback-only 2>/dev/null || true
  if command -v ip6tables >/dev/null 2>&1; then
    ip6tables -D INPUT -p tcp --dport "$WEBMAP_PORT" ! -i lo -j DROP -m comment --comment valheim-webmap-loopback-only 2>/dev/null || true
  fi
  if [[ -f "$FIREWALL_UNIT" ]]; then
    systemctl disable valheim-webmap-firewall.service >/dev/null 2>&1 || true
    rm -f "$FIREWALL_UNIT"
    systemctl daemon-reload
  fi
  note "Removed iptables drop rule and boot persistence"
fi

echo "==> Starting vanilla-with-RCON Valheim"
systemctl start "$SERVICE"
STOPPED=0

echo
echo "WebMap disabled. Files are preserved in ${DISABLED_DIR}."
echo "The dashboard's Coordinate map and player tools still work via ValheimRcon."
echo "To remove BepInEx entirely, run:"
echo "  sudo bash /path/to/kit/deploy/disable-rcon.sh"
