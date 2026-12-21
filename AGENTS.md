# gnosis_vpn (installer)

Packages the client, app and toolkit into the Linux `.deb`/`.rpm` and the macOS `.pkg`, and publishes them (APT, GCS
bucket, GitHub releases, IPFS). Settled trade-offs and their evidence live in
[`docs/design-decisions.md`](docs/design-decisions.md).

## Invariants

- Maintainer scripts carry no legacy knowledge. Every relocation is a `gnosis_vpn-migrate` subcommand (toolkit repo);
  postinstall only runs it.
- The installing user on Linux is seat0's active `user*` session, like the macOS console user. Never `SUDO_USER` or
  `USER`.
- Root never writes into a user's home.
- Purge never deletes key material: `.config*` moves to `/var/backups/gnosisvpn/<ts>/`, the state dir is `rmdir`ed only
  when empty.
- The Linux unit stays `ProtectSystem=strict` with an explicit `ReadWritePaths` list. Other home roots get a
  `systemctl edit` drop-in, documented in the README.
- macOS stops the service before migrating.
- Client and installer ship together: no minimum client version guard.
- No sudoers files or permission groups. Uninstall follows platform convention: default keeps data, purge removes more,
  identities are never deleted.
- Network policy that differs from the client's upstream preset goes in the per-network configs.
  `linux/resources/config-<network>.toml` and `mac/resources/config/templates/<network>.toml.template` stay
  byte-identical.

## Packaging

- Values the installer decides at install time are `__TOKEN__` placeholders in the template, never a real-looking value
  a script overwrites. Don't write the token in a template comment: the global sed rewrites it.
- Files written onto an existing target use `install -o -g -m`, never `cp` (which keeps the old owner).
- Every command a maintainer script calls is a declared dependency. Minimal hosts (e.g. DAppNode) lack packages Debian
  marks "Essential".
- Never pull a resolver manager in as a dependency (see `linux/README.md`, DNS).
- Content that depends on the channel or line is asserted on the built package in both directions, like
  `assert_geoip_shipped` in `scripts/common.sh`.
- A fixed cross-repo contract (e.g. `COMPONENT_VERSION_BOUNDARY` in `config/channels.sh`) is a hardcoded constant
  scripts source, never threaded through workflow outputs or `env:` blocks.
- `--reset-identity` stays in `--help` and the README; post-install output does not suggest it.

## Workflow

- Run `nix fmt` before every commit: treefmt formats Markdown too, and `nix flake check` in CI fails on drift.
- Docs use periods, commas or colons, not em dashes.
- Justfile recipes stay thin and call `scripts/<name>.sh`.
- Retire a version by deleting its release assets (`gh release delete-asset`); keep the release, notes and tag.
- Before reviewing or fixing a PR, read its GNO issue and the parent's latest status comment: a fix against a recorded
  decision is a regression.
- CI troubleshooting (IPC gate, picking up a just-merged component, GeoIP bucket) is in the README's CI/CD section.
- Build a package locally from a PR run's versions with `scripts/package-from-ci-run.sh`. Check changelog selection with
  `scripts/changelog-dry-run.sh`.
