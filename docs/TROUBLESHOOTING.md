# Troubleshooting

The [screenshot tour](SCREENSHOTS.md) shows what a healthy agent connection,
player roster, map, and settings page should look like.

## Dashboard says “host agent unavailable”

```bash
sudo systemctl status valheim-agent.service
sudo journalctl -u valheim-agent.service -n 100 --no-pager
ls -l /run/valheim-agent/agent.sock
getent group 1000
```

Expected socket: `srw-rw---- root <group> ... /run/valheim-agent/agent.sock`.
Directory: `drwxrwx--- root <group> /run/valheim-agent`.

The group must match:

- `socket_group_gid` in `/etc/valheim-agent/config.json`
- `group_add` in `casaos-compose.yml` / `DASHBOARD_GID` in `.env`
- `SupplementaryGroups` in `valheim-dashboard.service`

## Agent installed but dashboard cannot authenticate

The token changed when the agent config was recreated.

```bash
sudo cat /root/valheim-agent-token.txt
```

Paste it in **Settings → Host agent token**. Reinstalling
`install-agent.sh` normally preserves the existing token; it only generates a
new one if the config is missing or has no token.

## Lost dashboard admin password

There is no email reset. Stop the dashboard, back up `DATA_DIR`, and either
edit `DATA_DIR/state.json` or remove `DATA_DIR` and complete setup again. This
loses audit history and scheduled settings.

## RCON not connected

```bash
sudo systemctl status valheim.service
sudo journalctl -u valheim.service -n 150 --no-pager
sudo ss -ltnp | grep 2460
```

If BepInEx failed to load, roll back:

```bash
sudo bash /srv/valheim-kit/deploy/disable-rcon.sh
```

Then try the install again after fixing the server.

## WebMap/terrain map blank

```bash
curl -fsS http://127.0.0.1:3000/health
sudo ss -ltnp | grep 3000
sudo journalctl -u valheim.service -n 150 --no-pager
```

Remember: WebMap only shows areas players have explored, and only shows live
player markers for players with **Visible to other players** enabled on the
in-game map.

## Keep items after death still drops items

See [`KEEP-ITEMS.md`](KEEP-ITEMS.md). Usually the setting was saved but the
server was not restarted via **Save & restart**, or the game build ignores the
hidden key and needs `deathpenalty=casual` instead.

## Socket group does not exist

If no group has GID 1000, the installer creates
`valheim-dashboard` with GID 1000. If GID 1000 is taken by another group, it
uses that group. You can force a GID:

```bash
sudo DASHBOARD_GID=1234 bash /srv/valheim-kit/deploy/install-agent.sh
```

Then update the dashboard's `group_add` / `DASHBOARD_GID` to `1234` and restart
the dashboard.

## Server will not start after a launcher change

Restore the original launcher:

```bash
sudo cp -a /usr/local/bin/valheim-start.vanilla /usr/local/bin/valheim-start
sudo systemctl restart valheim.service
```

The old environment file backup is
`/etc/valheim/server.env.bak.<timestamp>`.

## Server password visible in process list

`/etc/valheim/server.env` is root-only and the hardening drop-in sets
`ProtectProc=invisible`. Restart `valheim.service` after installing hardening.
Never make `/etc/valheim` world-readable.

## Plain Docker permission denied

Either use `sudo docker compose ...` or add your user to the `docker` group
knowingly. That group is effectively root-equivalent. CasaOS avoids this need.

## SteamCMD: “cannot execute: required file not found”

The SteamCMD bootstrap is a 32-bit binary. Install the 32-bit runtime:

```bash
sudo dpkg --add-architecture i386
sudo apt-get update
sudo apt-get install -y lib32gcc-s1 lib32stdc++6
ldd /home/valheim/steamcmd/linux32/steamcmd | grep 'not found' || echo "libs OK"
```

Then re-run `sudo bash deploy/setup-valheim-host.sh` (or
`sudo bash deploy/install.sh`). If the host is not `x86_64`, Valheim's server
cannot run natively — check with `uname -m`.

## SteamCMD: “Timed out waiting for update to start”

SteamCMD logged in but never queued the app download. Check these in order:

1. **Disk space** on the filesystem holding `/home/valheim`. Valheim needs
   about 3 GB, and SteamCMD preallocates it before downloading:

   ```bash
   df -h /home/valheim
   ```

2. **Ownership of the SteamCMD tree.** It must belong to `valheim`, even if it
   was installed earlier by root. A root-owned tree makes the client's own
   self-update fail silently:

   ```bash
   sudo chown -R valheim:valheim /home/valheim/steamcmd
   ```

3. **A stale partial download:**

   ```bash
   sudo rm -rf /home/valheim/server/steamapps/downloading/896660
   ```

4. **The real reason**, in SteamCMD's own log:

   ```bash
   sudo tail -60 /home/valheim/Steam/logs/stderr.txt
   ```

Then retry with the install directory pinned. `+force_install_dir` must come
before `+login`:

```bash
sudo -u valheim /home/valheim/steamcmd/steamcmd.sh \
  +force_install_dir /home/valheim/server \
  +login anonymous \
  +app_update 896660 -beta default validate \
  +quit
```

The first run of a freshly downloaded SteamCMD self-updates its client and can
abort the app update; running it again usually succeeds. The kit's scripts do
all of the above automatically.

## Container crash-loops: “Cannot find module '/app/server/server.mjs'”

The compose file mounts `<kit>/app` as `/app`, but that bundle is generated. Run
the installer (`sudo bash deploy/install.sh`) or follow the manual app-bundle
step in [`CASAOS.md`](CASAOS.md). Do not import the compose file against a kit
that has no `app/server/server.mjs`.
