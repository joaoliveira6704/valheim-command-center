# Deployment scripts

See the repository [README.md](../README.md) for the full quick start.

Script map:

| Script | Use |
| --- | --- |
| `install.sh` | Interactive installer (CasaOS / plain Docker / bare Node) |
| `setup-valheim-host.sh` | Fresh host: SteamCMD + Valheim + systemd |
| `install-agent.sh` | Host agent, launcher, socket group, hardening drop-in |
| `install-dashboard-local.sh` | Plain Docker: prepare and start the dashboard |
| `install-app.sh` | Remote copy helper for CasaOS hosts (set `HOST=`) |
| `install-rcon.sh` / `disable-rcon.sh` | Optional server-side RCON and rollback |
| `install-webmap.sh` / `disable-webmap.sh` | Optional terrain map and rollback |
| `harden-valheim.sh` | `ProtectProc=invisible`, `UMask=0077`, root-only env |
| `rotate-server-password.sh` | Generate and apply a strong server password |
| `valheim-start` | Env-driven launcher with BepInEx autodetection |
| `valheim-start.vanilla` | Emergency rollback launcher |
| `valheim.service` | Reference game service unit |
| `valheim-agent.service` | Host agent unit |
| `valheim-dashboard.service` | Optional bare-Node dashboard unit |
| `casaos-compose.yml` | CasaOS app |
| `docker-compose.yml` | Plain Docker Compose |
| `valheim-steam-update` | SteamCMD update helper used by the service and agent |

Run all host scripts as root (`sudo bash <script>`). Adjust `DASHBOARD_GID` to
match your dashboard user/group if it is not `1000`.

Keep `/run/valheim-agent`, `/etc/valheim-agent`, and `/etc/valheim/server.env`
private. Never forward ports `8080`, `2460`, or `3000` to the public Internet.
