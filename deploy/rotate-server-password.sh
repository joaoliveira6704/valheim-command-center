#!/usr/bin/env bash
# Generate a strong Valheim server password, save it, and restart the server.
# Run as root:
#   sudo bash /path/to/kit/deploy/rotate-server-password.sh
# Add --yes to skip the confirmation prompt.
set -euo pipefail

if [[ ${EUID} -ne 0 ]]; then
  echo "This script must run as root (use sudo)." >&2
  exit 1
fi

ENV_FILE=/etc/valheim/server.env
SERVICE=valheim.service
OUTPUT_FILE=/root/valheim-server-password.txt
STAMP="$(date +%Y%m%d-%H%M%S)"

if [[ "${1:-}" != "--yes" && "${1:-}" != "-y" ]]; then
  echo "This will generate a new server password and restart ${SERVICE}."
  echo "Every player will need the new password."
  read -r -p "Continue? [y/N] " answer
  [[ "$answer" =~ ^[Yy]$ ]] || { echo "Aborted."; exit 0; }
fi

PASSWORD="$(python3 - <<'PY'
import secrets
alphabet = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789-_"
print("".join(secrets.choice(alphabet) for _ in range(20)))
PY
)"

cp -a "$ENV_FILE" "${ENV_FILE}.bak.password.${STAMP}"
python3 - "$ENV_FILE" "$PASSWORD" <<'PY'
import sys

path, password = sys.argv[1:3]
with open(path, "r", encoding="utf-8") as handle:
    lines = handle.read().splitlines()
out = []
found = False
for line in lines:
    if line.strip().startswith("SERVER_PASS="):
        out.append(f"SERVER_PASS={password}")
        found = True
    else:
        out.append(line)
if not found:
    out.append(f"SERVER_PASS={password}")
with open(path, "w", encoding="utf-8") as handle:
    handle.write("\n".join(out) + "\n")
PY
chmod 600 "$ENV_FILE"

umask 077
printf '%s\n' "$PASSWORD" > "$OUTPUT_FILE"
chmod 600 "$OUTPUT_FILE"

systemctl restart "$SERVICE"

echo
echo "============================================================"
echo " New Valheim server password"
echo "============================================================"
echo "   ${PASSWORD}"
echo
echo " Saved to ${OUTPUT_FILE} (root-only)."
echo " Share it with your players through a private channel."
echo "============================================================"
