# Gnosis VPN macOS PKG Installer

This directory contains the macOS PKG installer implementation for Gnosis VPN Client. The installer provides a
user-friendly graphical interface for installing and configuring the Gnosis VPN client on macOS systems.

## Features

- **Custom UI**: Professional welcome, readme, and completion screens with branding
- **System Requirements Check**: Validates macOS version (floor from `config/min-os.json`) and Apple Silicon
  architecture
- **Incremental Updates**: Detects previous installations and only updates changed binaries
- **Configuration Preservation**: Maintains user settings during updates when possible
- **Version Tracking**: Tracks installation versions for better update management
- **Automatic Backups**: Creates backups of binaries and configurations before updates
- **WireGuard Integration**: Automatically detects and installs WireGuard tools if needed
- **Network Selection**: Piz Palu Prod, Piz Palu Staging or Piz Palu Dev
- **Configuration Generation**: Creates `config.toml` for the selected network; the Piz Palu networks ship no
  destinations and rely on the client finding exit nodes at runtime
- **macOS Integration**: Removes quarantine attributes and sets proper permissions
- **Management Tools**: Includes utility for managing installations and backups

### Management Tools

The installer includes a management utility accessible via:

```bash
gnosis_vpn-manager [command]
```

**Available commands:**

- `status` - Show complete installation status
- `version` - Display current installation version
- `backups` - List available backup files
- `restore` - Restore configuration from backup (requires sudo)
- `cleanup` - Clean up old backup files (requires sudo)

## Configuration

### Environment Variables

The installer scripts support these environment variables:

- `INSTALLER_CHOICE_NETWORK`: Network selection; one of the networks the installer ships (listed in the pkg's baked
  `networks` file), defaulting to the first of them, "piz-palu-prod". A value the installer does not ship falls back to
  that default. An install configured for a jura network this installer does not ship moves to its piz-palu replacement
  instead, whatever was chosen (see [Moving off a replaced network](#moving-off-a-replaced-network-jura--piz-palu)).
- `INSTALLER_CHOICE_LOGLEVEL`: Log level service mode ( "debug" or "info", default: "info")

The network and log-level groups in the installer's Customize pane work like radio buttons: ticking another option
unticks the current one. Both start on the previous install's choices, which `postinstall` records in
`/Library/Application Support/GnosisVPN/installer/installed.plist`, so clicking through an update keeps them.

### Leaving the app closed

`postinstall` ends by opening Gnosis VPN. It skips that once when the file
`/Library/Application Support/GnosisVPN/installer/no_launch` exists, and deletes the file. The updater writes it for
`gnosis_vpn-update install --no-launch`, which the app runs for an update it installs while quitting. Nothing else about
the install changes.

### Installation Locations

After installation, files are located at:

- Binaries: `/usr/local/bin/`
  - `gnosis_vpn-root` - Root VPN daemon
  - `gnosis_vpn-worker` - VPN worker binary
  - `gnosis_vpn-ctl` - Control utility
  - `gnosis_vpn-update` - Self-updater utility
  - `gnosis_vpn-migrate` - Legacy identity migration (run by the installer, and by hand after a failed migration)
  - `gnosis_vpn-telemetry` - Forwards the client's metrics to an OTLP/HTTP collector (not started by the installer)
- Application: `/Applications/Gnosis VPN.app`
- Configuration: `/etc/gnosisvpn/config.toml`
- Per-user identity: `~/Library/Application Support/GnosisVPN/networks/<network>/` (each user's own data)
- Updater state, legacy identity backups: `/Library/Application Support/GnosisVPN/`
- Logs Pre-install: `/Library/Logs/GnosisVPN/installer/preinstall.log`
- Logs Post-install: `/Library/Logs/GnosisVPN/installer/postinstall.log`
- Logs Identity migration: `/Library/Logs/GnosisVPN/installer/migrate.log`

### Identity Migration on Upgrade

Releases before the per-user layout ran the worker as a `gnosisvpn` system user with one shared identity in
`/Library/Application Support/GnosisVPN/.config/`. On upgrade, `postinstall` runs
`gnosis_vpn-migrate identity --user <console user>` after the old service was stopped and before the new one is loaded,
moving that identity into the console user's layout and renaming the legacy directory to `.config.migrated-<timestamp>`.
The `gnosisvpn` user is removed once the migration succeeds; the group stays. Without a console session the migration is
skipped with a warning, the service starts, and the legacy identity stays intact for a manual
`sudo gnosis_vpn-migrate identity --user <name> --replace` (`--replace` because a connection made in the meantime may
already have created a per-user identity).

If the migration fails, Installer.app still reports success, but the launchd service is installed **disabled** and not
bootstrapped, so neither the install nor the next boot can create a fresh identity that shadows the legacy one.
`postinstall.log` ends with three ways forward, then the start command:

```bash
sudo gnosis_vpn-migrate identity --user <name>      # retry after fixing the cause
sudo gnosis_vpn-migrate upload-log                  # send the migrate + installer logs to support
sudo gnosis_vpn-migrate start-clean --user <name>   # give up on the legacy identity, start fresh
sudo launchctl enable system/com.gnosisvpn.gnosisvpnclient && sudo launchctl bootstrap system /Library/LaunchDaemons/com.gnosisvpn.gnosisvpnclient.plist
```

When the failure is a conflict (the user already has an identity for that network, exit code 75), the block offers
`identity --user <name> --replace` (keep the legacy identity) and a bare `start-clean` (keep the current one) instead.

`gnosis_vpn-migrate identity` is idempotent, so re-running the pkg after a failure is safe.

### Moving off a replaced network (jura → piz-palu)

piz-palu replaces jura (`jura-<env>` → `piz-palu-<env>`). When the pkg ships the piz-palu network and
`/etc/gnosisvpn/config.toml` points at its jura counterpart, `postinstall` selects the piz-palu network over the
installer choice. This happens once: an updater-driven install applies the Distribution defaults, and a GUI default
cannot be told apart from a deliberate pick. The next install sees a piz-palu link and follows the choice again. Then:

1. The jura `<network>.toml` files are removed from `/etc/gnosisvpn/`; a later install that ships jura again re-creates
   them from its templates.
2. The legacy identity is migrated onto the **jura** network (`gnosis_vpn-migrate identity --network jura-<env>`), next
   to the safe that belongs to it.
3. `gnosis_vpn-migrate switch-network --from jura-<env> --to piz-palu-<env>` copies every user's `hopr.id` and
   `hopr.pass` (homes under `/Users`) to `networks/piz-palu-<env>/`, so the node address (EOA) stays the same. The
   client finds or deploys a piz-palu safe; the jura safe is backed up as
   `~/Library/Application Support/GnosisVPN/networks/jura-<env>/hopr.safe.jura-<env>.bak`, and the jura dirs stay in
   place.

A failure in step 2 or 3 leaves the service unloaded, like any failed migration, and `postinstall.log` lists the
remaining steps, ending with `sudo gnosis_vpn-migrate switch-network --from jura-<env> --to piz-palu-<env>`. The move is
recorded before `config.toml` changes, so the next install resumes it, and a rolled-back install restores the old
`config.toml` link rather than a copy. The build refuses a `gnosis_vpn-migrate` without `switch-network`.

## Uninstallation

To completely remove Gnosis VPN from your system:

### Option 1: Using the Uninstall Script (Recommended)

```bash
cd mac
sudo ./uninstall.sh
```

By default the script removes the software (binaries, launchd service, app, update downloads, package receipt, and the
sudoers file and `gnosisvpn` group older installers created) and keeps the configuration, logs and user data, so a
reinstall picks up where it left off. It then asks whether to delete those as well; `sudo ./uninstall.sh --purge`
answers yes without asking. A purge removes `/etc/gnosisvpn/` (backed up to `~/gnosis-vpn-config-backup-*`), the logs,
the installer choices, the killswitch settings (`/var/db/gnosisvpn/`) and every user's caches, logs and app data,
including the ticket store (`tickets.redb`). It records a replaced network from the `config.toml` link in
`network-switch-pending`, so the next install still moves identities off it.

Identities are never deleted: the per-user `hopr.id`, `hopr.pass` and PIX state under
`~/Library/Application Support/GnosisVPN/`, and the legacy identity backups in
`/Library/Application Support/GnosisVPN/`.

## Security

- Scripts run with root privileges during installation
- Binaries are downloaded over HTTPS from GitHub at build time
- SHA-256 checksums are verified for all downloaded binaries (build fails if verification fails)
- App binary is packaged directly into the PKG
- No personal information is collected or transmitted

### Accounts and Privileges

No service account exists. `gnosis_vpn-root` runs as `root` under launchd and spawns `gnosis_vpn-worker` as whichever
user asks for a connection; that worker keeps its identity under the user's own home.

- **No sudoers rules, no permission group**: the app asks for an administrator password through the macOS dialog when it
  starts the service or installs an update; opening the app and connecting never ask
  - The installer makes no Directory Services changes (no `dscl`/`dseditgroup`): those trigger macOS's "Installer would
    like to administer your computer" prompt
  - An upgrade deletes `/etc/sudoers.d/gnosis-vpn`; the `gnosisvpn` group and service user from older installs stay
    until `uninstall.sh` removes them
  - The worker runs under a bare gid, `GNOSISVPN_WORKER_GID` in the LaunchDaemon plist: postinstall picks one that no
    group record and no user's primary group claims, read with `dscl` only, and an upgrade keeps it. pf lets the
    worker's traffic out by that gid

- **Permission Structure**:
  - Configuration files: `root:wheel`, world-readable (`644`)
  - Binaries: `root:wheel`; `gnosis_vpn-root` is `750`, everything else `755`
  - `/Library/Logs/GnosisVPN`, `/Library/Application Support/GnosisVPN`: `root:wheel 755`
  - Per-user identity: `~/Library/Application Support/GnosisVPN/networks/<network>/`, owned by that user
