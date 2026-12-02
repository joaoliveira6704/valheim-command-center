# Security notes

This dashboard is for **LAN use only**.

## Do not expose to the public Internet

- Do not port-forward port **8080**.
- Do not port-forward RCON **2460** (ValheimRcon binds loopback and is
  allowlisted; the installers also block it with firewall rules where possible).
- Do not port-forward WebMap **3000**.
- Do not publish the `/run/valheim-agent` socket outside the host.

If you need remote access, use a VPN (WireGuard/Tailscale or equivalent) and
treat VPN peers as trusted LAN.

## Dashboard access

- Use a strong, unique admin password (12+ characters).
- Enable **TOTP**.
- Sessions use HTTP-only cookies with scrypt password hashes.
- The agent token is stored in the dashboard database (`state.json`) after
  initial setup; keep `DATA_DIR` mode `0700` and do not commit it to Git.
- `DEV_NO_AUTH=1` is only for local screenshots/testing. Never enable it in
  production.
- `MOCK_AGENT=1` is only for local UI previews without the agent.

## Host agent

- The agent has **no network listener**; it only serves the Unix socket.
- It runs as **root** so it can read `/etc/valheim`, manage `valheim.service`,
  and run SteamCMD as `valheim`. The container is not root and has no Docker
  socket.
- Socket permissions: `root:<dashboard-group>`, mode `0660`.
- Rotate the agent token only by reinstalling the agent or editing the agent
  config carefully; changing it requires updating the dashboard token too.

## Valheim server env

- `/etc/valheim/server.env` contains `SERVER_PASS`. It should be `root:root`,
  mode `0600`, owned by root, and never committed to Git.

## Files to never commit

- Agent token (`/root/valheim-agent-token.txt`, `/etc/valheim-agent/config.json`)
- RCON password (`/etc/valheim-agent/rcon.password`)
- Server password and env (`/etc/valheim/server.env`)
- Dashboard data (`DATA_DIR/state.json`, `DATA_DIR/audit.jsonl`, backups)
- SSH keys

## Backups

Backups contain world files and may include server data. Store them like game
saves: private, off-host if possible, encrypted if they leave your network.
