#!/usr/bin/env bash
# Prepare and start the dashboard with plain Docker (no CasaOS).
# Run from anywhere:
#   bash deploy/install-dashboard-local.sh
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
APP_DIR="${APP_DIR:-$ROOT/app}"
DATA_DIR="${DATA_DIR:-$ROOT/data}"
DASHBOARD_GID="${DASHBOARD_GID:-1000}"
DASHBOARD_PORT="${DASHBOARD_PORT:-8080}"
COMPOSE_FILE="${ROOT}/deploy/docker-compose.yml"

command -v docker >/dev/null 2>&1 || {
  echo "ERROR: docker is required. For CasaOS, use deploy/casaos-compose.yml instead." >&2
  exit 1
}

echo "==> Preparing ${APP_DIR}"
install -d -m 0755 "${APP_DIR}/server" "${APP_DIR}/public"
install -d -m 0700 "${DATA_DIR}"

echo "==> Copying the prebuilt dashboard"
cp -R "${ROOT}/dashboard/dist/." "${APP_DIR}/public/"
install -m 0644 "${ROOT}/dashboard/server/server.mjs" "${APP_DIR}/server/server.mjs"

echo "==> Starting the container on port ${DASHBOARD_PORT}"
export APP_DIR DATA_DIR DASHBOARD_GID DASHBOARD_PORT
docker compose -f "${COMPOSE_FILE}" up -d

echo
echo "Dashboard: http://<host-ip>:${DASHBOARD_PORT}"
echo "Complete setup with the agent token printed by install-agent.sh."
echo "Data: ${DATA_DIR}  (contains sessions and audit log — keep private)"
