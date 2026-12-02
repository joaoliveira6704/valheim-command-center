# CasaOS

CasaOS is the easiest path if your server already runs it. See the
[screenshot tour](SCREENSHOTS.md) for the dashboard you get at the end.

## Install (interactive)

```bash
cd /DATA/AppData/valheim-command-center
sudo bash deploy/install.sh
# choose "1) CasaOS app"
```

The installer checks for an x86_64 host and the 32-bit SteamCMD libraries,
offers to bootstrap Valheim if it is missing, installs the host agent, prepares
the `app/` runtime bundle, and writes `deploy/casaos-compose.local.yml` with
your GID, port and timezone. It installs that file with `casaos-cli` when
available; otherwise import it from the UI.

## Manual install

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

3. Prepare the runtime bundle. The compose file mounts
   `/DATA/AppData/valheim-command-center/app` as `/app`, and the container
   runs `/app/server/server.mjs`:

   ```bash
   cd /DATA/AppData/valheim-command-center
   sudo mkdir -p app/server app/public data
   sudo cp -R dashboard/dist/. app/public/
   sudo install -m 0644 dashboard/server/server.mjs app/server/server.mjs
   sudo chmod -R a+rX app
   sudo chown -R 1000:1000 data
   sudo chmod 700 data
   ```

   The container runs as UID/GID `1000`. If your host uses a different UID,
   change `user:` in the compose file, and change `group_add:` to match the
   GID passed as `DASHBOARD_GID` to `install-agent.sh`.

4. In CasaOS, **Import app** and select the generated compose file:

   ```
   /DATA/AppData/valheim-command-center/deploy/casaos-compose.local.yml
   ```

   `deploy/casaos-compose.local.yml` exists after running `deploy/install.sh`.
   Without it, use `deploy/casaos-compose.yml` if you kept the default paths,
   GID `1000`, port `8080`, and timezone `Europe/Lisbon`.

5. Open `http://<host-ip>:8080` and complete setup with the token.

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
git pull                              # or rsync a newer copy
sudo bash deploy/install.sh --repair  # rebuild app/, agent and compose file
```

For CasaOS, use its UI restart button instead if you prefer.
