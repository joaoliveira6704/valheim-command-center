# Bare Node (no Docker, no CasaOS)

You can run the dashboard API directly with Node.js. This guide keeps the source
kit at `/srv/valheim-kit` and the runtime at `/opt/valheim-command-center`.

See the [screenshot tour](SCREENSHOTS.md) for the UI.

## Fast path

```bash
cd /srv/valheim-kit
sudo bash deploy/install.sh
# choose "3) Standalone, no Docker"
```

The installer installs Node 22 if needed, creates the `vcc` user, writes the
systemd unit with the correct socket group, and health-checks the dashboard.
The manual steps below are the same thing.

## 1. Put the kit on the host

```bash
sudo install -d -m 0755 /srv/valheim-kit
# copy this folder's contents into /srv/valheim-kit
```

## 2. Install Node and create a service user

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
sudo useradd --system --create-home --shell /usr/sbin/nologin vcc
```

## 3. Install the agent first

```bash
sudo bash /srv/valheim-kit/deploy/install-agent.sh
```

Note the socket group GID (default `1000`). Make the Node user a member of that
group:

```bash
SOCKET_GROUP="$(getent group 1000 | cut -d: -f1)"
sudo usermod -aG "$SOCKET_GROUP" vcc
```

If you used `DASHBOARD_GID=1234`, replace `1000` above with `1234`.

## 4. Install the runtime files

```bash
sudo install -d -m 0755 -o vcc -g vcc \
  /opt/valheim-command-center/app/public \
  /opt/valheim-command-center/app/server \
  /opt/valheim-command-center/data
sudo cp -R /srv/valheim-kit/dashboard/dist/. \
  /opt/valheim-command-center/app/public/
sudo install -m 0644 -o vcc -g vcc \
  /srv/valheim-kit/dashboard/server/server.mjs \
  /opt/valheim-command-center/app/server/server.mjs
sudo chmod 700 /opt/valheim-command-center/data
```

## 5. Install the systemd unit

Edit `/srv/valheim-kit/deploy/valheim-dashboard.service`:

- replace `SupplementaryGroups=CHANGE_ME` with the socket group name from step 3,
- keep the default paths if you followed this guide.

Then:

```bash
sudo install -m 0644 -o root -g root \
  /srv/valheim-kit/deploy/valheim-dashboard.service \
  /etc/systemd/system/valheim-dashboard.service
sudo systemctl daemon-reload
sudo systemctl enable --now valheim-dashboard.service
sudo systemctl status valheim-dashboard.service
```

Open `http://<host-ip>:8080` and complete setup.

## Notes

- No container: the process runs as `vcc`, still non-root.
- Data lives in `/opt/valheim-command-center/data` and stays mode `0700`.
- Keep `8080` LAN-only. Use a VPN for remote access.
