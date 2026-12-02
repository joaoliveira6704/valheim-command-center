# Keep items after death

In the dashboard, open **World → World modifiers**, enable **Keep items after
death**, then click **Save & restart**. A plain restart from Overview does not
save World settings.

<p align="center">
  <a href="../screenshots/world-settings.png"><img src="../screenshots/world-settings.png" alt="World settings with the keep-items-after-death modifier" width="80%"></a>
</p>

The setting writes:

```
WORLD_KEYS=deathkeepinventory
```

to `/etc/valheim/server.env`. The launcher turns it into:

```
-setkey deathkeepinventory
```

This is a **server-side Valheim world key**. Players install nothing. It creates
no tombstone and keeps the whole inventory.

## Verify it actually applied

After **Save & restart**:

```bash
sudo grep WORLD_KEYS /etc/valheim/server.env
ps -eo args | grep '[v]alheim_server' | grep -- '-setkey deathkeepinventory'
```

In the dashboard, reopen **World**: the toggle should still be on.

## If it does not work

Valheim's official Casual world modifier only keeps **equipped** gear, not the
whole backpack. If your game build ignores the hidden key, use the supported
fallback in **World → Modifiers**:

```
deathpenalty=casual
```

Click **Save & restart** again. Remember: this keeps equipped gear only.

## Important

- Changing this requires a server restart and disconnects online players.
- **Save & restart** creates a safety backup first.
- It does not grant cheats/devcommands to players.
- Crossplay and the server password are unchanged.
