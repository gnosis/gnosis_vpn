#!/usr/bin/env bash

# Safe default values
: "${GNOSISVPN_GPG_PRIVATE_KEY_PATH:=./gnosisvpn-private-key.asc}"
: "${GNOSISVPN_GPG_PRIVATE_KEY_PASSWORD:=}"

usage_platform() {
    echo "  --gpg-private-key-path <path>  Path to GPG private key for signing"
    echo
    echo "Note: Assumes binaries, changelog, and manual pages already exist in build directory."
    echo "      Run 'just download', 'just changelog', and 'just manual' first if needed."
    exit 1
}

parse_platform_args() {
    while [[ $# -gt 0 ]]; do
        case "$1" in
        --gpg-private-key-path)
            GNOSISVPN_GPG_PRIVATE_KEY_PATH="${2:-}"
            if [[ -z $GNOSISVPN_GPG_PRIVATE_KEY_PATH ]]; then
                log_error "'--gpg-private-key-path <path>' requires a value"
                usage
            elif [[ ! -f $GNOSISVPN_GPG_PRIVATE_KEY_PATH ]]; then
                log_error "GPG private key file not found: $GNOSISVPN_GPG_PRIVATE_KEY_PATH"
                exit 1
            fi
            shift 2
            ;;
        *)
            log_error "Unknown argument: $1"
            usage
            ;;
        esac
    done

    if [[ $GNOSISVPN_ENABLE_SIGNATURE == true ]]; then
        if [[ -z $GNOSISVPN_GPG_PRIVATE_KEY_PATH ]]; then
            log_error "'--gpg-private-key-path <path>' is required when --sign is enabled, or set GNOSISVPN_GPG_PRIVATE_KEY_PATH environment variable"
            usage
        fi
        if [[ -z $GNOSISVPN_GPG_PRIVATE_KEY_PASSWORD ]]; then
            log_error "The environment variable GNOSISVPN_GPG_PRIVATE_KEY_PASSWORD must be set when --sign is enabled"
            usage
        fi
        export GNOSISVPN_GPG_PRIVATE_KEY_PATH=$GNOSISVPN_GPG_PRIVATE_KEY_PATH
        export NFPM_PASSPHRASE=$GNOSISVPN_GPG_PRIVATE_KEY_PASSWORD
    fi
    # Set package names after all args are parsed
    SIGNED_PKG_NAME="${PKG_NAME}.asc"
    HASH_PKG_NAME="${PKG_NAME}.sha256"
    log_success "Command-line arguments parsed successfully"
}

print_platform_banner() {
    if [[ $GNOSISVPN_ENABLE_SIGNATURE == true ]]; then
        echo "GPG private key path:       $GNOSISVPN_GPG_PRIVATE_KEY_PATH"
    fi
}

check_platform_prerequisites() {
    log_info "Checking prerequisites..."
    local missing=0
    if ! command -v gpg >/dev/null 2>&1; then
        log_error "gpg not found — required to dearmor the bundled APT keyring"
        missing=$((missing + 1))
    fi
    local tool tools=(nfpm ar dpkg-deb)
    [[ ${GNOSISVPN_DISTRIBUTION} == "rpm" ]] && tools=(nfpm ar rpm2cpio cpio)
    for tool in "${tools[@]}"; do
        if ! command -v "${tool}" >/dev/null 2>&1; then
            log_error "${tool} not found — required to build the ${GNOSISVPN_DISTRIBUTION} package"
            missing=$((missing + 1))
        fi
    done
    if [[ ! -f "${BINARY_DIR}/gnosis_vpn-app.deb" ]]; then
        log_error "App package not found: ${BINARY_DIR}/gnosis_vpn-app.deb"
        log_error "Run 'just download ${GNOSISVPN_DISTRIBUTION} ${GNOSISVPN_ARCHITECTURE}' first"
        missing=$((missing + 1))
    fi
    if [[ ! -d ${BINARY_DIR} ]] || [[ ! -f "${BINARY_DIR}/gnosis_vpn-root" ]]; then
        log_error "Binaries not found in ${BINARY_DIR}/"
        log_error "Run 'just download ${GNOSISVPN_DISTRIBUTION} ${GNOSISVPN_ARCHITECTURE}' first"
        missing=$((missing + 1))
    fi
    # Named separately from the client binaries: these go missing when the toolkit version predates the Linux artifacts.
    local toolkit_binary
    for toolkit_binary in gnosis_vpn-update gnosis_vpn-migrate gnosis_vpn-telemetry; do
        if [[ ! -f "${BINARY_DIR}/${toolkit_binary}" ]]; then
            log_error "Toolkit binary not found: ${BINARY_DIR}/${toolkit_binary}"
            log_error "Run 'just download ${GNOSISVPN_DISTRIBUTION} ${GNOSISVPN_ARCHITECTURE}' first"
            missing=$((missing + 1))
        fi
    done
    if [[ -f "${BINARY_DIR}/gnosis_vpn-migrate" ]]; then
        toolkit_switches_networks "${BINARY_DIR}/gnosis_vpn-migrate" || missing=$((missing + 1))
    fi
    check_geoip_staged || missing=$((missing + 1))
    check_curvy_zk_staged || missing=$((missing + 1))
    if [[ ! -f "${BUILD_DIR}/changelog/changelog.gz" ]]; then
        log_error "Changelog not found at ${BUILD_DIR}/changelog/changelog.gz"
        log_error "Run 'just changelog' first"
        missing=$((missing + 1))
    fi
    if [[ ! -f "${BUILD_DIR}/man/man1/gnosis_vpn-worker.1.gz" ]]; then
        log_error "Manual page not found: ${BUILD_DIR}/man/man1/gnosis_vpn-worker.1.gz"
        log_error "Run 'just manual' first"
        missing=$((missing + 1))
    fi
    if [[ ! -f "${BUILD_DIR}/man/man1/gnosis_vpn-root.1.gz" ]]; then
        log_error "Manual page not found: ${BUILD_DIR}/man/man1/gnosis_vpn-root.1.gz"
        log_error "Run 'just manual' first"
        missing=$((missing + 1))
    fi
    if [[ ! -f "${BUILD_DIR}/man/man1/gnosis_vpn-ctl.1.gz" ]]; then
        log_error "Manual page not found: ${BUILD_DIR}/man/man1/gnosis_vpn-ctl.1.gz"
        log_error "Run 'just manual' first"
        missing=$((missing + 1))
    fi
    if [[ ! -f "${BUILD_DIR}/man/man1/gnosis_vpn-app.1.gz" ]]; then
        log_error "Manual page not found: ${BUILD_DIR}/man/man1/gnosis_vpn-app.1.gz"
        log_error "Run 'just manual' first"
        missing=$((missing + 1))
    fi
    local network
    for network in ${GNOSISVPN_NETWORKS}; do
        if [[ ! -f "${SCRIPT_DIR}/../linux/resources/config-${network}.toml" ]]; then
            log_error "No config for network '${network}': linux/resources/config-${network}.toml not found"
            missing=$((missing + 1))
        fi
    done
    if [[ $missing -gt 0 ]]; then
        log_error "Prerequisites check failed. Please install missing tools and run prerequisite steps."
        exit 1
    fi
    log_success "Prerequisites check passed"
}

prepare_app_contents() {
    log_info "Preparing application contents from package..."
    local app_contents_dir="${BUILD_DIR}/app-contents"
    local rootfs_dir="${app_contents_dir}/rootfs"
    rm -rf "${app_contents_dir}"
    mkdir -p "${rootfs_dir}"
    cd "${app_contents_dir}"
    ar -x "${BINARY_DIR}/gnosis_vpn-app.deb"
    tar -xf "${app_contents_dir}/data.tar.gz" -C "${rootfs_dir}"

    mkdir -p "${BINARY_DIR}"
    mv "${rootfs_dir}/usr/bin/gnosis_vpn-app" "${BUILD_DIR}/gnosis_vpn-app"
    strip "${BUILD_DIR}/gnosis_vpn-app"
    rm -rf "${app_contents_dir}"/*.tar.gz
    log_success "Prepared application contents from package"
    cd "${SCRIPT_DIR}/.."
}

generate_nfpm_config() {
    log_info "Generating nfpm configuration..."
    local nfpm_arch="${GNOSISVPN_ARCHITECTURE/x86_64-linux/amd64}"
    nfpm_arch="${nfpm_arch/aarch64-linux/arm64}"
    export NFPM_ARCHITECTURE="${nfpm_arch}"
    if [[ ${GNOSISVPN_DISTRIBUTION} == "rpm" ]]; then
        export GNOSISVPN_LINUX_PACKAGE_VERSION="${GNOSISVPN_RPM_VERSION}"
    else
        export GNOSISVPN_LINUX_PACKAGE_VERSION="${GNOSISVPN_DEB_VERSION}"
    fi
    # Generate version file so the installed app can read the installer version
    mkdir -p "${BUILD_DIR}/resources"
    echo "${GNOSISVPN_PACKAGE_VERSION}" >"${BUILD_DIR}/resources/version.txt"
    log_success "Generated version file: ${BUILD_DIR}/resources/version.txt"
    # Bake the shipped network list so postinstall.sh needs no hardcoded names.
    echo "${GNOSISVPN_NETWORKS}" >"${BUILD_DIR}/resources/networks"
    log_success "Generated networks file: ${GNOSISVPN_NETWORKS}"
    echo "${NETWORK_SUCCESSORS}" >"${BUILD_DIR}/resources/network-successors"
    log_success "Generated network successors file: ${NETWORK_SUCCESSORS}"
    render_maintainer_scripts "${SCRIPT_DIR}/../linux/scripts" "${BUILD_DIR}/linux-scripts"
    # Dearmor the public key so the postinstall can register the APT source
    # without needing gnupg as a package dependency on the target host.
    gpg --dearmor <"${SCRIPT_DIR}/../gnosisvpn-public-key.asc" \
        >"${BUILD_DIR}/resources/gnosisvpn-archive-keyring.gpg"
    log_success "Dearmored keyring: ${BUILD_DIR}/resources/gnosisvpn-archive-keyring.gpg"
    # Always use absolute path for rootfs
    local rootfs
    rootfs="$(cd "${BUILD_DIR}/app-contents/rootfs" && pwd)"
    local nfpm_app_contents
    nfpm_app_contents=$(mktemp)
    find "$rootfs" -type f -print0 | sort -z | while IFS= read -r -d '' src; do
        local rel="${src#"$rootfs"/}"
        printf '  - src: "%s"\n    dst: "/%s"\n' "$src" "$rel"
    done >"$nfpm_app_contents"
    # One conffile entry per shipped network.
    local nfpm_network_configs network
    nfpm_network_configs=$(mktemp)
    for network in ${GNOSISVPN_NETWORKS}; do
        printf '  - src: ./linux/resources/config-%s.toml\n    dst: /etc/gnosisvpn/config-%s.toml\n    type: config|noreplace\n    file_info:\n      mode: 0644\n' \
            "$network" "$network"
    done >"$nfpm_network_configs"
    sed -e "/__GNOSIS_VPN_NETWORK_CONFIGS__/{
    r $nfpm_network_configs
    d
    }" -e "/__GNOSIS_VPN_APP_CONTENTS__/{
    r $nfpm_app_contents
    d
    }" "${SCRIPT_DIR}/../linux/nfpm-template.yaml" >"${SCRIPT_DIR}/../linux/nfpm.yaml"
    if [[ ${GNOSISVPN_DISTRIBUTION} == "deb" ]]; then
        sed -i.backup '/^license:.*/d' "${SCRIPT_DIR}/../linux/nfpm.yaml"
        rm -f "${SCRIPT_DIR}/../linux/nfpm.yaml.backup"
    fi
    rm -f "$nfpm_app_contents" "$nfpm_network_configs"
    cp "${SCRIPT_DIR}/../linux/resources/copyright" "${BUILD_DIR}/resources/copyright"
    render_line_extras "${SCRIPT_DIR}/../linux/nfpm.yaml" "${SCRIPT_DIR}/../linux/resources/nfpm-line-extras.yaml"
    render_line_extras "${BUILD_DIR}/resources/copyright" "${SCRIPT_DIR}/../linux/resources/copyright-line-extras"
    if [[ ${GNOSISVPN_SHIP_GEOIP} != true ]]; then
        log_success "GeoIP database left out ($(geoip_decision_basis))"
    fi
    log_success "Generated nfpm configuration for ${GNOSISVPN_DISTRIBUTION} (${nfpm_arch}), networks: ${GNOSISVPN_NETWORKS}"
}

list_package_files() {
    if [[ ${GNOSISVPN_DISTRIBUTION} == "rpm" ]]; then
        rpm2cpio "$1" | cpio -t --quiet
    else
        dpkg-deb -c "$1"
    fi
}

generate_package() {
    log_info "Generating ${GNOSISVPN_DISTRIBUTION} package..."
    rm -rf "${BUILD_DIR}/packages"
    mkdir -p "${BUILD_DIR}/packages"
    nfpm package \
        --config "${SCRIPT_DIR}/../linux/nfpm.yaml" \
        --packager "${GNOSISVPN_DISTRIBUTION}" \
        --target "${BUILD_DIR}/packages/${PKG_NAME}"
    list_package_files "${BUILD_DIR}/packages/${PKG_NAME}" | assert_geoip_shipped "${PKG_NAME}"
    list_package_files "${BUILD_DIR}/packages/${PKG_NAME}" | assert_curvy_zk_shipped "${PKG_NAME}"
    log_success "Package created: ${BUILD_DIR}/packages/${PKG_NAME}"
}

generate_completions() {
    log_info "Generating shell completions..."
    local completions_dir="${BUILD_DIR}/completions"
    mkdir -p "${completions_dir}"
    "${BINARY_DIR}/gnosis_vpn-ctl" completions bash >"${completions_dir}/gnosis_vpn-ctl.bash"
    "${BINARY_DIR}/gnosis_vpn-ctl" completions fish >"${completions_dir}/gnosis_vpn-ctl.fish"
    "${BINARY_DIR}/gnosis_vpn-ctl" completions zsh >"${completions_dir}/_gnosis_vpn-ctl"
    chmod 0644 "${completions_dir}/gnosis_vpn-ctl.bash" "${completions_dir}/gnosis_vpn-ctl.fish" "${completions_dir}/_gnosis_vpn-ctl"
    log_success "Generated shell completions"
}

# Build Linux package
build_platform_package() {
    prepare_app_contents
    generate_completions
    generate_nfpm_config
    generate_package
}

sign_platform_package() {
    if [[ $GNOSISVPN_ENABLE_SIGNATURE == true ]]; then
        log_info "Signing package..."
        local gnupghome
        gnupghome="$(mktemp -d)"
        export GNUPGHOME="$gnupghome"
        echo "$GNOSISVPN_GPG_PRIVATE_KEY_PASSWORD" |
            gpg --batch --pinentry-mode loopback --passphrase-fd 0 \
                --import "$GNOSISVPN_GPG_PRIVATE_KEY_PATH"
        log_info "GPG private key imported into temporary keyring"
        # Generate checksum with filename relative to the dir, for standard verification
        (cd "${BUILD_DIR}/packages" && shasum -a 256 "${PKG_NAME}") >"${BUILD_DIR}/packages/${HASH_PKG_NAME}"
        log_success "Hash written to ${BUILD_DIR}/packages/${HASH_PKG_NAME}"
        echo "$GNOSISVPN_GPG_PRIVATE_KEY_PASSWORD" |
            gpg --batch --pinentry-mode loopback --passphrase-fd 0 \
                --armor --output "${BUILD_DIR}/packages/${SIGNED_PKG_NAME}" \
                --detach-sign "${BUILD_DIR}/packages/${PKG_NAME}"
        log_success "Detached signature written to ${BUILD_DIR}/packages/${SIGNED_PKG_NAME}"
        rm -rf "$gnupghome"
    fi
}

print_platform_summary() {
    local package_path="${BUILD_DIR}/packages/${PKG_NAME}"
    echo "Package:           ${package_path}"
    if [[ $GNOSISVPN_ENABLE_SIGNATURE == true ]]; then
        echo "Package signature: ${BUILD_DIR}/packages/${SIGNED_PKG_NAME}"
        echo "SHA256:            ${BUILD_DIR}/packages/${HASH_PKG_NAME}"
    fi
}
