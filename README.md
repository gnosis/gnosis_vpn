# Gnosis VPN

This repository collects the binary artifacts that compose the Gnosis VPN project.

## Installation

### Debian / Ubuntu

Install via the APT repository (recommended):

```bash
curl -fsSL https://download.gnosisvpn.io/linux/install.sh | bash
```

The script prompts for `sudo` itself when it needs to add the APT repository, install the package, or manage the systemd
service — once, up front, then caches it for the rest of the run. For non-interactive/headless use (no controlling
terminal for a sudo password prompt, e.g. CI or provisioning) or when already running as root, pipe into `sudo bash`
instead:

```bash
curl -fsSL https://download.gnosisvpn.io/linux/install.sh | sudo bash
```

The installer accepts options after `-s --`:

- `--channel=<stable|snapshot>` — APT channel to subscribe to; `snapshot` is the nightly channel (default: `stable`).
  The retired `experimental` channel is accepted and selects `snapshot`. Env var: `GNOSISVPN_CHANNEL`.

  ```bash
  curl -fsSL https://download.gnosisvpn.io/linux/install.sh | bash -s -- --channel=snapshot
  ```

- `--network=<name>` — network to configure: `piz-palu-prod` (default), `piz-palu-staging` or `piz-palu-dev`, on either
  channel. A replaced jura network moves to its piz-palu successor. Env var: `GNOSISVPN_NETWORK`.

  When the existing choice is shipped by the selected channel, omitting `--network` keeps it; a replaced network moves
  to its successor (`jura-prod` → `piz-palu-prod`); otherwise, the installer selects that channel's default.

  ```bash
  curl -fsSL https://download.gnosisvpn.io/linux/install.sh | bash -s -- --channel=snapshot --network=piz-palu-dev
  ```

- `--reset-identity` — move the **legacy** single-user identity directory (`/var/lib/gnosisvpn/.config/`, holding the
  HOPR identity, safe, and node database) aside to `.config.<timestamp>.bak`. It covers the legacy layout only and does
  nothing to migrated, per-user identities (see [Per-user layout](#per-user-layout-and-identity-migration)); to reset
  one of those, stop the client and move `~/.local/share/gnosisvpn/networks/<network>/` aside as that user. The network
  selection and Blokli endpoint (`/etc/gnosisvpn/gnosisvpn-dynamic.env`) are kept. Env var:
  `GNOSISVPN_RESET_IDENTITY=true`.

  ```bash
  curl -fsSL https://download.gnosisvpn.io/linux/install.sh | bash -s -- --reset-identity
  ```

- `-h`, `--help` — show the installer's help and exit.

  ```bash
  curl -fsSL https://download.gnosisvpn.io/linux/install.sh | bash -s -- --help
  ```

Snapshot installs and upgrades pull from `download.gnosisvpn.io` only — the IPFS mirror serves just the stable suite.

**One installer line.** Every build packages the `main` line of the client and app (`0.100.0` and above, see
`COMPONENT_VERSION_BOUNDARY` in `config/channels.sh`) with the piz-palu networks. The v4 line (`release/hoprdv4`, jura
networks) ended with 0.97.1; stable serves the main line since v1.0.0, and 0.97.1 installs get an end-of-life notice
(`config/end-of-life.json`). The `experimental` channel is retired; its APT suite and manifest entry mirror snapshot, so
experimental hosts upgrade onto snapshot.

**Switching channels:** re-run the installer with the desired `--channel`. When the target channel's newest package is
older than the installed one, the installer performs a pinned downgrade (plain `apt upgrade` would never move back on
its own). Caution: a re-run without `--channel` selects the default (stable) — on a snapshot installation, pass that
channel again when re-running, e.g. to switch networks. Manually installing a `.deb` from another channel
(`sudo apt install ./gnosisvpn_*.deb`) re-points `/etc/apt/sources.list.d/gnosisvpn.sources` at that package's channel;
run `sudo apt-get update` afterwards.

The installer sets up the channel's default network on first install and keeps an existing choice the channel ships on
re-runs. To pick a different network — or to switch an existing installation — pass `--network` (combinable with
`--channel`; see [.deb Installation Environment Variables](#deb-installation-environment-variables)):

```bash
curl -fsSL https://download.gnosisvpn.io/linux/install.sh | bash -s -- --channel=snapshot --network=piz-palu-dev
```

Manual repo setup (equivalent to what the installer does for the stable channel — it lists both mirrors, the IPFS/ENS
gateway and the CDN, as independent sources of the same signed packages; for the other channels set both `Suites:` and
`Components:` to `snapshot` and list only the `download.gnosisvpn.io` URI). The `$(dpkg --print-architecture)` command
detects the host architecture automatically:

```bash
# 1. Add the signing key
sudo install -dm 0755 /etc/apt/keyrings
curl -fsSL https://download.gnosisvpn.io/linux/apt/gnosisvpn-archive-keyring.gpg \
  | sudo install -m 0644 /dev/stdin /etc/apt/keyrings/gnosisvpn-archive-keyring.gpg

# 2. Add the repository
sudo tee /etc/apt/sources.list.d/gnosisvpn.sources >/dev/null <<EOF
Types: deb
URIs: https://download.vpn.gnosis.eth.limo/linux/apt https://download.gnosisvpn.io/linux/apt
Suites: stable
Components: main
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/gnosisvpn-archive-keyring.gpg
EOF

# 3. Install
sudo apt-get update && sudo apt-get install -y gnosisvpn
```

Manual `.deb` download is available directly from [the releases page](https://github.com/gnosis/gnosis_vpn/releases), or
the APT pool at `https://download.gnosisvpn.io/linux/apt/pool/main/g/gnosisvpn/gnosisvpn_<version>_<arch>.deb` (with
matching `.asc` and `.sha256` sidecars at the same prefix). See [SECURITY.md](./SECURITY.md) for verification.

Install:

Either double-click the `.deb` file to open it in the App Center and then click the Install button, or run:

```bash
sudo apt install ./gnosisvpn_*.deb
```

To pick a network (and optionally a custom Blokli endpoint) when installing the `.deb` directly, set the environment
variables with `sudo env` (a plain `sudo GNOSISVPN_NETWORK=... apt install` only passes the variable through if your
sudoers policy keeps it, which is often disabled; `sudo env` always works):

```bash
sudo env GNOSISVPN_NETWORK=piz-palu-prod apt install ./gnosisvpn_*.deb
sudo env GNOSISVPN_NETWORK=piz-palu-prod GNOSISVPN_HOPR_BLOKLI_URL=https://blokli.piz-palu.gnosisvpn.io apt install ./gnosisvpn_*.deb
```

Note: re-installing the **same version** via `apt` does nothing — the package scripts don't re-run, so environment
variables passed this way are silently ignored. To change settings on an existing installation, re-run the installer
script with the matching flag (or use `sudo env GNOSISVPN_...=<value> dpkg -i ./gnosisvpn_*.deb`).

Installing the `.deb` directly also registers the APT source for the package's own channel, so subsequent
`apt-get update && apt-get upgrade` picks up new releases without running the installer script. The channel is inferred
from the package version: a version containing `+` is snapshot, and a plain `x.y.z` is stable. An existing
`/etc/apt/sources.list.d/gnosisvpn.sources` is left untouched unless it tracks a different channel.

Uninstall:

```bash
sudo apt remove gnosisvpn
```

`remove` keeps `/etc/gnosisvpn` and `/var/lib/gnosisvpn`; `purge` removes `/etc/gnosisvpn` and the killswitch settings
(`/var/lib/gnosisvpn/killswitch.json`) and moves the legacy identity directory and its backups
(`/var/lib/gnosisvpn/.config*`) to `/var/backups/gnosisvpn/<timestamp>/`, readable by root only. The package never
deletes key material: delete that backup by hand once the Safe is drained. Per-user identities under
`~/.local/share/gnosisvpn/` are each user's own data and are never touched by install, remove or purge.

### Fedora

There is no DNF repository yet: download the `.rpm` from
[the releases page](https://github.com/gnosis/gnosis_vpn/releases) (snapshots:
`https://download.gnosisvpn.io/linux/rpm/latest/`) or [build it yourself](#fedora-rpm-without-nix), then install it with
`dnf`, which pulls in `webkit2gtk4.1`, `gtk3`, `libayatana-appindicator-gtk3` and the other dependencies:

```bash
sudo dnf install ./gnosisvpn-*.rpm
```

On RHEL, AlmaLinux or Rocky 10, enable [EPEL](https://docs.fedoraproject.org/en-US/epel/) first: it provides
`webkit2gtk4.1` and `libayatana-appindicator-gtk3`.

Release packages are signed; import the key once to verify them:

```bash
sudo rpm --import https://raw.githubusercontent.com/gnosis/gnosis_vpn/main/gnosisvpn-public-key.asc
rpm -K ./gnosisvpn-*.rpm
```

The [environment variables](#deb-installation-environment-variables) work the same way, e.g.
`sudo env GNOSISVPN_NETWORK=jura-dev dnf install ./gnosisvpn-*.rpm`. Upgrade by installing a newer `.rpm` the same way.

Uninstall:

```bash
sudo dnf remove gnosisvpn
```

RPM has no separate purge, so `dnf remove` behaves like `apt purge` above: `/etc/gnosisvpn`, the killswitch settings and
the logs are removed and the legacy identity is moved to `/var/backups/gnosisvpn/<timestamp>/`.

### Per-user layout and identity migration

The package creates no service account. `gnosisvpn.service` runs `gnosis_vpn-root` as root; the root process spawns
`gnosis_vpn-worker` as whichever user asks for a connection, and that worker keeps its HOPR identity, safe and node
database under the user's own home (`~/.local/share/gnosisvpn/networks/<network>/`). `/var/lib/gnosisvpn` only holds
updater state, the killswitch state and legacy backups. The systemd unit therefore allows writes under `/home` and
`/var/home` (`ReadWritePaths`); a user whose home lives elsewhere needs that path added via a drop-in:

```sh
sudo systemctl edit gnosisvpn
# [Service]
# ReadWritePaths=<home root>
```

The unit also allows writes to `/etc` and `/run/resolvconf`: diverting DNS through the tunnel rewrites
`/etc/resolv.conf` or registers with resolvconf where systemd-resolved does not own it.

Releases before this layout ran the worker as a `gnosisvpn` system user with one shared identity in
`/var/lib/gnosisvpn/.config/`. On upgrade, `postinstall.sh` runs `gnosis_vpn-migrate identity --user <name>` (from the
[toolkit](https://github.com/gnosis/gnosis_vpn-toolkit)) between stopping the old service and starting the new one,
moving that identity into the layout of the user logged in at the desktop (the active logind session on `seat0`; neither
`SUDO_USER` nor an ssh session nor root is a candidate) and renaming the legacy directory to
`.config.migrated-<timestamp>`. The `gnosisvpn` user and group are removed once the migration reports success. When
nobody is logged in at the desktop (headless installs, `ssh` upgrades), the migration is skipped with a warning, the
service starts and the legacy identity stays intact; run `sudo gnosis_vpn-migrate identity --user <name> --replace` by
hand later (`--replace` because a connection made in the meantime may already have created a per-user identity).

If the migration fails, the package install still succeeds, but the service is disabled and **not** started, so neither
the install nor the next boot can create a fresh identity that shadows the legacy one. The output ends with three ways
forward, then the start command:

```bash
sudo gnosis_vpn-migrate identity --user <name>      # retry after fixing the cause
sudo gnosis_vpn-migrate upload-log                  # send /var/log/gnosisvpn/migrate.log to support
sudo gnosis_vpn-migrate start-clean --user <name>   # give up on the legacy identity, start fresh
sudo systemctl enable --now gnosisvpn
```

When the failure is a conflict (the user already has an identity for that network, exit code 75), the block offers
`identity --user <name> --replace` (keep the legacy identity) and a bare `start-clean` (keep the current one) instead.

The migrate log is `/var/log/gnosisvpn/migrate.log`. `gnosis_vpn-migrate identity` is idempotent: a re-run after a
successful migration reports `AlreadyMigrated`.

### Moving off a replaced network

When `config.toml` points at a network this package replaced (`NETWORK_SUCCESSORS` in `config/channels.sh`, e.g.
`jura-staging` → `piz-palu-staging`), the postinstall re-points it at the replacement instead of the channel default,
migrates a legacy identity onto the old network, then runs `gnosis_vpn-migrate switch-network --from <old> --to <new>`
for every user: `hopr.id`/`hopr.pass` are copied (same EOA), the old safe is kept as
`networks/<old>/hopr.safe.<old>.bak` and the client sets up a new one. Old network dirs stay; their conffiles go once
the package no longer ships them. A failed step leaves the service disabled, prints the retry and is resumed by the next
install. A later replacement is one more `old:new` entry; keep the earlier ones.

### .deb Installation Environment Variables

Direct `.deb` installs have no flags — these environment variables configure the package scripts instead (set them with
`sudo env`, see above). They are also honored by the installer script.

- `GNOSISVPN_NETWORK=<name>` — network configuration to use; determines which configuration file is symlinked to
  `/etc/gnosisvpn/config.toml` during installation. Only the networks the package actually ships are accepted — they are
  listed in `/usr/share/gnosisvpn/networks` (first entry is the default): `piz-palu-prod piz-palu-staging piz-palu-dev`
  (the last v4 package, 0.97.1, shipped `jura-prod jura-staging jura-dev`). Passing another network fails the install
  with the supported list, and if `config.toml` points at a network this package does not ship, the postinstall
  re-points it at the default and moves the Blokli endpoint with it (unless a custom `GNOSISVPN_HOPR_BLOKLI_URL` is
  set).

  ```bash
  sudo env GNOSISVPN_NETWORK=piz-palu-dev apt install ./gnosisvpn_*.deb
  ```

- `GNOSISVPN_HOPR_BLOKLI_URL=<url>` — URL of the HOPR Blokli service. The effective URL is written to
  `/etc/gnosisvpn/gnosisvpn-dynamic.env` (which overrides the packaged `/etc/gnosisvpn/gnosisvpn.env` conffile, kept
  empty so upgrades stay prompt-free).

  ```bash
  sudo env GNOSISVPN_HOPR_BLOKLI_URL=https://blokli.example.com apt install ./gnosisvpn_*.deb
  ```

- `GNOSISVPN_RESET_IDENTITY=true` — move the **legacy** single-user identity directory (`/var/lib/gnosisvpn/.config/`,
  holding the HOPR identity, safe, and node database) aside to `.config.<timestamp>.bak` before the service starts. It
  does nothing to migrated, per-user identities; to reset one of those, stop the client and move
  `~/.local/share/gnosisvpn/networks/<network>/` aside as that user. The network selection and Blokli endpoint
  (`/etc/gnosisvpn/gnosisvpn-dynamic.env`) are kept (default: `false`).

  ```bash
  sudo env GNOSISVPN_RESET_IDENTITY=true apt install ./gnosisvpn_*.deb
  ```

### Network Tuning: TCP BBR

The package installs `/etc/sysctl.d/99-gnosisvpn-bbr.conf`, which selects the BBR congestion control algorithm and the
`fq` queueing discipline system-wide:

```
net.core.default_qdisc = fq
net.ipv4.tcp_congestion_control = bbr
```

They improve throughput and latency of traffic sent through the tunnel. The postinstall runs `sysctl --system`, so no
reboot is needed. `default_qdisc` only applies to interfaces created after it is set; one already up keeps its queueing
discipline. If another sysctl file or `/etc/sysctl.conf` already pins these keys, that file still wins - the postinstall
prints the resulting values.

To disable it (removing the file alone does not reset the running values):

```bash
sudo rm /etc/sysctl.d/99-gnosisvpn-bbr.conf
sudo sysctl -w net.ipv4.tcp_congestion_control=cubic
sudo sysctl -w net.core.default_qdisc=fq_codel
```

`cubic` and `fq_codel` are the kernel defaults. The file is a dpkg conffile: once removed, upgrades do not bring it
back, and `sudo apt purge gnosisvpn` removes it too.

## Reporting Issues

To help us manage feedback and improve the project, we use a discussion-first process for all bug reports and feature
requests.

### How to report an issue

1. Search existing [Discussions](../../discussions) and [Issues](../../issues) to check if your topic is already
   covered.
1. If not, start a new Discussion in the [Issues & Bug Reports](../../discussions/new?category=issues-bug-reports)
   category.
1. Provide as much detail as possible using the provided template.

The team will review all discussions and promote confirmed bugs or planned features to actionable issues.

## Building

### Requirements

- [Nix](https://nixos.org) (recommended) - Provides all build dependencies
- Apple Silicon Mac on the `macos` version in `config/min-os.json` or later, for mac packages
- Xcode Command Line Tools installed: `$ xcode-select --install` for mac packages

### Quick Start

**Debian (x86_64)**

```bash
just download deb x86_64-linux
just geoip # only for a client at or above 0.100.0, see GeoIP database below
just curvy-zk # same condition as just geoip
just changelog
just manual
just package deb x86_64-linux true
# Or execute all commands together with
just all deb x86_64-linux true
```

**Debian (ARM64)**

```bash
just download deb aarch64-linux
just geoip # only for a client at or above 0.100.0, see GeoIP database below
just curvy-zk # same condition as just geoip
just changelog
just manual
just package deb aarch64-linux true
# Or execute all commands together with
just all deb aarch64-linux true
```

**Fedora (x86_64 / ARM64)**

Same steps with `rpm`. The app payload is taken from the app `.deb`, so any app version works:

```bash
just all rpm x86_64-linux
```

**Mac**

```bash
just download dmg aarch64-darwin
just geoip # only for a client at or above 0.100.0, see GeoIP database below
just curvy-zk # same condition as just geoip
just package dmg aarch64-darwin true
# Or execute all commands together with
just all dmg aarch64-darwin true
```

### Fedora rpm without Nix

The `just` recipes only need the tools the Nix shell provides, so they run on a plain Fedora host. Install them once:

```bash
sudo dnf install -y just jq gnupg2 binutils help2man gzip cpio rpm gh golang perl-Digest-SHA
go install github.com/goreleaser/nfpm/v2/cmd/nfpm@latest # installs to ~/go/bin
curl -fsSL https://deno.land/install.sh | sh             # installs to ~/.deno/bin
export PATH="$HOME/go/bin:$HOME/.deno/bin:$PATH"
```

Install `google-cloud-cli` from Google's RPM repository ([instructions](https://cloud.google.com/sdk/docs/install#rpm)),
then log in. The account needs read access to the `gnosisvpn-production` Artifact Registry:

```bash
gh auth login
gcloud auth login
export GH_TOKEN="$(gh auth token)" # just changelog reads the GitHub API with it
```

Build and install an unsigned package (`build/packages/gnosisvpn-<version>-1.<arch>.rpm`):

```bash
just all rpm x86_64-linux # client, app and toolkit default to their latest releases
sudo dnf install ./build/packages/gnosisvpn-*.rpm
```

To package an app you built yourself (`deno task tauri build --bundles deb` in `gnosis_vpn-app`), drop its `.deb` in
place of the downloaded app package:

```bash
just download rpm x86_64-linux
cp ../gnosis_vpn-app/src-tauri/target/release/bundle/deb/*.deb build/download/gnosis_vpn-app.deb
just changelog
just manual
just package rpm x86_64-linux
```

For a v5 client (`0.100.0` and up) also run `just geoip` and `just curvy-zk` before `just package` (`just all` does it
for you). Pass `true` as the last argument of `just all` or `just package` to sign, with
`GNOSISVPN_GPG_PRIVATE_KEY_PATH` and `GNOSISVPN_GPG_PRIVATE_KEY_PASSWORD` set.

### GeoIP database

Packages ship a country-only, IPv4-only extract of the free [IPinfo Lite](https://ipinfo.io/lite) database (CC BY-SA
4.0, about 6 MB) at `/usr/share/gnosisvpn/geoip.mmdb` (Linux) or `/usr/local/share/gnosisvpn/geoip.mmdb` (macOS). Those
are the client's built-in `geoip_db` defaults, so the shipped configs do not name the file; the client reads it to show
each exit's country from its announced address. A package built against a v4 client (below `0.100.0`) leaves the file,
its notice and its copyright stanza out, since that client has no GeoIP lookup.

Whether a build ships the file follows the packaged client, not the publishing channel: `GNOSISVPN_CLIENT_VERSION` at or
above `COMPONENT_VERSION_BOUNDARY` in `config/channels.sh` ships it, and a build without a numeric client version ships
it too. A client from the boundary on refuses to start without the file, so a local build should export the client
version it packages. `just geoip` stages the file at `build/geoip/geoip.mmdb`; `just all` runs it only when the build
ships it, and the package scripts fail the build when the finished package's contents disagree with that decision.

1. `GNOSISVPN_GEOIP_DB=<path>` copies a prebuilt file (local or offline builds).
1. Otherwise it downloads `https://download.gnosisvpn.io/geoip/latest.mmdb`, the bucket's daily trim. This is what the
   CI builds do; a package build never talks to IPinfo.
1. With `IPINFO_TOKEN` set (free IPinfo account) it instead downloads today's IPinfo Lite, verifies the SHA-256 against
   IPinfo's checksum endpoint and trims it with `scripts/geoip` (Go, in the dev shell), checking the jura-prod exits
   resolve like the full file. When any of that fails it warns and takes the bucket copy.

The `Update GeoIP` workflow (`.github/workflows/update-geoip.yaml`) runs the token path daily at 21:00 UTC, and on
manual dispatch, with the `IPINFO_TOKEN` repository secret. It publishes the fresh trim as
`gs://download.gnosisvpn.io/geoip/geoip-country-<YYYYMMDD>.mmdb`, overwrites `latest.mmdb` and keeps the newest 30 dated
copies. The run fails rather than republishing the bucket's own copy. When builds that ship the database fail with
`No GeoIP database available`, check that `latest.mmdb` exists in the bucket and dispatch `Update GeoIP` if not; build
jobs have no `IPINFO_TOKEN` to fall back on. The attribution notice ships beside the file as `geoip.NOTICE` and in the
Debian copyright file.

### Curvy proving files

Packages that ship the GeoIP database also ship the Curvy pix-aggregation witness graph and proving key (MIT, about 40
MB) in `/usr/share/gnosisvpn/curvy-zk/` (Linux) or `/usr/local/share/gnosisvpn/curvy-zk/` (macOS), the client's default
directory for PIX deposit proofs. `just curvy-zk` downloads them from the [rs-sdk](https://github.com/0xCurvy/rs-sdk)
release pinned in `scripts/fetch-curvy-zk.sh` into `build/curvy-zk/` and checks each SHA-256. The pin must match the
curvy-witnesscalc version the packaged client builds against, which rejects files with other digests.

### APT repository

The **stable** APT repo is served over IPFS via the ENS gateway at `https://download.vpn.gnosis.eth.limo/linux/apt` (see
[IPFS deployment layout](#ipfs-deployment-layout)).

The full repository — stable plus the nightly `snapshot` suite and the retired `experimental` alias — is served from
`https://download.gnosisvpn.io/linux/apt`, built and signed by [`scripts/publish-apt.sh`](scripts/publish-apt.sh), which
uses [`reprepro`](https://salsa.debian.org/brlink/reprepro) configured by
[`linux/apt/conf/distributions`](linux/apt/conf/distributions) to assemble `Packages` indexes and sign
`InRelease`/`Release.gpg` with the GnosisVPN GPG key. The new `InRelease` is uploaded last so the swap is atomic and apt
clients never see a half-updated repo. Stable publishing is gated on the GitHub release job in `release.yaml`, so apt
clients can never see a stable version that lacks a matching GitHub release. The nightly build publishes to the
`snapshot` suite from `build-binary.yaml` right after the Linux build completes, then the same `.deb`s to the
`experimental` suite so hosts still subscribed to it upgrade onto snapshot (whose postinstall re-points their APT
source). Each suite has its own component and pool (`main`/`pool/main`, `snapshot`/`pool/snapshot`,
`experimental`/`pool/experimental`), declared in `linux/apt/conf/distributions`.

### IPFS deployment layout

```
<CID>/
├── index.html …                                       # website 'downloads' app (static export, at root)
├── keys/
│   └── gnosisvpn-public-key.asc                        # GnosisVPN GPG public key
├── linux/
│   └── apt/
│       ├── gnosisvpn-archive-keyring.gpg               # binary keyring (Signed-By:)
│       ├── dists/stable/                               # stable suite only (no snapshot on IPFS)
│       │   ├── InRelease
│       │   ├── Release
│       │   ├── Release.gpg
│       │   └── main/binary-{amd64,arm64}/Packages(+.gz)
│       └── pool/main/g/gnosisvpn/  gnosisvpn_<version>_{amd64,arm64}.deb(+.asc, +.sha256)
├── macos/
│   └── stable/   gnosisvpn_<version>_arm64.pkg(+.sha256)
└── manifests/                                              # consumed by the client app for auto-update
    ├── {linux-amd64,linux-arm64,macos-arm64}.json(+.asc, +.sha256)
    └── {linux-amd64,linux-arm64,macos-arm64}.ipfs.json(+.asc, +.sha256)   # client uses these over IPFS
```

### GCS bucket layout

Everything end users see is served from `gs://download.gnosisvpn.io` (CDN: `https://download.gnosisvpn.io`):

```
download.gnosisvpn.io/
├── linux/
│   ├── install.sh                                      # end-user APT installer
│   └── apt/
│       ├── gnosisvpn-archive-keyring.gpg               # binary keyring (Signed-By:)
│       ├── dists/
│       │   ├── stable/
│       │   │   ├── InRelease                           # clearsigned, atomic pointer
│       │   │   ├── Release
│       │   │   ├── Release.gpg
│       │   │   └── main/binary-{amd64,arm64}/Packages(+.gz)
│       │   ├── snapshot/                               # same shape, component is `snapshot/` (not `main/`)
│       │   └── experimental/                           # same shape, component is `experimental/` (snapshot alias)
│       └── pool/
│           ├── main/g/gnosisvpn/          gnosisvpn_<version>_{amd64,arm64}.deb(+.asc, +.sha256)   # stable, every release
│           ├── snapshot/g/gnosisvpn/      gnosisvpn_<version>_{amd64,arm64}.deb(+.asc, +.sha256)   # nightly, append-only
│           └── experimental/g/gnosisvpn/  gnosisvpn_<version>_{amd64,arm64}.deb(+.asc, +.sha256)   # snapshot copies
├── macos/                                                  # <version> uses '-' in place of '+' (Artifact Registry compat)
│   ├── stable/         gnosisvpn_<version>_arm64.pkg(+.sha256)
│   ├── latest/         gnosisvpn_<version>_arm64.pkg(+.sha256)   # snapshot
│   └── experimental/   gnosisvpn_<version>_arm64.pkg(+.sha256)   # retired, no new uploads
└── manifests/                                              # consumed by the client app for auto-update
    ├── {linux-amd64,linux-arm64,macos-arm64}.json(+.asc, +.sha256)        # channels: stable, snapshot, experimental
    └── {linux-amd64,linux-arm64,macos-arm64}.ipfs.json(+.asc, +.sha256)   # IPFS stable-only variant
```

The `experimental` key repeats the snapshot entry (with experimental's own `min_app_version` and `end_of_life`), so
hosts that infer the retired channel from their version update onto snapshot; it is never added to the `.ipfs.json`
variants.

The manifests are `schema_version` 2. Each channel entry carries `end_of_life`, a list (`[]` when nothing is announced).
Each item says that installs of that channel with a package version `<= version` stop working at `ends_at` (RFC 3339
UTC); with several matching items the earliest `ends_at` applies. `reason` explains why, without a call to action, which
the app supplies:

```json
"end_of_life": [
  {
    "version": "0.92.0",
    "ends_at": "2026-10-15T00:00:00Z",
    "reason": "GnosisVPN versions up to 0.92.0 rely on legacy HOPR endpoints that are being shut down."
  }
]
```

### Config

Pinned inputs in `config/`. The JSON files are read with `jq`; `channels.sh` is sourced by the scripts:

- `channels.sh` — the per-channel retention counts, `COMPONENT_VERSION_BOUNDARY` (the lowest client/app version any
  build packages, keeping the frozen v4 line out) and `NETWORKS` (the networks every build ships)
- `min-app-version.json` — `min_app_version` per channel, required for `stable`, `snapshot` and `experimental`; a plain
  `x.y.z` gates the snapshot channels by SemVer precedence too (`1.0.0` < `1.0.1-0.<timestamp>`)
- `end-of-life.json` — `end_of_life` list per channel; an absent channel has none
- `min-os.json` — minimum OS versions (`macos`, `linux_ubuntu`), written as `min_os_version` in the manifests and into
  the macOS `Distribution.xml`, `welcome.html` and `readme.html`

### Scripts

- `common.sh` — shared utility functions (logging, version checks)
- `download-binaries.sh` — downloads pre-built upstream binaries (`gnosis_vpn-client`, `gnosis_vpn-app`) from GCP
  Artifact Registry
- `generate-changelog.ts` — aggregates merged PRs across the three repos; emits zulip/github/debian/json/rpm formats
  (requires Deno). Client and app PRs come from `main`. Backport PRs are credited with their source PR's title, type and
  author
- `generate-manual.sh` — creates man pages (Linux only)
- `generate-package.sh` — dispatcher that invokes the Linux or macOS packaging script
- `generate-package-linux.sh` — builds the `.deb` via nfpm, GPG-signs it, writes `.asc` and `.sha256` sidecars
- `generate-package-mac.sh` — builds the macOS `.pkg` via `productbuild` and notarizes with Apple
- `generate-update-manifest.sh` — builds per-platform JSON manifests (`linux-amd64.json`, etc.) consumed by the client
  app for auto-update, taking `min_app_version`, `end_of_life` and the OS floors from `config/`
- `publish-apt.sh` — builds and signs the APT repo (`Packages`, `InRelease`, `Release.gpg`) and publishes it to GCS
- `package-from-ci-run.sh <run-id> <deb|rpm>`: builds a package locally from the component versions a PR's CI run
  resolved
- `changelog-dry-run.sh <snapshot|release>`: runs `generate-changelog.ts` against live GitHub with the version shapes of
  a snapshot or release build and lists the PRs it selects

## Dependency Updates

Renovate runs on Renovate's `schedule:earlyMondays` preset with a 14-day minimum release age, so most PRs appear early
Monday morning and only for packages that have been released for at least two weeks.

Updates are grouped by ecosystem:

| Group               | What it covers                                        | Notes                                                                                                 |
| ------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `nix flake updates` | `flake.lock` inputs (nixpkgs, crane, rust-overlay, …) | digest/pinDigest updates; `pinDigests` disabled for the `nix` manager since nix pins via `flake.lock` |
| `github-actions`    | `.github/workflows` action refs                       | digest-pinned                                                                                         |
| _(individual PRs)_  | Cargo crates                                          | one PR per crate                                                                                      |

`prCreation: immediate` is intentional — CI only triggers on pull request events, so waiting for branch checks would
deadlock.

## CI/CD workflows

The diagram below shows every GitHub Actions workflow, what triggers each one (automatic vs. manual), and how they chain
together across the **stable** and **snapshot** channels. `Build`, `Publish APT`, and `Prune Bucket` are reusable
workflows (`workflow_call`) invoked as ordered steps by the channel pipelines; `Prune Bucket` can also be run manually.
On the stable channel the version bump (`package.json` + release version variables) is deferred until `Publish APT`
succeeds — until then nothing permanent touches the branch, so a failed release rolls back by just deleting the GitHub
release and tag.

`Snapshot Build` is the nightly pipeline (01:00 UTC). It tracks the `GNOSISVPN_*_PR_VERSION` repository variables for
the "nothing changed, skip the build" check, and writes the version and date that `Update Manifests` reads for the
snapshot channel and its `experimental` alias. A snapshot is versioned `<P>-0.<T>`, or `<P>.<T>` when P is a prerelease,
with P the `package.json` version and T the UTC build time `YYYYMMDDHHMMSS` (`scripts/snapshot-version.sh`), so it sorts
below P and above earlier snapshots. Stable releases take plain `X.Y.Z` only.

The .deb and .rpm versions follow each format's own convention (`linux_package_version` in `scripts/common.sh`). P is
not released yet, so a plain snapshot rides on B, the latest stable GitHub release, resolved once per build:

| SemVer           | deb              | rpm              |
| ---------------- | ---------------- | ---------------- |
| `1.0.1`          | `1.0.1`          | `1.0.1`          |
| `1.0.1-0.<T>`    | `1.0.0+<T>`      | `1.0.0^<T>`      |
| `1.1.0-rc.1`     | `1.1.0~rc.1`     | `1.1.0~rc.1`     |
| `1.1.0-rc.1.<T>` | `1.1.0~rc.1+<T>` | `1.1.0~rc.1^<T>` |

The snapshot's deb version is stored in `GNOSISVPN_SNAPSHOT_DEB_VERSION` next to `GNOSISVPN_SNAPSHOT_VERSION`, because
`Update Manifests` cannot derive B for the .deb URLs.

```mermaid
flowchart TD
    %% ---------------- Layout only: keep the three entry triggers on one row at the top ----------------
    %% A transparent subgraph laid out left-to-right pins its members to a single rank,
    %% regardless of how deep each trigger's downstream chain runs.
    subgraph TRIG[" "]
      direction LR
      trRel([Close release · manual])
      trMerge([PR merged to main · automatic])
      trSnap([daily cron · labeled-merge dispatch · manual])
    end
    style TRIG fill:transparent,stroke:transparent

    %% ---------------- Dev builds (no publish) ----------------
    trMerge --> MERGE["<b>Merge PR</b><br/>Build (pr) — build only, no publish"]
    MERGE -. "if 'snapshot-build' label · repository_dispatch" .-> NBUILD

    %% ---------------- Stable channel ----------------
    trRel --> SBUILD
    subgraph S["Close release · channel: stable"]
      direction TB
      SBUILD["<b>Build</b> (release)<br/>build .deb + .rpm + macOS .pkg<br/>macOS .pkg → bucket"] --> SGH["GitHub release<br/>(gates stable APT)"]
      SGH --> SAPT["<b>Publish APT</b> (stable)"]
      SAPT --> SBUMP["<b>Bump version</b><br/>package.json + release version vars<br/>(only after APT succeeds)"]
      SAPT --> SPRUNE["<b>Prune Bucket</b> (stable)<br/>purge old APT + macOS versions"]
    end

    %% ---------------- Snapshot channel ----------------
    trSnap --> NBUILD
    subgraph N["Snapshot Build · channel: snapshot"]
      direction TB
      NBUILD["<b>Build</b> (snapshot)<br/>build .deb + .rpm + macOS .pkg<br/>macOS .pkg → bucket"] --> NAPT["<b>Publish APT</b> (snapshot, then experimental alias)"]
      NAPT --> NPRUNE["<b>Prune Bucket</b> (snapshot, experimental)<br/>purge old APT + macOS versions"]
    end

    %% ---------------- Manifests → IPFS → ENS ----------------
    SPRUNE -. "on Close release completion" .-> MAN
    NPRUNE -. "on Snapshot Build completion" .-> MAN
    trMan([manual dispatch]) --> MAN["<b>Update Manifests</b><br/>manifest upload"]
    MAN -. "stable release only" .-> IPFS["<b>Publish to IPFS</b><br/>publish to IPFS (Pinata)"]
    trIpfs([manual · repository_dispatch]) --> IPFS
    IPFS -->|if toggled| ENS["<b>Propose ENS change</b>"]

    %% ---------------- Far-right column: PR build + standalone publishers ----------------
    trPR([PR opened / updated · automatic]) --> PR["<b>PR</b><br/>Build (commit) — build only, no publish"]
    trPush([push install/linux.sh · automatic + manual]) --> INSTALL["<b>Publish install.sh</b>"]
    trPruneM([manual dispatch]) --> PRUNEM["<b>Prune Bucket</b> (manual run)"]

    %% ---------------- Layout only: invisible links (~~~), no semantic meaning ----------------
    %% manifests group sits below the nightly groups
    XPRUNE ~~~ trMan
    %% attach the standalone column to the snapshot group's right so it packs far right,
    %% declared after trMan so it biases to the right of the manifests column
    NPRUNE ~~~ trPR
    %% stack the far-right column (PR build → install.sh → manual prune) top-to-bottom
    PR ~~~ trPush
    INSTALL ~~~ trPruneM
```

### Troubleshooting

- **Setup fails with "client X speaks protocol N, app Y speaks M"**: `scripts/check-ipc-compat.sh` blocks snapshot and
  release builds whose client and app disagree on the IPC protocol. The fix is an app release that bumps its
  `gnosis_vpn-client` ref, not the check. It misses an app `+pr.N` built from a commit after its merge, and a client tag
  whose built commit differs from the tagged one.
- **A PR build keeps the old toolkit, client or app**: Setup takes the newest uploaded `+pr.N` from the registry. The
  sibling repo uploads it from its `Merge PR` run, not from the push to main. Wait for that run, then rerun the whole
  workflow: `gh run rerun --failed` reuses the old Setup outputs.
