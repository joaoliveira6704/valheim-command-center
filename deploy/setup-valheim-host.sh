#!/usr/bin/env bash
# Fresh-host bootstrap: install SteamCMD, the Valheim dedicated server, and systemd.
# This is for people starting a server from zero. Skip it if you already have
# /home/valheim/server and /etc/valheim/server.env; go straight to install-agent.sh.
#
# Run as root:
#   sudo bash deploy/setup-valheim-host.sh
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

if [[ ${EUID} -ne 0 ]]; then
  echo "This script must run as root (use sudo)." >&2
  exit 1
fi

VALHEIM_USER="${VALHEIM_USER:-valheim}"
VALHEIM_GROUP="${VALHEIM_GROUP:-valheim}"
VALHEIM_HOME="${VALHEIM_HOME:-/home/valheim}"
SERVER_DIR="${SERVER_DIR:-/home/valheim/server}"
SAVEDIR="${SAVEDIR:-/home/valheim/saves}"
STEAMCMD_DIR="${STEAMCMD_DIR:-/home/valheim/steamcmd}"
BACKUP_DIR="${BACKUP_DIR:-/home/valheim/backups/dashboard}"
ENV_FILE="${ENV_FILE:-/etc/valheim/server.env}"
ENV_DIR="$(dirname "$ENV_FILE")"
STEAMCMD="${STEAMCMD_DIR}/steamcmd.sh"
TMP=""

note() { echo "  $*"; }
fail() { echo "ERROR: $*" >&2; exit 1; }
cleanup() { [[ -n "$TMP" && -d "$TMP" ]] && rm -rf "$TMP"; }
trap cleanup EXIT

echo "==> Checking prerequisites"
MACHINE="$(uname -m)"
case "$MACHINE" in
  x86_64|amd64) ;;
  *)
    fail "Valheim's dedicated server requires an x86_64 host (found ${MACHINE}); ARM/box64 is not supported by this kit"
    ;;
esac
if command -v apt-get >/dev/null 2>&1; then
  # SteamCMD's bootstrap binary is 32-bit, so these are required even when
  # curl/tar/python3 are already installed.
  dpkg --add-architecture i386
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq \
    curl ca-certificates tar unzip python3 util-linux \
    lib32gcc-s1 lib32stdc++6
fi
for cmd in curl tar python3 runuser; do
  command -v "$cmd" >/dev/null 2>&1 || fail "$cmd is required"
done
if [[ -x "$STEAMCMD" ]] && ldd "$STEAMCMD_DIR/linux32/steamcmd" 2>/dev/null | grep -q 'not found'; then
  fail "SteamCMD is missing 32-bit libraries; install lib32gcc-s1 lib32stdc++6 (i386) and re-run"
fi

echo "==> Creating the ${VALHEIM_USER} account and directories"
if ! id -u "$VALHEIM_USER" >/dev/null 2>&1; then
  useradd --system --home-dir "$VALHEIM_HOME" --shell /usr/sbin/nologin "$VALHEIM_USER"
  note "Created ${VALHEIM_USER}"
fi
if ! getent group "$VALHEIM_GROUP" >/dev/null 2>&1; then
  groupadd "$VALHEIM_GROUP"
fi
install -d -m 0750 -o "$VALHEIM_USER" -g "$VALHEIM_GROUP" \
  "$VALHEIM_HOME" "$SERVER_DIR" "$SAVEDIR" "$STEAMCMD_DIR" "$BACKUP_DIR"

echo "==> Installing SteamCMD"
if [[ ! -x "$STEAMCMD" ]]; then
  TMP="$(mktemp -d)"
  curl -fsSL --retry 3 \
    -o "${TMP}/steamcmd.tar.gz" \
    https://steamcdn-a.akamaihd.net/client/installer/steamcmd_linux.tar.gz
  tar -xzf "${TMP}/steamcmd.tar.gz" -C "$STEAMCMD_DIR"
  chown -R "$VALHEIM_USER:$VALHEIM_GROUP" "$STEAMCMD_DIR"
  chmod +x "$STEAMCMD"
  note "SteamCMD installed"
else
  note "SteamCMD already present"
fi

echo "==> Installing/updating the Valheim dedicated server (app 896660)"
# SteamCMD keeps its self-update and app state inside its own directory, so the
# valheim account must own it even when SteamCMD was installed earlier (for
# example by a previous root run). Without this the update job never starts and
# SteamCMD bails with "Timed out waiting for update to start".
chown -R "$VALHEIM_USER:$VALHEIM_GROUP" "$STEAMCMD_DIR"
chown -R "$VALHEIM_USER:$VALHEIM_GROUP" "$SERVER_DIR"

# SteamCMD preallocates the app before downloading. Valheim needs roughly 3 GB.
if avail_kb="$(df -Pk "$SERVER_DIR" 2>/dev/null | awk 'NR==2 {print $4}')" \
  && [[ "$avail_kb" =~ ^[0-9]+$ ]] && (( avail_kb < 4194304 )); then
  note "warning: only $(( avail_kb / 1024 )) MB free on the ${SERVER_DIR} filesystem; Valheim needs about 3 GB"
fi

# A previous failed run can leave a half-started download that blocks the next.
rm -rf "${SERVER_DIR}/steamapps/downloading/896660"

# A fresh install is latest stable unless VALHEIM_BRANCH says otherwise (for
# example default_old, which is Valheim 1.0.21). Re-runs respect an existing
# /etc/valheim/version.json so they cannot silently undo a pinned build.
EFFECTIVE_BRANCH="${VALHEIM_BRANCH:-default}"
PIN_MANIFEST=""
if [[ -z "${VALHEIM_BRANCH:-}" && -f /etc/valheim/version.json ]]; then
  read -r EFFECTIVE_BRANCH PIN_MANIFEST < <(python3 - <<'PY'
import json

try:
    with open("/etc/valheim/version.json", "r", encoding="utf-8") as handle:
        data = json.load(handle)
except (OSError, ValueError):
    data = {}
branch = data.get("branch") if data.get("channel") == "branch" else ""
manifest = data.get("manifest") if data.get("channel") == "manifest" else ""
print(branch or "default", manifest or "-")
PY
)
fi

steam_app_update() {
  # +force_install_dir must come before +login: without it SteamCMD installs
  # into its own directory instead of ${SERVER_DIR}.
  local beta_args=(-beta "$EFFECTIVE_BRANCH")
  if [[ -n "${VALHEIM_BETA_PASSWORD:-}" ]]; then
    beta_args+=(-betapassword "$VALHEIM_BETA_PASSWORD")
  fi
  runuser -u "$VALHEIM_USER" -- "$STEAMCMD" \
    +force_install_dir "$SERVER_DIR" \
    +login anonymous \
    +app_update 896660 "${beta_args[@]}" validate \
    +quit
}

if [[ -n "$PIN_MANIFEST" && "$PIN_MANIFEST" != "-" && -f "${SERVER_DIR}/valheim_server.x86_64" ]]; then
  note "Valheim is pinned to manifest ${PIN_MANIFEST}; skipping the SteamCMD update"
elif ! steam_app_update; then
  # The first run of a freshly downloaded SteamCMD self-updates its client and
  # often aborts the app update. A second run uses the updated client.
  note "SteamCMD update failed; retrying once after the client self-update"
  steam_app_update || {
    if [[ -f "${VALHEIM_HOME}/Steam/logs/stderr.txt" ]]; then
      echo "--- SteamCMD stderr (last 40 lines) ---" >&2
      tail -40 "${VALHEIM_HOME}/Steam/logs/stderr.txt" >&2
    fi
    fail "SteamCMD could not install Valheim app 896660 (see the log above)"
  }
fi

[[ -f "${SERVER_DIR}/valheim_server.x86_64" ]] || fail "Valheim binary missing after SteamCMD install in ${SERVER_DIR}"

echo "==> Installing the launcher and systemd units"
install -m 0755 -o root -g root "${SCRIPT_DIR}/valheim-start" /usr/local/bin/valheim-start
install -m 0755 -o root -g root "${SCRIPT_DIR}/valheim-steam-update" /usr/local/bin/valheim-steam-update
install -m 0644 -o root -g root "${SCRIPT_DIR}/valheim.service" /etc/systemd/system/valheim.service
bash -n /usr/local/bin/valheim-start
bash -n /usr/local/bin/valheim-steam-update
note "Launcher: /usr/local/bin/valheim-start"

if [[ ! -f /etc/valheim/version.json ]]; then
  install -d -m 0750 -o root -g root "$ENV_DIR"
  python3 - "$EFFECTIVE_BRANCH" <<'PY'
import json
import sys

branch = sys.argv[1]
payload = {"channel": "latest"} if branch in {"", "default"} else {"channel": "branch", "branch": branch}
with open("/etc/valheim/version.json", "w", encoding="utf-8") as handle:
    json.dump(payload, handle, indent=2)
    handle.write("\n")
PY
  chmod 600 /etc/valheim/version.json
  note "Server version pin: ${EFFECTIVE_BRANCH}"
fi

echo "==> Writing ${ENV_FILE}"
SERVER_NAME="${SERVER_NAME:-}"
SERVER_PORT="${SERVER_PORT:-2456}"
WORLD_NAME="${WORLD_NAME:-}"
SERVER_PASS="${SERVER_PASS:-}"

[[ -n "$SERVER_NAME" ]] || read -r -p "Server name shown in the join list: " SERVER_NAME
[[ -n "$WORLD_NAME" ]] || read -r -p "World name: " WORLD_NAME
if [[ -z "$SERVER_PASS" ]]; then
  read -r -s -p "Valheim server password (players will need this): " SERVER_PASS
  echo
fi
[[ -n "$SERVER_NAME" && -n "$WORLD_NAME" && -n "$SERVER_PASS" ]] || fail "Server name, world name and password are required"

install -d -m 0750 -o root -g root "$ENV_DIR"
if [[ -f "$ENV_FILE" ]]; then
  cp -a "$ENV_FILE" "${ENV_FILE}.bak.$(date +%Y%m%d-%H%M%S)"
  note "Existing environment backed up"
fi
python3 - "$ENV_FILE" "$SERVER_NAME" "$SERVER_PORT" "$WORLD_NAME" "$SERVER_PASS" "$SAVEDIR" <<'PY'
import shlex
import sys

path, name, port, world, password, savedir = sys.argv[1:7]
values = [
    ("SERVER_NAME", name),
    ("SERVER_PORT", port),
    ("WORLD_NAME", world),
    ("SERVER_PASS", password),
    ("SERVER_PUBLIC", "0"),
    ("CROSSPLAY", "1"),
    ("SAVEDIR", savedir),
    ("SAVE_INTERVAL", "1800"),
    ("BACKUPS", "4"),
    ("BACKUPSHORT", "120"),
    ("BACKUPLONG", "720"),
    ("WORLD_PRESET", ""),
    ("WORLD_MODIFIERS", ""),
    ("WORLD_KEYS", ""),
    ("EXTRA_ARGS", ""),
    ("RCON_ENABLED", "0"),
    ("RCON_PORT", "2460"),
]
lines = ["# Valheim server settings — managed by Valheim Command Center", ""]
lines += [f"{key}={shlex.quote(value)}" for key, value in values]
with open(path, "w", encoding="utf-8") as handle:
    handle.write("\n".join(lines) + "\n")
PY
chmod 600 "$ENV_FILE"
chown root:root "$ENV_FILE"
note "Environment written and locked to root"

echo "==> Enabling valheim.service"
systemctl daemon-reload
systemctl enable valheim.service >/dev/null
systemctl restart valheim.service

echo
echo "============================================================"
echo " Valheim server installed"
echo "============================================================"
echo " Server:  ${SERVER_NAME} (world ${WORLD_NAME})"
echo " Address: <host-ip>:${SERVER_PORT} UDP"
echo " Status:  sudo systemctl status valheim.service"
echo
echo " Next: install the host agent and dashboard:"
echo "   sudo bash ${SCRIPT_DIR}/install-agent.sh"
echo "   bash ${SCRIPT_DIR}/install-dashboard-local.sh   # plain Docker"
echo "   or import ${SCRIPT_DIR}/casaos-compose.yml      # CasaOS"
echo
echo " Never forward port 8080, 2458/2460, or 3000 to the internet."
echo "============================================================"
