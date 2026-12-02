# Optional server-side plugins

Both plugins live **on the dedicated server**. Players install nothing. Add
them one at a time and run a crossplay canary after each change.

See the [screenshot tour](SCREENSHOTS.md) for the player roster, console, and
terrain map.

## ValheimRcon 1.6.4

Installs BepInEx `5.4.2360` + ValheimRcon `1.6.4`. It gives the dashboard live
players, details, admin list (`addAdmin`/`removeAdmin` only), manual save,
console commands, and live logs.

```bash
sudo bash /srv/valheim-kit/deploy/install-rcon.sh
# or /DATA/AppData/valheim-command-center/deploy/install-rcon.sh
```

The script:

- stops the server for a consistent backup,
- creates a world backup through the agent,
- downloads and installs BepInEx and the plugin,
- generates a 28-character RCON password at
  `/etc/valheim-agent/rcon.password`,
- writes `org.tristan.rcon.cfg` with `Port = 2460` and
  `Whitelist IP mask = 127.0.0.1/32`,
- sets `RCON_ENABLED=1`, restarts, and tests the connection.

Never forward TCP `2460`. The dashboard is the only RCON client.

### Verify

1. Join with a **Steam** client; confirm your character appears in **Players**.
2. Use **Console** and run `players` or `say RCON online`.
3. Join with a **console/Xbox** client as the crossplay canary.

<p align="center">
  <a href="../screenshots/players.png"><img src="../screenshots/players.png" alt="Player roster with online and offline players" width="80%"></a>
</p>
<p align="center">
  <a href="../screenshots/console.png"><img src="../screenshots/console.png" alt="Live console and RCON command history" width="80%"></a>
</p>

If anything breaks:

```bash
sudo bash /srv/valheim-kit/deploy/disable-rcon.sh
```

This moves BepInEx out of the server directory and starts vanilla Valheim. The
moved files are kept under `/home/valheim/backups/dashboard/disabled-rcon/`.

## WebMap 2.10.0

Requires BepInEx (install RCON first, or install BepInEx separately).

```bash
sudo bash /srv/valheim-kit/deploy/install-webmap.sh
```

- Serves the real world render at `http://127.0.0.1:3000`.
- Installer adds a firewall rule denying non-loopback access to `3000` and a
  systemd unit to persist it.
- The dashboard proxies `/map/health`, `/map/state`, `/map/image`, `/map/fog`
  through the agent, so the map is never published.
- Live markers only appear for players who enable **Visible to other players**
  on the in-game map (`M`).

<p align="center">
  <a href="../screenshots/map.png"><img src="../screenshots/map.png" alt="Coordinate map and optional terrain layer" width="72%"></a>
</p>

Rollback:

```bash
sudo bash /srv/valheim-kit/deploy/disable-webmap.sh
```

BepInEx/ValheimRcon stays installed; use `disable-rcon.sh` for a fully vanilla
server.

## Why no client mods

The dashboard talks to the root agent over a Unix socket. The agent talks to
RCON/WebMap on loopback. Your Steam and console clients use only normal Valheim
ports and crossplay relay. No mods are pushed to clients.

## Plugin sources

- BepInExPack Valheim:
  `https://thunderstore.io/package/download/denikson/BepInExPack_Valheim/5.4.2360/`
- ValheimRcon:
  `https://thunderstore.io/package/download/Tristan/ValheimRcon/1.6.4/`
- WebMap:
  `https://thunderstore.io/package/download/Mubs/WebMap/2.10.0/`
