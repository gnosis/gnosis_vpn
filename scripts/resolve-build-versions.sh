#!/usr/bin/env bash
#
# Resolve the package / client / app / toolkit versions for a build and write
# them as GitHub Actions step outputs.
#
# Used by the setup job of .github/workflows/build-binary.yaml. Behaviour
# depends on VERSION_TYPE:
#   snapshot     - package.json version on GITHUB_SHA plus a UTC timestamp (snapshot-version.sh), newest registry
#                  versions, skips when nothing changed
#   commit       - latest merged-PR version pinned to the PR head commit
#   pr           - version of the latest merged gnosis_vpn PR
#   release      - version from package.json on GITHUB_SHA, latest eligible releases
#
# Client/app versions below COMPONENT_VERSION_BOUNDARY (the frozen v4 line) are never picked.
# Snapshot and release builds fail when the resolved client and app speak different IPC protocols (check-ipc-compat.sh).
#
# Environment:
#   VERSION_TYPE                       (required) snapshot | commit | pr | release
#   GH_TOKEN                           (required) token for gh api calls
#   GITHUB_OUTPUT                      step output file; defaults to /dev/null
#                                      so the script can be run locally
#   INPUT_CLIENT_VERSION               explicit client version override ("latest" means the same as unset)
#   INPUT_APP_VERSION                  explicit app version override ("latest" means the same as unset)
#   INPUT_TOOLKIT_VERSION              explicit toolkit version override ("latest" means the same as unset)
#   GNOSISVPN_<C>_PREVIOUS_VERSION     previously built version, for the skip check and changelog range
#   GNOSISVPN_<C>_PREVIOUS_VERSION_{PR,RELEASE} per-type candidates; the one matching VERSION_TYPE wins when set
#   PR_HEAD_SHA                        PR head commit sha (VERSION_TYPE=commit)
#   GITHUB_REPOSITORY, GITHUB_SHA      set by GitHub Actions (VERSION_TYPE=snapshot|release)
#
# Outputs written to GITHUB_OUTPUT:
#   the resolved package/client/app/toolkit versions, the package's GNOSISVPN_{DEB,RPM}_VERSION, plus GNOSISVPN_NETWORKS, GNOSISVPN_CHANNEL and SKIP_BUILDING
#

set -euo pipefail

# Source common functions (log_* helpers, version_core_* comparators)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=common.sh
source "${SCRIPT_DIR}/common.sh"
# shellcheck source=../config/channels.sh
source "${SCRIPT_DIR}/../config/channels.sh"

GITHUB_OUTPUT="${GITHUB_OUTPUT:-/dev/null}"

set_output() {
    echo "$1=$2" | tee -a "${GITHUB_OUTPUT}"
}

get_latest_pr_version() {
    local repo=$1
    local file_path=$2
    local pr_number merge_sha file_content version
    pr_number=$(gh api "repos/gnosis/${repo}/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=100" \
        --jq '[.[] | select(.merged_at != null)] | sort_by(.merged_at) | last | .number | tostring')
    merge_sha=$(gh api "repos/gnosis/${repo}/pulls/${pr_number}" --jq '.merge_commit_sha')
    file_content=$(gh api "repos/gnosis/${repo}/contents/${file_path}?ref=${merge_sha}" --jq '.content' | base64 --decode)
    if [[ ${file_path} == "package.json" ]]; then
        version=$(echo "${file_content}" | jq -r '.version')
    else
        version=$(echo "${file_content}" | grep '^version\s*=' | head -n 1 | cut -d '"' -f 2)
    fi
    echo "${version}+pr.${pr_number}"
}

# package.json at the workflow commit, as checked out; the post-release bump is a bot push, so the latest merged PR can lag it.
read_package_version() {
    gh api "repos/${GITHUB_REPOSITORY}/contents/package.json?ref=${GITHUB_SHA}" --jq '.content' |
        base64 --decode | jq -r '.version'
}

# Stable carries plain X.Y.Z only; every prerelease ships on snapshot.
require_plain_release() {
    local what="$1" version="$2"
    [[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] && return 0
    log_error "${what} ${version} is not a plain X.Y.Z release; prereleases ship on the snapshot channel only."
    exit 1
}

get_latest_release_version() {
    local repo=$1
    gh api "repos/gnosis/${repo}/releases/latest" --jq '.tag_name' | sed 's/^v//'
}

# Newest non-draft, non-prerelease release of gnosis/<repo> with a version core at or above <floor>.
get_latest_release_version_from() {
    local repo=$1 floor=$2 line tag
    while IFS= read -r line; do
        [[ -z $line ]] && continue
        tag="${line#* }"
        version_core_is_numeric "$tag" || continue
        if version_core_ge "$tag" "$floor"; then
            echo "${tag#v}"
            return 0
        fi
    done < <(gh api --paginate "repos/gnosis/${repo}/releases?per_page=100" \
        --jq '.[] | select(.draft == false and .prerelease == false) | "\(.created_at) \(.tag_name)"' | sort -r)
    log_error "No GitHub release of gnosis/${repo} has a version core at or above ${floor}."
    return 1
}

# Pick this type's "previously built" version; done here, not in the workflow, so SET-but-empty means "no previous build".
select_previous_version() {
    local component="$1" suffix specific plain
    case "${version_type}" in
    release) suffix="RELEASE" ;;
    *) suffix="PR" ;;
    esac
    specific="GNOSISVPN_${component}_PREVIOUS_VERSION_${suffix}"
    plain="GNOSISVPN_${component}_PREVIOUS_VERSION"
    if [[ -n ${!specific+set} ]]; then
        printf '%s\n' "${!specific}"
    else
        printf '%s\n' "${!plain:-}"
    fi
}

# "latest" adds nothing over unset (the resolvers already pick the newest) and has no version core for the floor check.
drop_latest_override() {
    local name="$1"
    if [[ ${!name:-} == "latest" ]]; then
        log_info "${name}=latest; resolving it as if no override were given."
        unset "${name}"
    fi
}

main() {
    local version_type="${VERSION_TYPE:-}"
    if [[ -z ${version_type} ]]; then
        log_error "VERSION_TYPE is not set. Expected snapshot, commit, pr, or release."
        exit 1
    fi

    drop_latest_override INPUT_CLIENT_VERSION
    drop_latest_override INPUT_APP_VERSION
    drop_latest_override INPUT_TOOLKIT_VERSION

    # Resolved before anything reads them, and published so the build jobs share one changelog range.
    GNOSISVPN_PACKAGE_PREVIOUS_VERSION="$(select_previous_version PACKAGE)"
    GNOSISVPN_CLIENT_PREVIOUS_VERSION="$(select_previous_version CLIENT)"
    GNOSISVPN_APP_PREVIOUS_VERSION="$(select_previous_version APP)"
    GNOSISVPN_TOOLKIT_PREVIOUS_VERSION="$(select_previous_version TOOLKIT)"
    set_output "GNOSISVPN_PACKAGE_PREVIOUS_VERSION" "${GNOSISVPN_PACKAGE_PREVIOUS_VERSION}"
    set_output "GNOSISVPN_CLIENT_PREVIOUS_VERSION" "${GNOSISVPN_CLIENT_PREVIOUS_VERSION}"
    set_output "GNOSISVPN_APP_PREVIOUS_VERSION" "${GNOSISVPN_APP_PREVIOUS_VERSION}"
    set_output "GNOSISVPN_TOOLKIT_PREVIOUS_VERSION" "${GNOSISVPN_TOOLKIT_PREVIOUS_VERSION}"

    local component_filter=(--min-version "${COMPONENT_VERSION_BOUNDARY}")

    # An explicit override always wins, but warn when it is a v4 build.
    warn_if_below_floor() {
        local package="$1" version="$2"
        version_core_is_numeric "$version" || return 0
        version_core_ge "$version" "${COMPONENT_VERSION_BOUNDARY}" ||
            log_warn "Explicit ${package} override ${version} is below ${COMPONENT_VERSION_BOUNDARY}, a v4 build; using it anyway."
    }

    # Every packaged architecture downloads its updater, migrator and telemetry forwarder, so a tag missing one fails the matrix.
    local toolkit_files=(
        gnosis_vpn-update-x86_64-linux gnosis_vpn-update-aarch64-linux gnosis_vpn-update-aarch64-darwin
        gnosis_vpn-migrate-x86_64-linux gnosis_vpn-migrate-aarch64-linux gnosis_vpn-migrate-aarch64-darwin
        gnosis_vpn-telemetry-x86_64-linux gnosis_vpn-telemetry-aarch64-linux gnosis_vpn-telemetry-aarch64-darwin
    )
    require_complete_toolkit() {
        local version="$1"
        "${SCRIPT_DIR}/resolve-registry-version.sh" --only-version "${version}" gnosis_vpn-toolkit "${toolkit_files[@]}" >/dev/null || {
            log_error "Toolkit ${version} lacks gnosis_vpn-update, gnosis_vpn-migrate or gnosis_vpn-telemetry for a packaged architecture; pass a toolkit_version that has all three."
            exit 1
        }
    }

    # Resolver exit 2 means "nothing at or above the floor": a legitimate skip for the nightly, fatal elsewhere.
    local components_below_floor=false
    handle_resolve_rc() {
        local package="$1" rc="$2"
        case "$rc" in
        0) return 0 ;;
        2)
            if [[ ${version_type} == "snapshot" ]]; then
                log_warn "No ${package} version at or above ${COMPONENT_VERSION_BOUNDARY}."
                components_below_floor=true
                return 0
            fi
            log_error "No ${package} version at or above ${COMPONENT_VERSION_BOUNDARY} for a ${version_type} build."
            exit 1
            ;;
        *)
            log_error "Failed to resolve ${package} (exit ${rc})."
            exit 1
            ;;
        esac
    }

    local latest_package_pr_version
    latest_package_pr_version=$(get_latest_pr_version "gnosis_vpn" "package.json")

    # Auto-detect the newest *complete* client/app/toolkit versions.
    # CONTRACT: the resolved value must be the exact registry version tag,
    # e.g. "0.91.1+pr.638". It is used verbatim as the GCP artifact tag in
    # download-binaries.sh, in the snapshot skip comparison below, and in the
    # "+pr." branch of generate-changelog.ts, so a different encoding would
    # break those. Registry tags never carry a leading "v", but explicit
    # INPUT_* overrides and GitHub release tags may, so strip it.
    local latest_client_pr_version="" latest_app_pr_version="" latest_toolkit_pr_version=""
    local rc=0
    if [[ ${version_type} != "release" ]]; then
        if [[ -n ${INPUT_CLIENT_VERSION:-} ]]; then
            latest_client_pr_version="${INPUT_CLIENT_VERSION#v}"
            warn_if_below_floor "gnosis_vpn-client" "${latest_client_pr_version}"
        else
            set +e
            latest_client_pr_version="$(
                "${SCRIPT_DIR}/resolve-registry-version.sh" "${component_filter[@]}" gnosis_vpn-client \
                    gnosis_vpn-root-x86_64-linux gnosis_vpn-worker-x86_64-linux gnosis_vpn-ctl-x86_64-linux \
                    gnosis_vpn-root-aarch64-linux gnosis_vpn-worker-aarch64-linux gnosis_vpn-ctl-aarch64-linux \
                    gnosis_vpn-root-aarch64-darwin gnosis_vpn-worker-aarch64-darwin gnosis_vpn-ctl-aarch64-darwin
            )"
            rc=$?
            set -e
            handle_resolve_rc "gnosis_vpn-client" "$rc"
        fi
        if [[ -n ${INPUT_APP_VERSION:-} ]]; then
            latest_app_pr_version="${INPUT_APP_VERSION#v}"
            warn_if_below_floor "gnosis_vpn-app" "${latest_app_pr_version}"
        else
            set +e
            latest_app_pr_version="$(
                "${SCRIPT_DIR}/resolve-registry-version.sh" "${component_filter[@]}" gnosis_vpn-app \
                    gnosis_vpn-app-x86_64-linux.deb gnosis_vpn-app-aarch64-linux.deb gnosis_vpn-app-aarch64-darwin.dmg
            )"
            rc=$?
            set -e
            handle_resolve_rc "gnosis_vpn-app" "$rc"
        fi
        if [[ -n ${INPUT_TOOLKIT_VERSION:-} ]]; then
            latest_toolkit_pr_version="${INPUT_TOOLKIT_VERSION#v}"
            require_complete_toolkit "${latest_toolkit_pr_version}"
        else
            set +e
            latest_toolkit_pr_version="$(
                "${SCRIPT_DIR}/resolve-registry-version.sh" gnosis_vpn-toolkit "${toolkit_files[@]}"
            )"
            rc=$?
            set -e
            handle_resolve_rc "gnosis_vpn-toolkit" "$rc"
        fi
    fi

    local latest_package_version_number latest_package_pr_number previous_package_pr_number
    latest_package_version_number=$(echo "${latest_package_pr_version}" | cut -d '+' -f 1)
    latest_package_pr_number=$(echo "${latest_package_pr_version}" | cut -d '+' -f 2 | cut -d '.' -f 2)
    previous_package_pr_number=$(echo "${GNOSISVPN_PACKAGE_PREVIOUS_VERSION:-}" | cut -d '+' -f 2 | cut -d '.' -f 2)
    set_output "LATEST_GNOSISVPN_PACKAGE_PR_VERSION" "${latest_package_pr_version}"

    local package_version
    case "${version_type}" in
    snapshot)
        local base_version
        base_version="$(read_package_version)"
        [[ -n ${base_version} ]] || exit 1
        package_version="$("${SCRIPT_DIR}/snapshot-version.sh" "${base_version}")"
        set_output "GNOSISVPN_CLIENT_VERSION" "${latest_client_pr_version}"
        set_output "GNOSISVPN_APP_VERSION" "${latest_app_pr_version}"
        set_output "GNOSISVPN_TOOLKIT_VERSION" "${latest_toolkit_pr_version}"
        ;;
    commit)
        local sha="${PR_HEAD_SHA:?PR_HEAD_SHA is required for VERSION_TYPE=commit}"
        package_version="${latest_package_version_number}+commit.${sha:0:7}"
        set_output "GNOSISVPN_CLIENT_VERSION" "${latest_client_pr_version}"
        set_output "GNOSISVPN_APP_VERSION" "${latest_app_pr_version}"
        set_output "GNOSISVPN_TOOLKIT_VERSION" "${latest_toolkit_pr_version}"
        ;;
    pr)
        package_version="${latest_package_pr_version}"
        set_output "GNOSISVPN_CLIENT_VERSION" "${latest_client_pr_version}"
        set_output "GNOSISVPN_APP_VERSION" "${latest_app_pr_version}"
        set_output "GNOSISVPN_TOOLKIT_VERSION" "${latest_toolkit_pr_version}"
        ;;
    release)
        # hopr-workflows release-version reads the same package.json, so build and release versions agree.
        local client_version app_version toolkit_version
        package_version="$(read_package_version)"
        # Newest release at or above the floor, so a later v4 patch cannot win; errexit does not escape a subshell.
        client_version="${INPUT_CLIENT_VERSION:-$(get_latest_release_version_from "gnosis_vpn-client" "${COMPONENT_VERSION_BOUNDARY}")}"
        [[ -n ${client_version} ]] || exit 1
        app_version="${INPUT_APP_VERSION:-$(get_latest_release_version_from "gnosis_vpn-app" "${COMPONENT_VERSION_BOUNDARY}")}"
        [[ -n ${app_version} ]] || exit 1
        toolkit_version="${INPUT_TOOLKIT_VERSION:-$(get_latest_release_version "gnosis_vpn-toolkit")}"
        [[ -n ${toolkit_version} ]] || exit 1
        # GitHub tags and operator inputs may carry a "v" prefix while the
        # registry tag never does; the download coordinates need a verbatim match.
        client_version="${client_version#v}"
        app_version="${app_version#v}"
        toolkit_version="${toolkit_version#v}"
        require_plain_release "Package" "${package_version}"
        require_plain_release "Client" "${client_version}"
        require_plain_release "App" "${app_version}"
        require_plain_release "Toolkit" "${toolkit_version}"
        require_complete_toolkit "${toolkit_version}"
        [[ -z ${INPUT_CLIENT_VERSION:-} ]] || warn_if_below_floor "gnosis_vpn-client" "${client_version}"
        [[ -z ${INPUT_APP_VERSION:-} ]] || warn_if_below_floor "gnosis_vpn-app" "${app_version}"
        set_output "GNOSISVPN_CLIENT_VERSION" "${client_version}"
        set_output "GNOSISVPN_APP_VERSION" "${app_version}"
        set_output "GNOSISVPN_TOOLKIT_VERSION" "${toolkit_version}"
        latest_client_pr_version="${client_version}"
        latest_app_pr_version="${app_version}"
        ;;
    *)
        log_error "Invalid version_type: ${version_type}. Expected snapshot, commit, pr, or release."
        exit 1
        ;;
    esac

    # Resolved once here so every .deb/.rpm name, changelog and APT publish of this build agree.
    local stable_version deb_version rpm_version
    stable_version="$(latest_stable_version)"
    deb_version="$(linux_package_version deb "${package_version}" "${stable_version}")"
    rpm_version="$(linux_package_version rpm "${package_version}" "${stable_version}")"
    set_output "GNOSISVPN_PACKAGE_VERSION" "${package_version}"
    set_output "GNOSISVPN_DEB_VERSION" "${deb_version}"
    set_output "GNOSISVPN_RPM_VERSION" "${rpm_version}"

    # Channel of this build; consumed by generate-package.sh and generate-changelog.ts. pr / commit builds are never published.
    local channel
    case "${version_type}" in
    snapshot) channel="snapshot" ;;
    release) channel="stable" ;;
    *) channel="" ;;
    esac
    set_output "GNOSISVPN_NETWORKS" "${NETWORKS}"
    set_output "GNOSISVPN_CHANNEL" "${channel}"

    local skip_building=false
    if [[ ${version_type} == "snapshot" ]]; then
        if [[ ${components_below_floor} == true ]]; then
            skip_building=true
            log_info "No client/app version at or above ${COMPONENT_VERSION_BOUNDARY} is available yet. Skipping the build."
        elif [[ ${latest_package_pr_number} == "${previous_package_pr_number}" ]] &&
            [[ ${latest_client_pr_version} == "${GNOSISVPN_CLIENT_PREVIOUS_VERSION:-}" ]] &&
            [[ ${latest_app_pr_version} == "${GNOSISVPN_APP_PREVIOUS_VERSION:-}" ]] &&
            [[ ${latest_toolkit_pr_version} == "${GNOSISVPN_TOOLKIT_PREVIOUS_VERSION:-}" ]]; then
            skip_building=true
            log_info "No new gnosis_vpn PR, nor newly published gnosis_vpn-client / gnosis_vpn-app / gnosis_vpn-toolkit versions found. Skipping ${version_type} build."
        fi
    fi

    # A client and app on different IPC protocols cannot talk, so a published channel must never ship such a pair.
    if [[ -n ${channel} ]] && [[ ${skip_building} == false ]]; then
        "${SCRIPT_DIR}/check-ipc-compat.sh" "${latest_client_pr_version}" "${latest_app_pr_version}"
    fi

    if [[ ${skip_building} == true ]]; then
        set_output "SKIP_BUILDING" "true"
    else
        set_output "SKIP_BUILDING" "false"
        log_info "Proceeding with the build."
    fi
}

main "$@"
