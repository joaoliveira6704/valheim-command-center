#!/usr/bin/env bash
# Apply non-disruptive Valheim hardening. Run as root:
#   sudo bash /path/to/kit/deploy/harden-valheim.sh
# Add --restart to restart the server immediately (disconnects players).
set -euo pipefail

if [[ ${EUID} -ne 0 ]]; then
  echo "This script must run as root (use sudo)." >&2
  exit 1
fi

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
DROPIN_DIR=/etc/systemd/system/valheim.service.d
ENV_FILE=/etc/valheim/server.env
SERVICE=valheim.service
STAMP="$(date +%Y%m%d-%H%M%S)"
RESTART=0
[[ "${1:-}" == "--restart" ]] && RESTART=1

note() { echo "  $*"; }

echo "==> Installing the Valheim hardening drop-in"
install -d -m 0755 -o root -g root "$DROPIN_DIR"
if [[ -f "${DROPIN_DIR}/10-command-center-hardening.conf" ]]; then
  cp -a "${DROPIN_DIR}/10-command-center-hardening.conf" \
    "${DROPIN_DIR}/10-command-center-hardening.conf.bak.${STAMP}"
fi
install -m 0644 -o root -g root \
  "${SCRIPT_DIR}/10-valheim-hardening.conf" \
  "${DROPIN_DIR}/10-command-center-hardening.conf"
systemctl daemon-reload
note "ProtectProc=invisible and UMask=0077 will apply on the next server restart"

echo "==> Tightening file permissions"
chmod 750 /etc/valheim
chown root:root /etc/valheim
chmod 600 "$ENV_FILE"
chown root:root "$ENV_FILE"
note "/etc/valheim/server.env is root-only (0600)"

echo "==> Checking the server password"
PASSWORD="$(grep -E '^[[:space:]]*SERVER_PASS=' "$ENV_FILE" | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' || true)"
if [[ -z "$PASSWORD" ]]; then
  echo "  WARNING: SERVER_PASS is empty. The server will not start correctly." >&2
elif ((${#PASSWORD} < 10)); then
  echo "  WARNING: the server password is shorter than 10 characters." >&2
  echo "  Change it in the dashboard's World & settings page, or run:" >&2
  echo "    sudo bash ${SCRIPT_DIR}/rotate-server-password.sh" >&2
else
  note "Password length looks reasonable (${#PASSWORD} characters)"
fi
unset PASSWORD

if [[ $RESTART -eq 1 ]]; then
  echo "==> Restarting ${SERVICE} now"
  systemctl restart "$SERVICE"
  if systemctl is-active --quiet "$SERVICE"; then
    note "Server restarted with hardening active"
  else
    echo "ERROR: ${SERVICE} did not start. Check: journalctl -u ${SERVICE} -n 120 --no-pager" >&2
    exit 1
  fi
else
  echo
  echo "Hardening installed. Restart the server when convenient:"
  echo "  sudo systemctl restart ${SERVICE}"
  echo "or rerun this script with --restart."
fi
