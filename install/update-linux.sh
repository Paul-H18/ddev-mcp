#!/usr/bin/env bash
# Update an existing ddev-mcp installation on Linux. Run with --help for the options.
# shellcheck disable=SC2034  # the OS variables below are used by lib.sh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=SCRIPTDIR/lib.sh
. "$SCRIPT_DIR/lib.sh"

OS="Linux"
OS_LABEL="linux"
INSTALL_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/ddev-mcp"
BIN_DIR="$HOME/.local/bin"
DESKTOP_CONFIG="${XDG_CONFIG_HOME:-$HOME/.config}/Claude/claude_desktop_config.json"

main_update "$@"
