#!/usr/bin/env bash
# Valheim Command Center — interactive installer.
#
# Run as root on the Valheim host:
#   sudo bash deploy/install.sh
#
# Choose CasaOS, plain Docker, or bare Node. The host agent is installed in
# every mode; the Valheim game server is never moved into a container.
#
# Non-interactive:
#   sudo bash deploy/install.sh --casaos --yes
#   sudo bash deploy/install.sh --docker --port 8080 --gid 1000 --tz UTC
#   sudo bash deploy/install.sh --node --yes
#   sudo bash deploy/install.sh --uninstall [--purge]
set -euo pipefail

SCRIPT_PATH="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/$(basename -- "${BASH_SOURCE[0]}")"
ROOT="$(cd -- "$(dirname -- "$SCRIPT_PATH")/.." && pwd)"
LOG_FILE="${VCC_INSTALL_LOG:-/var/log/valheim-command-center-install.log}"
RUNTIME_DIR="${RUNTIME_DIR:-/opt/valheim-command-center}"

MODE=""
DASH_GID="${DASHBOARD_GID:-}"
DASH_PORT="${DASHBOARD_PORT:-}"
CFG_TZ="${TZ:-}"
TOKEN=""
CASAOS_IMPORT_REQUIRED=0
ASSUME_YES=0
INTERACTIVE=1
DRY_RUN=0
SKIP_VALHEIM=0
VALHEIM_VERSION=""
PURGE=0
UNINSTALL=0
REPAIR=0

note() { printf '  %s\n' "$*"; }
warn() { printf 'WARN: %s\n' "$*" >&2; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
Valheim Command Center installer

Usage: sudo bash deploy/install.sh [options]

Modes (choose one; without a mode you get an interactive menu):
  --casaos            Install the dashboard as a CasaOS app
  --docker            Install the dashboard with plain Docker Compose
  --node              Install the dashboard as bare Node + systemd (no Docker)
  --repair            Detect the existing mode and re-run it

Settings (prompted for when omitted):
  --gid <gid>         Dashboard/socket group GID (default: 1000)
  --port <port>       Dashboard LAN port (default: 8080)
  --tz <zone>         Container/service timezone (default: host timezone)
  --skip-valheim      Do not offer to bootstrap a missing Valheim server
  --valheim-version <version>
                      New server install only: latest, a version from the
                      catalog (e.g. 1.0.21) or a Steam branch (default_old)

Other:
  --yes               Accept defaults, do not prompt
  --dry-run           Print commands without changing anything
  --uninstall         Remove the dashboard (keeps data unless --purge)
  --purge             With --uninstall, also delete app/ and data/
  -h, --help          Show this help

The Valheim server stays on the host. The agent is installed in every mode.
EOF
}

run() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    printf '  [dry-run] %s\n' "$*"
    return 0
  fi
  "$@"
}

have() { command -v "$1" >/dev/null 2>&1; }

prompt() {
  local label="$1" default="$2" answer=""
  if [[ "$ASSUME_YES" -eq 1 || "$INTERACTIVE" -eq 0 ]]; then
    printf '%s' "$default"
    return 0
  fi
  read -r -p "$label [$default]: " answer || true
  printf '%s' "${answer:-$default}"
}

confirm() {
  local label="$1" answer=""
  if [[ "$ASSUME_YES" -eq 1 ]]; then
    return 0
  fi
  if [[ "$INTERACTIVE" -eq 0 ]]; then
    return 1
  fi
  read -r -p "$label [y/N]: " answer || true
  [[ "${answer,,}" == "y" || "${answer,,}" == "yes" ]]
}

parse_args() {
  while (($#)); do
    case "$1" in
      --casaos) MODE=casaos ;;
      --docker) MODE=docker ;;
      --node) MODE=node ;;
      --repair) REPAIR=1 ;;
      --uninstall) UNINSTALL=1 ;;
      --purge) PURGE=1 ;;
      --yes|-y) ASSUME_YES=1 ;;
      --dry-run) DRY_RUN=1 ;;
      --skip-valheim) SKIP_VALHEIM=1 ;;
      --valheim-version) [[ $# -ge 2 ]] || die "--valheim-version needs a value"; VALHEIM_VERSION="$2"; shift ;;
      --valheim-version=*) VALHEIM_VERSION="${1#*=}" ;;
      --gid) [[ $# -ge 2 ]] || die "--gid needs a value"; DASH_GID="$2"; shift ;;
      --gid=*) DASH_GID="${1#*=}" ;;
      --port) [[ $# -ge 2 ]] || die "--port needs a value"; DASH_PORT="$2"; shift ;;
      --port=*) DASH_PORT="${1#*=}" ;;
      --tz) [[ $# -ge 2 ]] || die "--tz needs a value"; CFG_TZ="$2"; shift ;;
      --tz=*) CFG_TZ="${1#*=}" ;;
      -h|--help) usage; exit 0 ;;
      *) die "unknown option: $1 (try --help)" ;;
    esac
    shift
  done
}

reenter_as_root() {
  [[ "${EUID}" -eq 0 ]] && return 0
  have sudo || die "root is required; re-run with sudo"
  local -a forwarded=("$@")
  [[ -n "$DASH_GID" ]] && forwarded+=(--gid "$DASH_GID")
  [[ -n "$DASH_PORT" ]] && forwarded+=(--port "$DASH_PORT")
  [[ -n "$CFG_TZ" ]] && forwarded+=(--tz "$CFG_TZ")
  [[ -n "$VALHEIM_VERSION" ]] && forwarded+=(--valheim-version "$VALHEIM_VERSION")
  exec sudo -- bash "$SCRIPT_PATH" "${forwarded[@]}"
}

setup_logging() {
  if touch "$LOG_FILE" 2>/dev/null; then
    exec > >(tee -a "$LOG_FILE") 2>&1
  else
    warn "could not write $LOG_FILE; continuing without a log file"
  fi
  printf '\n==> Valheim Command Center installer (%s)\n' "$(date -Is)"
  printf '    Kit: %s\n' "$ROOT"
}

preflight_platform() {
  [[ -r /etc/os-release ]] || die "unsupported host: /etc/os-release not found"
  have apt-get || die "this installer supports Debian/Ubuntu hosts (apt-get not found)"
  have systemctl || die "systemd is required"
  case "$(uname -m)" in
    x86_64|amd64) ;;
    *)
      die "Valheim's dedicated server requires an x86_64 host (found $(uname -m)); ARM/box64 is not supported by this kit"
      ;;
  esac
}

ensure_deps() {
  echo "==> Installing host prerequisites (SteamCMD needs 32-bit libs)"
  run dpkg --add-architecture i386
  run apt-get update -qq
  run env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq \
    curl ca-certificates tar unzip python3 util-linux \
    lib32gcc-s1 lib32stdc++6
  if [[ "$DRY_RUN" -eq 0 && -x /home/valheim/steamcmd/linux32/steamcmd ]]; then
    if ldd /home/valheim/steamcmd/linux32/steamcmd 2>/dev/null | grep -q 'not found'; then
      warn "SteamCMD still has unresolved 32-bit libraries:"
      ldd /home/valheim/steamcmd/linux32/steamcmd 2>/dev/null | grep 'not found' || true
      warn "Valheim updates may fail until these are installed"
    else
      note "SteamCMD 32-bit libraries OK"
    fi
  fi
}

missing_valheim() {
  local missing=()
  [[ -f /home/valheim/server/valheim_server.x86_64 ]] || missing+=("/home/valheim/server/valheim_server.x86_64")
  [[ -d /home/valheim/saves ]] || missing+=("/home/valheim/saves")
  [[ -f /etc/valheim/server.env ]] || missing+=("/etc/valheim/server.env")
  [[ -f /usr/local/bin/valheim-start ]] || missing+=("/usr/local/bin/valheim-start")
  ((${#missing[@]})) || return 0
  printf '%s\n' "${missing[@]}"
}

check_valheim() {
  local missing_list="" line
  missing_list="$(missing_valheim)"
  if [[ -z "$missing_list" ]]; then
    echo "==> Found an existing Valheim host install"
    return 0
  fi

  warn "Valheim host install is incomplete:"
  while IFS= read -r line; do
    [[ -n "$line" ]] && printf '     %s\n' "$line"
  done <<< "$missing_list"
  if [[ "$SKIP_VALHEIM" -eq 1 ]]; then
    warn "continuing because --skip-valheim was given"
    return 0
  fi
  if [[ "$INTERACTIVE" -eq 0 ]]; then
    die "install the Valheim server first (deploy/setup-valheim-host.sh) or pass --skip-valheim"
  fi
  if ! confirm "Run deploy/setup-valheim-host.sh now to install Valheim?"; then
    die "install the Valheim server first (deploy/setup-valheim-host.sh)"
  fi

  run bash "$ROOT/deploy/setup-valheim-host.sh"
  if [[ "$DRY_RUN" -eq 1 ]]; then
    note "[dry-run] skipping the post-bootstrap Valheim recheck"
    return 0
  fi
  missing_list="$(missing_valheim)"
  if [[ -n "$missing_list" ]]; then
    warn "Valheim bootstrap finished but these are still missing:"
    while IFS= read -r line; do
      [[ -n "$line" ]] && printf '     %s\n' "$line"
    done <<< "$missing_list"
    die "fix the Valheim host install and re-run this installer"
  fi
}

pick_gid() {
  if [[ -z "$DASH_GID" ]]; then
    if [[ -S /run/valheim-agent/agent.sock ]]; then
      DASH_GID="$(stat -c '%g' /run/valheim-agent/agent.sock)"
      note "Reusing existing agent socket group GID ${DASH_GID}"
    elif getent group 1000 >/dev/null 2>&1; then
      DASH_GID=1000
    fi
  fi
  if [[ -z "$DASH_GID" ]]; then
    DASH_GID="$(prompt "Dashboard socket group GID" 1000)"
  fi
  [[ "$DASH_GID" =~ ^[0-9]+$ ]] || die "GID must be numeric (got '$DASH_GID')"
  ((10#$DASH_GID > 0)) || die "GID must be greater than 0 (got '$DASH_GID')"
  return 0
}

pick_port() {
  [[ -n "$DASH_PORT" ]] || DASH_PORT="$(prompt "Dashboard LAN port" 8080)"
  [[ "$DASH_PORT" =~ ^[0-9]+$ ]] || die "port must be numeric (got '$DASH_PORT')"
  DASH_PORT=$((10#$DASH_PORT))
  ((DASH_PORT >= 1 && DASH_PORT <= 65535)) || die "port out of range: $DASH_PORT"
  if have ss && ss -ltn 2>/dev/null | awk '{print $4}' | grep -qE "[:.]${DASH_PORT}$"; then
    warn "port ${DASH_PORT} is already in use; the container may fail to start"
  fi
}

pick_tz() {
  if [[ -z "$CFG_TZ" ]]; then
    CFG_TZ="$(timedatectl show -p Timezone --value 2>/dev/null || true)"
    [[ -n "$CFG_TZ" ]] || CFG_TZ="$(cat /etc/timezone 2>/dev/null || true)"
    CFG_TZ="${CFG_TZ:-UTC}"
  fi
  if [[ "$CFG_TZ" != "UTC" && ! -f "/usr/share/zoneinfo/${CFG_TZ}" ]]; then
    die "unknown timezone '${CFG_TZ}' (pass --tz, e.g. --tz Europe/Lisbon)"
  fi
}

pick_settings() {
  echo "==> Dashboard settings"
  pick_gid
  pick_port
  pick_tz
  note "GID ${DASH_GID} · port ${DASH_PORT} · timezone ${CFG_TZ}"
}

install_agent() {
  echo "==> Installing the host agent"
  run env DASHBOARD_GID="$DASH_GID" bash "$ROOT/deploy/install-agent.sh"
  if [[ "$DRY_RUN" -eq 0 && -r /root/valheim-agent-token.txt ]]; then
    TOKEN="$(cat /root/valheim-agent-token.txt)"
  fi
}

prepare_app_dir() {
  local app_dir="$1" data_dir="$2" owner="$3" group="$4"

  if [[ ! -f "$ROOT/dashboard/dist/index.html" ]]; then
    have npm || die "prebuilt dashboard missing ($ROOT/dashboard/dist) and npm is not installed"
    echo "==> Building the dashboard"
    run bash -c "cd '$ROOT/dashboard' && npm ci && npm run build"
  fi

  echo "==> Preparing the runtime app directory"
  run install -d -m 0755 "$app_dir/server" "$app_dir/public"
  run install -d -m 0700 "$data_dir"
  if [[ "$DRY_RUN" -eq 0 ]]; then
    find "$app_dir/public" -mindepth 1 -delete
  fi
  run cp -R "$ROOT/dashboard/dist/." "$app_dir/public/"
  run install -m 0644 "$ROOT/dashboard/server/server.mjs" "$app_dir/server/server.mjs"
  run chmod -R a+rX "$app_dir"
  run chown -R "${owner}:${group}" "$data_dir"
  run chmod 700 "$data_dir"
  if [[ "$DRY_RUN" -eq 0 ]]; then
    [[ -f "$app_dir/server/server.mjs" && -f "$app_dir/public/index.html" ]] \
      || die "runtime app directory is incomplete: $app_dir"
  fi
}

require_docker() {
  have docker || die "Docker is required for this mode (install Docker or use --node)"
  docker compose version >/dev/null 2>&1 \
    || die "Docker Compose v2 is required ('docker compose version' failed)"
}

write_env_file() {
  echo "==> Writing $ROOT/.env"
  if [[ "$DRY_RUN" -eq 0 ]]; then
    cat > "$ROOT/.env" <<EOF
# Generated by deploy/install.sh
APP_DIR=$ROOT/app
DATA_DIR=$ROOT/data
DASHBOARD_GID=$DASH_GID
DASHBOARD_PORT=$DASH_PORT
TZ=$CFG_TZ
EOF
    chmod 600 "$ROOT/.env"
  fi
}

render_casaos_compose() {
  local out="$ROOT/deploy/casaos-compose.local.yml"
  echo "==> Rendering $out" >&2
  if [[ "$DRY_RUN" -eq 0 ]]; then
    python3 - "$ROOT/deploy/casaos-compose.yml" "$out" "$ROOT" "$DASH_GID" "$DASH_PORT" "$CFG_TZ" <<'PY'
import sys

src, dst, root, gid, port, tz = sys.argv[1:7]
text = open(src, encoding="utf-8").read()
text = text.replace("/DATA/AppData/valheim-command-center", root)
text = text.replace('    group_add:\n      - "1000"\n', f'    group_add:\n      - "{gid}"\n')
text = text.replace('      - "8080:8080"\n', f'      - "{port}:8080"\n')
text = text.replace("TZ=Europe/Lisbon", f"TZ={tz}")
with open(dst, "w", encoding="utf-8") as handle:
    handle.write(text)
PY
  fi
  printf '%s\n' "$out"
}

install_casaos() {
  require_docker
  prepare_app_dir "$ROOT/app" "$ROOT/data" 1000 1000
  local compose
  compose="$(render_casaos_compose)"

  if [[ "$DRY_RUN" -eq 0 ]] && docker ps -aq -f name=^/valheim-command-center$ | grep -q .; then
    note "Container already exists; restart the app in CasaOS to pick up the rebuilt files"
    return 0
  fi

  echo "==> Installing the CasaOS app"
  CASAOS_IMPORT_REQUIRED=1
  if have casaos-cli; then
    if run casaos-cli app-management install -d -f "$compose"; then
      run casaos-cli app-management install -f "$compose"
      CASAOS_IMPORT_REQUIRED=0
    else
      warn "CasaOS rejected the generated compose file; install it from the UI instead"
      note "App Store → '+' → Install a customized app → paste $compose"
    fi
  else
    note "casaos-cli not found; finish the import from the CasaOS UI:"
    note "App Store → '+' → Install a customized app → paste $compose"
  fi
}

install_docker() {
  require_docker
  prepare_app_dir "$ROOT/app" "$ROOT/data" 1000 1000
  write_env_file
  echo "==> Starting the dashboard container"
  run env APP_DIR="$ROOT/app" DATA_DIR="$ROOT/data" DASHBOARD_GID="$DASH_GID" \
    DASHBOARD_PORT="$DASH_PORT" TZ="$CFG_TZ" \
    bash "$ROOT/deploy/install-dashboard-local.sh"
}

ensure_node() {
  local major=0
  if have node; then
    major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
  fi
  if ((major >= 20)); then
    NODE_BIN="$(command -v node)"
    note "Using Node $(node -v) at $NODE_BIN"
    return 0
  fi
  echo "==> Installing Node.js 22"
  run bash -c 'curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh'
  run bash /tmp/nodesource_setup.sh
  run env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq nodejs
  NODE_BIN="$(command -v node 2>/dev/null || echo /usr/bin/node)"
}

render_node_unit() {
  local group="$1" out=/etc/systemd/system/valheim-dashboard.service
  echo "==> Writing $out"
  if [[ "$DRY_RUN" -eq 0 ]]; then
    python3 - "$ROOT/deploy/valheim-dashboard.service" "$out" "$group" \
      "$RUNTIME_DIR" "$DASH_PORT" "$CFG_TZ" "$NODE_BIN" <<'PY'
import sys

src, dst, group, runtime, port, tz, node = sys.argv[1:8]
text = open(src, encoding="utf-8").read()
text = text.replace("SupplementaryGroups=CHANGE_ME", f"SupplementaryGroups={group}")
text = text.replace("/opt/valheim-command-center", runtime)
text = text.replace("Environment=PORT=8080", f"Environment=PORT={port}")
text = text.replace("Environment=TZ=UTC", f"Environment=TZ={tz}")
text = text.replace("ExecStart=/usr/bin/node", f"ExecStart={node}")
with open(dst, "w", encoding="utf-8") as handle:
    handle.write(text)
PY
  fi
}

install_node() {
  ensure_node
  echo "==> Installing bare Node dashboard"
  if ! id -u vcc >/dev/null 2>&1; then
    run useradd --system --create-home --shell /usr/sbin/nologin vcc
  fi
  local group
  group="$(getent group "$DASH_GID" | cut -d: -f1)"
  [[ -n "$group" ]] || die "no group with GID ${DASH_GID}; create it or pass --gid"
  run usermod -aG "$group" vcc
  run install -d -m 0755 -o vcc -g vcc \
    "$RUNTIME_DIR" "$RUNTIME_DIR/app" "$RUNTIME_DIR/app/server" \
    "$RUNTIME_DIR/app/public" "$RUNTIME_DIR/data"
  prepare_app_dir "$RUNTIME_DIR/app" "$RUNTIME_DIR/data" vcc vcc
  render_node_unit "$group"
  run systemctl daemon-reload
  run systemctl enable --now valheim-dashboard.service

  if [[ "$DRY_RUN" -eq 0 ]]; then
    local _ ok=0
    for _ in $(seq 1 20); do
      if curl -fsS "http://127.0.0.1:${DASH_PORT}/api/health" >/dev/null 2>&1; then
        ok=1
        break
      fi
      sleep 1
    done
    ((ok == 1)) || warn "dashboard health check did not pass yet; inspect: journalctl -u valheim-dashboard -n 50"
  fi
}

choose_mode() {
  [[ -n "$MODE" ]] && return 0
  [[ "$INTERACTIVE" -eq 1 ]] || die "no mode selected; use --casaos, --docker, --node, or --uninstall"

  local casaos_hint="" default=2 choice
  if have casaos-cli || [[ -d /var/lib/casaos ]]; then
    casaos_hint=" (recommended on this host)"
    default=1
  fi

  while true; do
    cat <<EOF

  1) CasaOS app              dashboard managed by CasaOS${casaos_hint}
  2) Standalone Docker       docker compose, no CasaOS
  3) Standalone, no Docker   bare Node + systemd (vcc user)
  4) Repair / reinstall      detect the existing mode and re-run it
  5) Uninstall dashboard     keeps data unless --purge
  6) Exit
EOF
    choice="$(prompt "Select" "$default")"
    case "$choice" in
      1) MODE=casaos; return 0 ;;
      2) MODE=docker; return 0 ;;
      3) MODE=node; return 0 ;;
      4) REPAIR=1; return 0 ;;
      5) UNINSTALL=1; return 0 ;;
      6) exit 0 ;;
      *) warn "enter a number from the menu" ;;
    esac
  done
}

detect_mode() {
  if [[ -f /etc/systemd/system/valheim-dashboard.service ]]; then
    MODE=node
  elif [[ -f "$ROOT/deploy/casaos-compose.local.yml" ]] || have casaos-cli; then
    MODE=casaos
  elif [[ -f "$ROOT/.env" ]]; then
    MODE=docker
  else
    warn "could not detect an existing install; choose a mode"
    choose_mode
  fi
  [[ "$UNINSTALL" -eq 1 ]] && return 0
  note "Detected mode: ${MODE}"
}

print_summary() {
  local ip import_note=""
  ip="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
  ip="${ip:-<host-ip>}"
  if [[ "$MODE" == "casaos" && "$CASAOS_IMPORT_REQUIRED" -eq 1 ]]; then
    import_note="
 Import:     App Store → '+' → Install a customized app
             file: $ROOT/deploy/casaos-compose.local.yml"
  fi

  cat <<EOF

============================================================
 Valheim Command Center ready (mode: ${MODE})
============================================================
 Dashboard:  http://${ip}:${DASH_PORT}
 Login:      create the admin account, then paste the agent token${import_note}

 Agent token (also in /root/valheim-agent-token.txt):
   ${TOKEN:-<see /root/valheim-agent-token.txt>}

 Useful commands:
   systemctl status valheim-agent
   systemctl status valheim-dashboard      # bare Node mode
   docker logs -f valheim-command-center   # Docker/CasaOS modes

 Keep ports ${DASH_PORT}, 2460 and 3000 on the LAN only.
 Log: ${LOG_FILE}
============================================================
EOF
}

uninstall_dashboard() {
  echo "==> Uninstalling the dashboard"
  confirm "Remove the dashboard? The Valheim server and agent are kept." \
    || die "aborted"
  if [[ "$PURGE" -eq 1 ]]; then
    confirm "Also delete dashboard data (accounts, TOTP, audit log)?" \
      || die "aborted"
  fi

  if systemctl cat valheim-dashboard.service >/dev/null 2>&1; then
    run systemctl disable --now valheim-dashboard.service || true
    run rm -f /etc/systemd/system/valheim-dashboard.service
    run systemctl daemon-reload
  fi
  if have docker && docker ps -aq -f name=^/valheim-command-center$ | grep -q .; then
    run docker rm -f valheim-command-center
  fi
  if have casaos-cli; then
    note "If this app was imported in CasaOS, remove it there: App Store → app → Uninstall"
  fi
  if [[ "$PURGE" -eq 1 ]]; then
    run rm -rf "$ROOT/app" "$ROOT/data" "$ROOT/.env" \
      "$ROOT/deploy/casaos-compose.local.yml" "$RUNTIME_DIR"
  else
    note "Kept $ROOT/data (and the app bundle)"
  fi
  echo "==> Done. valheim.service and valheim-agent.service were not touched."
}

main() {
  parse_args "$@"
  reenter_as_root "$@"
  setup_logging
  preflight_platform

  if [[ "$INTERACTIVE" -eq 1 && ! -t 0 ]]; then
    INTERACTIVE=0
  fi

  if [[ -z "$MODE" && "$UNINSTALL" -eq 0 ]]; then
    if [[ "$REPAIR" -eq 1 ]]; then
      detect_mode
    else
      choose_mode
      if [[ "$REPAIR" -eq 1 && -z "$MODE" ]]; then
        detect_mode
      fi
    fi
  fi

  if [[ "$UNINSTALL" -eq 1 ]]; then
    uninstall_dashboard
    exit 0
  fi

  [[ -n "$MODE" ]] || die "no installation mode selected"

  ensure_deps
  check_valheim
  pick_settings
  install_agent

  case "$MODE" in
    casaos) install_casaos ;;
    docker) install_docker ;;
    node) install_node ;;
    *) die "internal error: unknown mode '$MODE'" ;;
  esac

  print_summary
}

main "$@"
