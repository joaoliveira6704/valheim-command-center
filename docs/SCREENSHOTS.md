# Screenshot tour

A visual tour of the dashboard. Every capture uses the sanitized mock dataset:
server **My Valheim Realm**, world **Midgard**, players **Astrid**, **Bjorn**,
**Freya**, and **Leif**. No real server names, player names, IP addresses,
tokens, or world files are shown.

[Back to the main README](../README.md)

| | |
|:---:|:---:|
| <a href="../screenshots/signin.png"><img src="../screenshots/signin.png" alt="Sign in with password and authenticator code" width="100%"></a><br>**Sign in**<br><sub>Password + TOTP. LAN only, no public login.</sub> | <a href="../screenshots/overview.png"><img src="../screenshots/overview.png" alt="Overview dashboard with live status and host load" width="100%"></a><br>**Overview**<br><sub>Live status, uptime, saves, host load, backup state, and recent activity.</sub> |
| <a href="../screenshots/players.png"><img src="../screenshots/players.png" alt="Player roster with online and offline players" width="100%"></a><br>**Players**<br><sub>Online and offline roster, platform, join port, and admin actions. Requires RCON.</sub> | <a href="../screenshots/console.png"><img src="../screenshots/console.png" alt="Live server console and RCON command history" width="100%"></a><br>**Console**<br><sub>Live journal output, severity filters, and RCON command history.</sub> |
| <a href="../screenshots/map.png"><img src="../screenshots/map.png" alt="Coordinate map with optional terrain layer" width="100%"></a><br>**Map**<br><sub>Coordinate grid and optional terrain render with fog of war.</sub> | <a href="../screenshots/world-settings.png"><img src="../screenshots/world-settings.png" alt="World settings, RCON, and world modifiers" width="100%"></a><br>**World & settings**<br><sub>Identity, saves, RCON, world modifiers, and keep-items after death.</sub> |
| <a href="../screenshots/backups.png"><img src="../screenshots/backups.png" alt="Backup library with manual and pre-update snapshots" width="100%"></a><br>**Backups**<br><sub>Manual, pre-update, and automatic snapshots with restore and download.</sub> | <a href="../screenshots/updates.png"><img src="../screenshots/updates.png" alt="SteamCMD update check and update workflow" width="100%"></a><br>**Updates**<br><sub>SteamCMD build check, pre-update backup, validated update, and restart.</sub> |
| <a href="../screenshots/audit-log.png"><img src="../screenshots/audit-log.png" alt="Audit log with actions, actors, and results" width="100%"></a><br>**Audit log**<br><sub>Every action, actor, result, and source, stored locally.</sub> | <a href="../screenshots/settings.png"><img src="../screenshots/settings.png" alt="Dashboard settings, agent token, TOTP, and automation" width="100%"></a><br>**Settings**<br><sub>Agent token, TOTP, automation, display, and refresh settings.</sub> |

## Using these images

- Click any image to open the full-size PNG.
- The screenshots are for documentation only. The dashboard is LAN-only.
- To recapture them after a UI change, run the dashboard with `MOCK_AGENT=1`
  and use the generic mock data, not a live server.
