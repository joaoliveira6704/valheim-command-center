#!/usr/bin/env bash
# Fully disable server-side BepInEx + ValheimRcon and return to vanilla.
# Run as root:
#   sudo bash /path/to/kit/deploy/disable-rcon.sh
set -euo pipefail

if [[ ${EUID} -ne 0 ]]; then
  echo "This script must run as root (use sudo)." >&2
  exit 1
fi

SERVER_DIR=/home/valheim/server
ENV_FILE=/etc/valheim/server.env
SERVICE=valheim.service
STAMP="$(date +%Y%m%d-%H%M%S)"
DISABLED_DIR="/home/valheim/backups/dashboard/disabled-rcon/${STAMP}"

note() { echo "  $*"; }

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

echo "==> Stopping ${SERVICE}"
systemctl stop "$SERVICE" || true

echo "==> Disabling RCON in the environment"
cp -a "$ENV_FILE" "${ENV_FILE}.bak.disable-rcon.${STAMP}"
set_env RCON_ENABLED 0
chmod 600 "$ENV_FILE"

echo "==> Moving BepInEx out of the server directory"
install -d -m 0750 -o valheim -g valheim "$DISABLED_DIR"
MOVED=0
for item in BepInEx doorstop_libs winhttp.dll doorstop_config.ini start_server_bepinex.sh .doorstop_version; do
  if [[ -e "${SERVER_DIR}/${item}" ]]; then
    mv "${SERVER_DIR}/${item}" "${DISABLED_DIR}/"
    MOVED=1
    note "Moved ${item}"
  fi
done
if [[ $MOVED -eq 1 ]]; then
  chown -R valheim:valheim "$DISABLED_DIR"
  note "Rollback files saved in ${DISABLED_DIR}"
else
  note "No BepInEx files were present"
fi

echo "==> Starting vanilla Valheim"
systemctl start "$SERVICE"

if systemctl is-active --quiet "$SERVICE"; then
  echo
  echo "============================================================"
  echo " Vanilla mode restored"
  echo "============================================================"
  echo " RCON and BepInEx are no longer loaded."
  echo " To reinstall later:"
  echo "   sudo bash $(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/install-rcon.sh"
  echo "============================================================"
else
  echo "ERROR: ${SERVICE} did not start. Check: journalctl -u ${SERVICE} -n 120 --no-pager" >&2
  exit 1
fi
