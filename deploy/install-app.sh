#!/usr/bin/env bash
# Build the dashboard locally and copy the runtime bundle to the Valheim host.
# Run from anywhere:
#   ./deploy/install-app.sh
# Override with HOST=user@host KEY=~/.ssh/key ./deploy/install-app.sh
set -euo pipefail

HOST="${HOST:?set HOST=user@your-valheim-host}"
KEY="${KEY:-$HOME/.ssh/id_ed25519}"
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET="${TARGET:-/DATA/AppData/valheim-command-center}"

SSH=(ssh -o BatchMode=yes -i "$KEY" "$HOST")
RSYNC=(rsync -az "--chmod=Du=rwx,Dgo=rx,Fu=rw,Fgo=r" -e "ssh -o BatchMode=yes -i $KEY")

echo "==> Building the dashboard"
(cd "$ROOT/dashboard" && npm run build)

echo "==> Preparing ${TARGET} on ${HOST}"
"${SSH[@]}" "install -d -m 0755 '${TARGET}/app/server' '${TARGET}/app/public' '${TARGET}/deploy' '${TARGET}/agent' && install -d -m 0700 '${TARGET}/data'"

echo "==> Copying the static app"
"${RSYNC[@]}" --delete "$ROOT/dashboard/dist/" "${HOST}:${TARGET}/app/public/"

echo "==> Copying the dashboard server and host agent"
"${RSYNC[@]}" "$ROOT/dashboard/server/server.mjs" "${HOST}:${TARGET}/app/server/server.mjs"
"${RSYNC[@]}" "$ROOT/agent/agent.py" "${HOST}:${TARGET}/agent/agent.py"

echo "==> Copying deployment scripts"
"${RSYNC[@]}" --delete "$ROOT/deploy/" "${HOST}:${TARGET}/deploy/"

echo "==> Fixing permissions"
"${SSH[@]}" "chmod -R u+rwX,go+rX '${TARGET}/app' '${TARGET}/agent' '${TARGET}/deploy' && chmod 700 '${TARGET}/data'"

cat <<EOF

============================================================
 Dashboard files are on the host at ${TARGET}
============================================================
 Next steps:

   1. SSH to the host and install the agent:
        ssh -i ${KEY} ${HOST}
        sudo bash ${TARGET}/deploy/install-agent.sh

   2. Save the agent token it prints.

   3. Import this compose file in CasaOS:
        ${TARGET}/deploy/casaos-compose.yml

   4. Open http://<host-ip>:8080 and complete setup.

   Optional hardening:
        sudo bash ${TARGET}/deploy/harden-valheim.sh
        sudo bash ${TARGET}/deploy/rotate-server-password.sh

   Player details, live map, admin list (server-side only, no client mods):
        sudo bash ${TARGET}/deploy/install-rcon.sh

   Optional terrain map layer (after RCON passes a crossplay canary):
        sudo bash ${TARGET}/deploy/install-webmap.sh

   Rollback scripts:
        sudo bash ${TARGET}/deploy/disable-webmap.sh
        sudo bash ${TARGET}/deploy/disable-rcon.sh
============================================================
EOF
