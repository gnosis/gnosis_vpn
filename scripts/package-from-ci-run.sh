#!/usr/bin/env bash
#
# Usage: package-from-ci-run.sh <run-id> <deb|rpm> [arch]
# Builds an unsigned package locally with the component versions a CI run's Setup job resolved (arch: x86_64-linux).
#

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/common.sh"

REPO="gnosis/gnosis_vpn"

if [[ $# -lt 2 ]]; then
    echo "Usage: $0 <run-id> <deb|rpm> [arch]" >&2
    exit 1
fi
run_id="$1"
distribution="$2"
arch="${3:-x86_64-linux}"

# Log lines read "Build / Setup<TAB>step<TAB><timestamp> NAME=value"; values may hold spaces (GNOSISVPN_NETWORKS).
setup_lines="$(gh run view "${run_id}" --repo "${REPO}" --log | sed -nE 's/^Build \/ Setup\t[^\t]*\t[^ ]+ (GNOSISVPN_[A-Z_]+=.*)$/\1/p' | tr -d '\r' | sort -u)"
if [[ -z ${setup_lines} ]]; then
    log_error "Run ${run_id} has no Build / Setup versions; pick a run that built packages"
    exit 1
fi

while IFS='=' read -r name value; do
    # Setup names previous versions GNOSISVPN_<X>_PREVIOUS_VERSION; the changelog reads GNOSISVPN_PREVIOUS_<X>_VERSION.
    if [[ ${name} =~ ^GNOSISVPN_([A-Z]+)_PREVIOUS_VERSION$ ]]; then
        name="GNOSISVPN_PREVIOUS_${BASH_REMATCH[1]}_VERSION"
    fi
    export "${name}=${value}"
    log_info "${name}=${value}"
done <<<"${setup_lines}"

export GH_TOKEN="${GH_TOKEN:-$(gh auth token)}"
export GNOSISVPN_CHANGELOG_FORMAT="${distribution/deb/debian}"

cd "${SCRIPT_DIR}/.."
just all "${distribution}" "${arch}"
