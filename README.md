# Valheim Command Center — deployment kit

A complete, sanitized kit for running your own bare-metal Valheim server with a
LAN-only Norse-styled dashboard. Works with **CasaOS**, **plain Docker**, or
**bare Node without Docker at all**.

The Valheim game server stays on the host. The dashboard never gets a Docker
socket, never exposes RCON or the map, and clients install **no mods**.

> This folder contains no real tokens, passwords, world names, SSH hosts, or
> personal data. Fill in your own values during setup.

## Contents

- [What you get](#what-you-get)
- [Screenshots](#screenshots)
- [Architecture](#architecture)
- [Requirements](#requirements)
- [Quick start — fresh host](#quick-start--fresh-host)
- [Optional features](#optional-features)
- [Operations tour](#operations-tour)
- [Updating this kit](#updating-this-kit)
- [Rollback / uninstall](#rollback--uninstall)
- [Publishing to GitHub](#publishing-to-github)

---

## What you get

| Path | Purpose |
| --- | --- |
| `agent/agent.py` | Dependency-free Python root agent; Unix socket only, no network listener |
| `dashboard/` | React/Vite dashboard source, Node API server, and prebuilt `dist/` |
| `deploy/install.sh` | Interactive installer for CasaOS, plain Docker, or bare Node |
| `deploy/setup-valheim-host.sh` | Fresh-host bootstrap: SteamCMD + Valheim 896660 + systemd |
| `deploy/install-agent.sh` | Installs agent, launcher, socket group, hardening drop-in |
| `deploy/casaos-compose.yml` | CasaOS app definition |
| `deploy/docker-compose.yml` | Plain Docker definition with relative paths |
| `deploy/install-dashboard-local.sh` | One-command plain-Docker start |
| `deploy/valheim-dashboard.service` | Optional bare-Node systemd unit |
| `deploy/install-rcon.sh` / `deploy/disable-rcon.sh` | Optional server-side BepInEx + ValheimRcon, with full rollback |
| `deploy/install-webmap.sh` / `deploy/disable-webmap.sh` | Optional terrain map, loopback-only, with rollback |
| `config/` | Example environment and agent config templates (no secrets) |
| `screenshots/` | Sanitized UI captures used by the documentation |
| `SECURITY.md` | LAN/security rules you should actually follow |
| `docs/` | CasaOS, Docker, bare-Node, plugin, keep-items, screenshot and troubleshooting guides |

---

## Screenshots

<p align="center">
  <a href="screenshots/signin.png"><img src="screenshots/signin.png" alt="Sign in with password and TOTP" width="32%"></a>
  <a href="screenshots/overview.png"><img src="screenshots/overview.png" alt="Overview dashboard" width="32%"></a>
  <a href="screenshots/players.png"><img src="screenshots/players.png" alt="Player roster" width="32%"></a>
</p>

A LAN-only Norse dashboard for the server you already run: live status, player
roster, coordinate and terrain map, world modifiers, backups, console, updates,
audit trail, and lifecycle controls.

The captures use mock data (`My Valheim Realm`, `Midgard`, `Astrid`, `Bjorn`,
`Freya`, `Leif`) so no real server or player details are published.

**See the full tour: [`docs/SCREENSHOTS.md`](docs/SCREENSHOTS.md)** — sign-in,
overview, players, console, map, world settings, backups, updates, audit log,
and settings.

---

## Architecture

```
Browser on your LAN
   │  http://<host-ip>:8080   password + TOTP
   ▼
Dashboard (CasaOS container / plain container / bare Node)
   │  /run/valheim-agent/agent.sock + bearer token
   ▼
valheim-agent.service (root, Unix socket only)
   │  systemctl, journalctl, files, SteamCMD, loopback RCON/WebMap
   ▼
valheim.service (bare metal, user valheim)
```

Optional plugins run **inside the dedicated server**:

- `ValheimRcon` listens on `127.0.0.1:2460` and is allowlisted to loopback.
- `WebMap` listens on `127.0.0.1:3000` and the installer blocks non-loopback access.
- The dashboard reaches both through the agent; neither port is published.

---

## Requirements

- Linux x86-64 host (Debian/Ubuntu recommended) with `systemd`.
- A user with `sudo`. Do **not** enable passwordless sudo and do **not** add the
  dashboard user to the `docker` group unless you accept that it is effectively
  root-equivalent.
- Ports:
  - Valheim: `2456/udp`, `2457/udp` (plus crossplay relay as required by Valheim).
  - Dashboard: `8080/tcp` on the **LAN only**.
  - Never forward `8080`, `2460`, or `3000` through your router.
- For the dashboard container: Docker with Compose v2, or CasaOS.
- For bare Node: Node.js 20+ (22 recommended).
- For fresh installs: internet access to SteamCMD, Thunderstore, and Docker Hub.

---

## Quick start — fresh host

Run these **on the Valheim host**, as a user with sudo.

### Fast path: interactive installer

If the kit is already on the host, the fastest path is:

```bash
cd /opt/valheim-command-center        # or /DATA/AppData/valheim-command-center
sudo bash deploy/install.sh
```

It checks the host (x86_64, 32-bit SteamCMD libs), offers to bootstrap Valheim
if it is missing, installs the host agent, and lets you choose **CasaOS**,
**plain Docker**, or **bare Node**. The manual steps below do the same thing
one at a time.

Non-interactive examples:

```bash
sudo bash deploy/install.sh --casaos --yes
sudo bash deploy/install.sh --docker --port 8080 --gid 1000 --tz UTC
sudo bash deploy/install.sh --node --yes
```

### 1. Put this folder on the host

From your Mac/workstation:

```bash
rsync -az --exclude node_modules --exclude data \
  ./ <user>@<host-ip>:/opt/valheim-command-center/
```

For CasaOS, use `/DATA/AppData/valheim-command-center` instead of `/opt/...`.

### 2. Bootstrap Valheim (skip if you already have a server)

```bash
cd /opt/valheim-command-center
sudo bash deploy/setup-valheim-host.sh
```

It prompts for server name, world name, and server password, installs SteamCMD,
downloads Valheim dedicated server app `896660`, writes
`/etc/valheim/server.env`, installs the launcher and `valheim.service`, and
starts the server.

If you already have a server, make sure these exist first:

- `/home/valheim/server/valheim_server.x86_64`
- `/home/valheim/saves`
- `/etc/valheim/server.env` (see `config/server.env.example`)
- `/usr/local/bin/valheim-start` (the script will be replaced, with a backup)

### 3. Install the host agent

```bash
sudo bash /opt/valheim-command-center/deploy/install-agent.sh
```

Save the random token it prints. It is also stored at
`/root/valheim-agent-token.txt`.

The agent socket is `root:<dashboard-group>` mode `0660`. By default the kit
uses **GID 1000**. If your dashboard user/group uses a different GID:

```bash
sudo DASHBOARD_GID=1234 bash /opt/valheim-command-center/deploy/install-agent.sh
```

…and set the same value in `.env` / the compose file / the bare-Node unit.

### 4. Start the dashboard — choose one

#### A. CasaOS

The compose file mounts `<kit>/app` as `/app`, so prepare that bundle first —
`sudo bash deploy/install.sh` does it for you. To do it by hand, see
[`docs/CASAOS.md`](docs/CASAOS.md), then import the generated compose file:

```
/DATA/AppData/valheim-command-center/deploy/casaos-compose.local.yml
```

or the stock `deploy/casaos-compose.yml` if you kept the default paths, GID,
port and timezone. CasaOS will publish port `8080` on the LAN. Keep it behind
your LAN firewall.

#### B. Plain Docker, no CasaOS

```bash
cd /opt/valheim-command-center
cp .env.example .env
# edit .env if APP_DIR/DATA_DIR/GID/port differ
bash deploy/install-dashboard-local.sh
```

This copies the prebuilt frontend to `./app/public`, the API server to
`./app/server`, creates a private `./data`, and runs `docker compose up -d`.

#### C. Bare Node, no Docker at all

See [`docs/BARE-NODE.md`](docs/BARE-NODE.md). It installs the same Node server as
a `vcc` systemd user with no container runtime involved.

### 5. Complete setup in the browser

Open `http://<host-ip>:8080`:

1. Create the admin account with a strong password.
2. Paste the agent token from step 3.
3. Enable **TOTP** in Settings.
4. Confirm the sidebar says **Host agent connected**.

`DEV_NO_AUTH=1` and `MOCK_AGENT=1` are local preview only. **Never** set them in
production.

<p align="center">
  <a href="screenshots/signin.png"><img src="screenshots/signin.png" alt="Sign in with password and authenticator code" width="72%"></a>
</p>

---

## Optional features

### Live players, admin list, console, manual save

```bash
sudo bash /opt/valheim-command-center/deploy/install-rcon.sh
```

Server-side BepInEx + ValheimRcon `1.6.4`, bound to `127.0.0.1:2460`. Players
install nothing. See [`docs/PLUGINS.md`](docs/PLUGINS.md) and run the Steam then
console/Xbox canary before calling it done.

<p align="center">
  <a href="screenshots/players.png"><img src="screenshots/players.png" alt="Player roster with online and offline players" width="80%"></a>
</p>

### Terrain map

```bash
sudo bash /opt/valheim-command-center/deploy/install-webmap.sh
```

WebMap `2.10.0` renders the real explored world on `127.0.0.1:3000`; the
dashboard proxies it through the agent. Only players who enable *Visible to
other players* on their in-game map appear as live markers.

<p align="center">
  <a href="screenshots/map.png"><img src="screenshots/map.png" alt="Coordinate map and optional terrain layer" width="72%"></a>
</p>

### Keep items after death

In **World → World modifiers**, enable **Keep items after death** and click
**Save & restart**. It applies the server-side `DeathKeepInventory` world key.
Details and fallback: [`docs/KEEP-ITEMS.md`](docs/KEEP-ITEMS.md).

<p align="center">
  <a href="screenshots/world-settings.png"><img src="screenshots/world-settings.png" alt="World settings and keep-items after death" width="72%"></a>
</p>

### Hardening and password

```bash
sudo bash /opt/valheim-command-center/deploy/harden-valheim.sh
sudo bash /opt/valheim-command-center/deploy/rotate-server-password.sh
```

Hardening adds `ProtectProc=invisible`, `UMask=0077`, and root-only env file
permissions. Rotating the server password disconnects players and gives every
player the new password.

---

## Operations tour

<p align="center">
  <a href="screenshots/backups.png"><img src="screenshots/backups.png" alt="Backup library" width="48%"></a>
  <a href="screenshots/updates.png"><img src="screenshots/updates.png" alt="SteamCMD update workflow" width="48%"></a>
</p>
<p align="center">
  <a href="screenshots/console.png"><img src="screenshots/console.png" alt="Live console and RCON history" width="48%"></a>
  <a href="screenshots/audit-log.png"><img src="screenshots/audit-log.png" alt="Local audit log" width="48%"></a>
</p>
<p align="center">
  <a href="screenshots/settings.png"><img src="screenshots/settings.png" alt="Dashboard settings, agent token and TOTP" width="48%"></a>
</p>

Backups, updates, console, audit, and settings are all local. The agent runs the
host commands; the dashboard never gets a Docker socket or network access to
RCON and WebMap.

---

## Updating this kit

The frontend is prebuilt in `dashboard/dist`. If you change source:

```bash
cd dashboard
npm ci
npm run build
```

Then copy the new `dist/` to the host and restart the dashboard container or
`valheim-dashboard.service`. Update `agent.py` with:

```bash
sudo install -m 0755 -o root -g root \
  /opt/valheim-command-center/agent/agent.py /opt/valheim-agent/agent.py
sudo systemctl restart valheim-agent.service
```

---

## Rollback / uninstall

```bash
sudo bash /opt/valheim-command-center/deploy/disable-webmap.sh
sudo bash /opt/valheim-command-center/deploy/disable-rcon.sh
sudo cp -a /usr/local/bin/valheim-start.vanilla /usr/local/bin/valheim-start
sudo systemctl restart valheim.service
```

To remove everything:

```bash
docker compose -f deploy/docker-compose.yml down        # or CasaOS delete
sudo systemctl disable --now valheim-agent.service
sudo rm -f /etc/systemd/system/valheim-agent.service
sudo rm -rf /opt/valheim-agent /etc/valheim-agent /var/lib/valheim-agent
sudo systemctl daemon-reload
```

Keep `/opt/valheim-command-center/data` (or `DATA_DIR`) if you want the audit
log and dashboard settings.

Backups are `.tar.gz` files in `/home/valheim/backups/dashboard` and can also be
created/downloaded from the dashboard **Backups** page.

---

## Publishing to GitHub

This folder is ready to be initialized as its own repository:

```bash
cd ~/Documents/valheim-command-center-deploy
git init
git add .
git commit -m "Valheim Command Center deployment kit"
git remote add origin <your-repo-url>
git push -u origin main
```

Before publishing, check `SECURITY.md` and add a `LICENSE` if you want to define
redistribution terms. No license is assumed here.
