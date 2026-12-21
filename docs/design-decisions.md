# Design decisions

Settled trade-offs that look like bugs at first sight. Each entry names its evidence. Before "fixing" one of these,
reopen the decision on its issue.

## No static SURB upstream cap

The per-network configs carry no `[connection.surb_balancing.*]` sections. This does not uncap sessions: the client's
built-in defaults apply, 512 Kb/s for ping (lower than the 12 Mb/s once configured) and 16 Mb/s for main. The static cap
was a workaround from before the client paced SURBs dynamically. If ping latency or SURB starvation shows up,
reinstating only `[connection.surb_balancing.ping]` is the targeted fix.

Evidence: [PR 455](https://github.com/gnosis/gnosis_vpn/pull/455), reverting
[PR 398](https://github.com/gnosis/gnosis_vpn/pull/398).

## World-readable daemon log

`linux/resources/logrotate.conf` creates the log `0644 root root`. The app's log export runs as the desktop user, and
with `0640` the daemon section of an exported bundle read `Permission denied` after every rotation. The log holds no
secrets.

Evidence: GNO-905, [PR 505](https://github.com/gnosis/gnosis_vpn/pull/505).

## No resolver package dependency

The `.deb` depends on neither `resolvconf` nor `systemd-resolved`, not even as a Recommends (apt installs Recommends).
Installing either while NetworkManager runs replaces `/etc/resolv.conf` and leaves the host without DNS until
NetworkManager restarts. Details in [`linux/README.md`](../linux/README.md).

Evidence: GNO-898, [PR 497](https://github.com/gnosis/gnosis_vpn/pull/497).

## Releases below v0.93.0 have no installer assets

On 2026-09-16 the `.deb`, `.pkg` and their sidecars were deleted from every GitHub release from v0.75.5 to v0.92.0. The
releases, notes and tags stay. Those builds baked the retired Blokli endpoints into a fresh install, and the release
assets were the last way to install them. The raw component binaries on v0.80.0 and v0.81.x were kept because they
configure no endpoint.

Evidence: [PR 389](https://github.com/gnosis/gnosis_vpn/pull/389) introduced the replacement endpoints.

## Installing user is seat0 only

The Linux postinstall hands the legacy identity to seat0's active `user*` session and nothing else. `SUDO_USER` and
`USER` would give it to whoever ran apt over ssh. With nobody at the desktop the migration is deferred and the
postinstall prints the manual command.

Evidence: GNO-810, [PR 587](https://github.com/gnosis/gnosis_vpn/pull/587).

## `ProtectSystem=strict` with an explicit write list

The unit keeps `ProtectSystem=strict` and lists every writable path in `ReadWritePaths`: the home roots for per-user
identities, plus `/etc` and `/run/resolvconf` for DNS diversion. `/var/lib/gnosisvpn` is deliberately absent, since
nothing the unit runs writes there. Hosts with homes elsewhere add their root with a `systemctl edit gnosisvpn` drop-in.

Evidence: GNO-810, [PR 587](https://github.com/gnosis/gnosis_vpn/pull/587); GNO-1168,
[PR 962](https://github.com/gnosis/gnosis_vpn/pull/962).

## No minimum client version for the per-user layout

`resolve-build-versions.sh` pins no client floor for the per-user layout: the per-user client and this installer ship
together, so a guard would never fire.

Evidence: GNO-810, [PR 587](https://github.com/gnosis/gnosis_vpn/pull/587).
