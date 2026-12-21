#!/usr/bin/env bash
#
# Usage: changelog-dry-run.sh <snapshot|release>
# Runs generate-changelog.ts against live GitHub with the version shapes the next snapshot or release build would pass.
#

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/common.sh"

REPO="gnosis/gnosis_vpn"

usage() {
    echo "Usage: $0 <snapshot|release>" >&2
    exit 1
}

repo_variable() {
    gh variable get "$1" --repo "${REPO}"
}

# The snapshot picks the newest uploaded +pr.N; the newest merged PR on main stands in for it.
newest_merged_pr_version() {
    local repo="$1" previous="$2" number
    number="$(gh pr list --repo "gnosis/${repo}" --base main --state merged --limit 1 --json number --jq '.[0].number')"
    echo "${previous%%+*}+pr.${number}"
}

[[ $# -eq 1 ]] || usage
shape="$1"

case "${shape}" in
snapshot)
    GNOSISVPN_CHANNEL=snapshot
    GNOSISVPN_PREVIOUS_PACKAGE_VERSION="$(repo_variable GNOSISVPN_PACKAGE_PR_VERSION)"
    GNOSISVPN_PREVIOUS_CLIENT_VERSION="$(repo_variable GNOSISVPN_CLIENT_PR_VERSION)"
    GNOSISVPN_PREVIOUS_APP_VERSION="$(repo_variable GNOSISVPN_APP_PR_VERSION)"
    GNOSISVPN_PREVIOUS_TOOLKIT_VERSION="$(repo_variable GNOSISVPN_TOOLKIT_PR_VERSION)"
    GNOSISVPN_PACKAGE_VERSION="$("${SCRIPT_DIR}/snapshot-version.sh")"
    GNOSISVPN_CLIENT_VERSION="$(newest_merged_pr_version gnosis_vpn-client "${GNOSISVPN_PREVIOUS_CLIENT_VERSION}")"
    GNOSISVPN_APP_VERSION="$(newest_merged_pr_version gnosis_vpn-app "${GNOSISVPN_PREVIOUS_APP_VERSION}")"
    GNOSISVPN_TOOLKIT_VERSION="$(newest_merged_pr_version gnosis_vpn-toolkit "${GNOSISVPN_PREVIOUS_TOOLKIT_VERSION}")"
    ;;
release)
    GNOSISVPN_CHANNEL=stable
    GNOSISVPN_PREVIOUS_PACKAGE_VERSION="$(repo_variable GNOSISVPN_PACKAGE_RELEASE_VERSION)"
    GNOSISVPN_PREVIOUS_CLIENT_VERSION="$(repo_variable GNOSISVPN_CLIENT_RELEASE_VERSION)"
    GNOSISVPN_PREVIOUS_APP_VERSION="$(repo_variable GNOSISVPN_APP_RELEASE_VERSION)"
    GNOSISVPN_PREVIOUS_TOOLKIT_VERSION="$(repo_variable GNOSISVPN_TOOLKIT_RELEASE_VERSION)"
    GNOSISVPN_PACKAGE_VERSION="$(jq -r .version "${SCRIPT_DIR}/../package.json")"
    GNOSISVPN_CLIENT_VERSION="$(get_latest_release gnosis/gnosis_vpn-client)"
    GNOSISVPN_APP_VERSION="$(get_latest_release gnosis/gnosis_vpn-app)"
    GNOSISVPN_TOOLKIT_VERSION="$(get_latest_release gnosis/gnosis_vpn-toolkit)"
    ;;
*)
    usage
    ;;
esac

stable_version="$(latest_stable_version)"
GNOSISVPN_DEB_VERSION="$(linux_package_version deb "${GNOSISVPN_PACKAGE_VERSION}" "${stable_version}")"
GNOSISVPN_RPM_VERSION="$(linux_package_version rpm "${GNOSISVPN_PACKAGE_VERSION}" "${stable_version}")"
GH_TOKEN="${GH_TOKEN:-$(gh auth token)}"
export GNOSISVPN_CHANNEL GH_TOKEN GNOSISVPN_DEB_VERSION GNOSISVPN_RPM_VERSION
export GNOSISVPN_PREVIOUS_PACKAGE_VERSION GNOSISVPN_PREVIOUS_CLIENT_VERSION GNOSISVPN_PREVIOUS_APP_VERSION GNOSISVPN_PREVIOUS_TOOLKIT_VERSION
export GNOSISVPN_PACKAGE_VERSION GNOSISVPN_CLIENT_VERSION GNOSISVPN_APP_VERSION GNOSISVPN_TOOLKIT_VERSION
export GNOSISVPN_CHANGELOG_FORMAT=github

log_info "Dry run (${shape}): the selected PRs are the 'Processing PR' lines"
"${SCRIPT_DIR}/generate-changelog.ts"
