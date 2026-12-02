# CasaOS

CasaOS is the easiest path if your server already runs it. See the
[screenshot tour](SCREENSHOTS.md) for the dashboard you get at the end.

## Install

1. Copy this folder to:

   ```
   /DATA/AppData/valheim-command-center
   ```

   For example, from your workstation:

   ```bash
   rsync -az --exclude node_modules --exclude data \
     ./ <user>@<host-ip>:/DATA/AppData/valheim-command-center/
   ```

2. Run the host agent installer first:

   ```bash
   ssh <user>@<host-ip>
   sudo bash /DATA/AppData/valheim-command-center/deploy/install-agent.sh
   ```

   Save the token it prints.

3. In CasaOS, **Import app** and select:

   ```
   /DATA/AppData/valheim-command-center/deploy/casaos-compose.yml
   ```

4. Open `http://<host-ip>:8080` and complete setup with the token.

## What the container gets

- `node:22-alpine` (public image, no custom registry).
- Runs as `1000:1000`, supplementary group `1000`.
- Mounts only:
  - `/DATA/AppData/valheim-command-center/app` → `/app` (read-only)
  - `/DATA/AppData/valheim-command-center/data` → `/data`
  - `/run/valheim-agent` → `/run/valheim-agent`
- No Docker socket, no host network, all capabilities dropped, read-only root FS.

## If the agent is unavailable

Check the socket group matches `group_add` in `casaos-compose.yml`:

```bash
ls -l /run/valheim-agent/agent.sock
getent group 1000
sudo journalctl -u valheim-agent -n 80 --no-pager
```

If you installed the agent with `DASHBOARD_GID=1234`, change `group_add` to
`"1234"` before importing the app.

## Upgrade frontend/server only

```bash
cd /DATA/AppData/valheim-command-center
git pull                       # or rsync a newer copy
bash deploy/install-dashboard-local.sh   # optional if you also use plain Docker
sudo docker restart valheim-command-center
```

For CasaOS, use its UI restart button instead if you prefer.
