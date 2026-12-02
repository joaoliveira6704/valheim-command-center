# Plain Docker (no CasaOS)

The same container runs with ordinary Docker Compose. See the
[screenshot tour](SCREENSHOTS.md) for a preview.

## Install

The interactive installer covers this mode end to end:

```bash
cd /opt/valheim-command-center
sudo bash deploy/install.sh
# choose "2) Standalone Docker"
```

Or do the steps manually:

```bash
cd /opt/valheim-command-center
sudo bash deploy/install-agent.sh          # if not done already
cp .env.example .env
# edit .env only if paths, GID, port or TZ differ
bash deploy/install-dashboard-local.sh
```

The helper script:

- creates `./app/server`, `./app/public`, `./data` (mode `0700`),
- copies `dashboard/dist/` into `./app/public`,
- copies `dashboard/server/server.mjs` into `./app/server`,
- runs `docker compose -f deploy/docker-compose.yml up -d`.

Open `http://<host-ip>:8080`.

## Docker permission note

If your user is not in the `docker` group, either run the helper with `sudo` or
add the user deliberately:

```bash
sudo bash deploy/install-dashboard-local.sh
```

Being in the `docker` group is effectively root-equivalent. Avoid it unless you
accept that. CasaOS avoids this concern.

## Environment

`.env` controls:

| Variable | Default | Meaning |
| --- | --- | --- |
| `APP_DIR` | `./app` | Read-only app directory mounted at `/app` |
| `DATA_DIR` | `./data` | Private state + audit log |
| `DASHBOARD_GID` | `1000` | Socket group GID; must match agent install |
| `DASHBOARD_PORT` | `8080` | LAN port |
| `TZ` | `UTC` | Container timezone |

## Stop / remove

```bash
cd /opt/valheim-command-center
docker compose -f deploy/docker-compose.yml down
```

Keep `./data` if you want to preserve accounts, TOTP settings, and audit history.
