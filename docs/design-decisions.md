# Design decisions

Settled trade-offs that look like bugs at first sight. Before "fixing" one of these, raise it as a design change.

## No static SURB upstream cap

The per-network configs carry no `[connection.surb_balancing.*]` sections. This does not uncap sessions: the client's
built-in defaults apply, 512 Kb/s for ping and 16 Mb/s for main. The client paces SURBs dynamically, so a static cap is
not needed. If ping latency or SURB starvation shows up, adding only `[connection.surb_balancing.ping]` is the targeted
fix.

## World-readable daemon log

`linux/resources/logrotate.conf` creates the log `0644 root root`. The app's log export runs as the desktop user, and
with `0640` the daemon section of an exported bundle reads `Permission denied` after every rotation. The log holds no
secrets.

## No resolver package dependency

The `.deb` depends on neither `resolvconf` nor `systemd-resolved`, not even as a Recommends (apt installs Recommends).
Installing either while NetworkManager runs replaces `/etc/resolv.conf` and leaves the host without DNS until
NetworkManager restarts. Details in [`linux/README.md`](../linux/README.md).

## Installing user is seat0 only

The Linux postinstall hands the legacy identity to seat0's active `user*` session and nothing else. `SUDO_USER` and
`USER` would give it to whoever ran apt over ssh. With nobody at the desktop the migration is deferred and the
postinstall prints the manual command.

## `ProtectSystem=strict` with an explicit write list

The unit keeps `ProtectSystem=strict` and lists every writable path in `ReadWritePaths`: the home roots for per-user
identities, plus `/etc` and `/run/resolvconf` for DNS diversion. `/var/lib/gnosisvpn` is deliberately absent, since
nothing the unit runs writes there. Hosts with homes elsewhere add their root with a `systemctl edit gnosisvpn` drop-in.
