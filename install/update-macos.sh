#!/usr/bin/env bash
# Update an existing ddev-mcp installation on macOS. Run with --help for the options.
# shellcheck disable=SC2034  # the OS variables below are used by lib.sh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=SCRIPTDIR/lib.sh
. "$SCRIPT_DIR/lib.sh"

OS="Darwin"
OS_LABEL="macos"
INSTALL_DIR="$HOME/Library/Application Support/ddev-mcp"
BIN_DIR="$HOME/.local/bin"
DESKTOP_CONFIG="$HOME/Library/Application Support/Claude/claude_desktop_config.json"

main_update "$@"
