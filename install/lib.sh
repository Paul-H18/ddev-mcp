# shellcheck shell=bash
#
# Shared functions for the ddev-mcp install and update scripts.
# Sourced by install-linux.sh, install-macos.sh, update-linux.sh and update-macos.sh;
# not meant to be run on its own. Must stay compatible with Bash 3.2 (macOS default):
# no associative arrays, no ${var,,}, no mapfile, no empty "${array[@]}" under set -u.
#
# The OS scripts set these variables before calling main_install / main_update:
#   OS              Linux | Darwin (value of `uname -s` the script is meant for)
#   OS_LABEL        linux | macos
#   INSTALL_DIR     where the git checkout lives
#   BIN_DIR         where the ddev-mcp command is written
#   DESKTOP_CONFIG  Claude Desktop config file

DDEV_MCP_DEFAULT_REPO="https://github.com/Paul-H18/ddev-mcp.git"
REPO="${DDEV_MCP_REPO:-$DDEV_MCP_DEFAULT_REPO}"
case "$REPO" in
  https://* | file://* | ssh://* | git@*:*) ;;
  *)
    printf 'ddev-mcp: error: DDEV_MCP_REPO must be an https://, file://, ssh:// or git@host: URL\n' >&2
    exit 1
    ;;
esac
WRAPPER_MARKER="# ddev-mcp wrapper, written by the ddev-mcp install script"
PATH_BLOCK_START="# >>> ddev-mcp >>>"
PATH_BLOCK_END="# <<< ddev-mcp <<<"
REF_PATTERN='^[A-Za-z0-9][A-Za-z0-9._/-]*$'

# Options (set by parse_args)
MODE=""
OPT_CHANNEL=""
OPT_ACCESS=""
ASSUME_YES=0
NO_REGISTER=0
WANT_DESKTOP=0
NO_PATH=0
SKIP_DDEV_CHECK=0

# Results of resolve_target
TARGET_LABEL=""
TARGET_COMMIT=""

# Set when ensure_path changed a shell startup file
PATH_CHANGED=""

# --- output -----------------------------------------------------------------

info() { printf 'ddev-mcp: %s\n' "$*"; }
warn() { printf 'ddev-mcp: warning: %s\n' "$*" >&2; }
die() {
  printf 'ddev-mcp: error: %s\n' "$*" >&2
  exit 1
}

has_tty() { [ -t 0 ] && [ -t 1 ]; }

# ask_yes_no <question>: yes with --yes, no without a terminal, otherwise ask (default no).
ask_yes_no() {
  local answer
  if [ "$ASSUME_YES" = 1 ]; then
    return 0
  fi
  if ! has_tty; then
    return 1
  fi
  printf 'ddev-mcp: %s [y/N] ' "$1"
  read -r answer || return 1
  case "$answer" in
    y | Y | yes | YES | Yes) return 0 ;;
    *) return 1 ;;
  esac
}

timestamp() { date +%Y%m%d-%H%M%S; }

# sh_quote <string>: single-quote a string for a POSIX shell script.
sh_quote() {
  printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"
}

# --- arguments ----------------------------------------------------------------

usage() {
  local script
  script="$(basename "$0")"
  if [ "$MODE" = install ]; then
    cat <<EOF
Usage: $script [options]

Installs ddev-mcp into $INSTALL_DIR,
writes the command $BIN_DIR/ddev-mcp and optionally registers it in Claude Code / Claude Desktop.
Running it again updates the installation; existing registrations stay unchanged.

Version (default: newest vX.Y.Z tag, else branch main, else branch dev):
  --dev                 install branch dev
  --ref <ref>           install a tag, branch or commit
  --auto                back to the default (newest tag, main, dev)

Options:
  -y, --yes             answer yes to all questions: adds the PATH block, registers in Claude Code
                        (access from --access, default read); Claude Desktop still needs --desktop
  --access <level>      access level for the registration: read (default), write, destructive
  --no-register         do not register in Claude Code or Claude Desktop
  --desktop             register in Claude Desktop (asks unless --yes)
  --no-path             never change shell startup files
  -h, --help            show this help

For tests only:
  --skip-ddev-check     do not require ddev in PATH
  DDEV_MCP_REPO=<url>   clone from another repository (default: $DDEV_MCP_DEFAULT_REPO)
EOF
  else
    cat <<EOF
Usage: $script [options]

Updates the ddev-mcp installation in $INSTALL_DIR and shows the version
before and after. Stays on the version channel of the installation unless an option changes it.
Registrations in Claude Code / Claude Desktop and shell startup files are not touched.

Options:
  --dev                 switch to branch dev
  --ref <ref>           switch to a tag, branch or commit
  --auto                switch to the default (newest vX.Y.Z tag, else main, else dev)
  -y, --yes             answer yes to all questions
  -h, --help            show this help

For tests only:
  --skip-ddev-check     do not require ddev in PATH
EOF
  fi
}

# parse_args <install|update> [args...]
parse_args() {
  MODE="$1"
  shift
  while [ $# -gt 0 ]; do
    case "$1" in
      -h | --help)
        usage
        exit 0
        ;;
      --dev)
        [ -z "$OPT_CHANNEL" ] || die "use only one of --dev, --ref and --auto"
        OPT_CHANNEL="dev"
        ;;
      --auto)
        [ -z "$OPT_CHANNEL" ] || die "use only one of --dev, --ref and --auto"
        OPT_CHANNEL="auto"
        ;;
      --ref)
        [ -z "$OPT_CHANNEL" ] || die "use only one of --dev, --ref and --auto"
        [ $# -ge 2 ] || die "--ref needs a value"
        [[ "$2" =~ $REF_PATTERN ]] || die "invalid --ref value: $2"
        OPT_CHANNEL="ref:$2"
        shift
        ;;
      -y | --yes) ASSUME_YES=1 ;;
      --skip-ddev-check) SKIP_DDEV_CHECK=1 ;;
      --access | --no-register | --desktop | --no-path)
        [ "$MODE" = install ] || die "$1 is only available in the install script"
        case "$1" in
          --access)
            [ $# -ge 2 ] || die "--access needs a value"
            case "$2" in
              read | write | destructive) OPT_ACCESS="$2" ;;
              *) die "invalid --access value: $2 (use read, write or destructive)" ;;
            esac
            shift
            ;;
          --no-register) NO_REGISTER=1 ;;
          --desktop) WANT_DESKTOP=1 ;;
          --no-path) NO_PATH=1 ;;
        esac
        ;;
      *) die "unknown option: $1 (see --help)" ;;
    esac
    shift
  done
}

# --- checks -------------------------------------------------------------------

refuse_root() {
  if [ "$(id -u)" = 0 ]; then
    die "do not run this script as root or with sudo; it installs into your home directory"
  fi
}

check_os() {
  local actual
  actual="$(uname -s)"
  if [ "$actual" != "$OS" ]; then
    case "$actual" in
      Linux) die "this script is for $OS_LABEL; use install/${MODE}-linux.sh on Linux" ;;
      Darwin) die "this script is for $OS_LABEL; use install/${MODE}-macos.sh on macOS" ;;
      *) die "unsupported system: $actual (supported: Linux, macOS)" ;;
    esac
  fi
}

prereq_hint() {
  case "$OS_LABEL:$1" in
    linux:node) echo "install Node.js 20 or newer with your package manager or nvm (https://nodejs.org/en/download)" ;;
    macos:node) echo "brew install node (or nvm, https://nodejs.org/en/download)" ;;
    linux:npm) echo "npm comes with Node.js; some distributions package it separately (e.g. apt install npm)" ;;
    macos:npm) echo "npm comes with Node.js (brew install node)" ;;
    linux:git) echo "install git with your package manager (e.g. apt install git, dnf install git)" ;;
    macos:git) echo "xcode-select --install (or brew install git)" ;;
    linux:ddev) echo "see https://ddev.readthedocs.io/en/stable/users/install/ddev-installation/" ;;
    macos:ddev) echo "brew install ddev/ddev/ddev (see https://ddev.readthedocs.io/en/stable/users/install/ddev-installation/)" ;;
  esac
}

check_prereqs() {
  local missing="" major
  if command -v node >/dev/null 2>&1; then
    major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
    if ! [ "$major" -ge 20 ] 2>/dev/null; then
      missing="${missing}  - Node.js 20 or newer (found $(node --version 2>/dev/null || echo unknown)): $(prereq_hint node)
"
    fi
  else
    missing="${missing}  - Node.js 20 or newer: $(prereq_hint node)
"
  fi
  command -v npm >/dev/null 2>&1 || missing="${missing}  - npm: $(prereq_hint npm)
"
  command -v git >/dev/null 2>&1 || missing="${missing}  - git: $(prereq_hint git)
"
  if [ "$SKIP_DDEV_CHECK" != 1 ]; then
    command -v ddev >/dev/null 2>&1 || missing="${missing}  - ddev: $(prereq_hint ddev)
"
  fi
  if [ -n "$missing" ]; then
    printf 'ddev-mcp: error: missing requirements, nothing was changed:\n%s' "$missing" >&2
    exit 1
  fi
}

is_installed() { [ -d "$INSTALL_DIR/.git" ]; }

# verify_checkout: the install dir must be our clone without local changes.
verify_checkout() {
  local top origin changes
  top="$(git -C "$INSTALL_DIR" rev-parse --show-toplevel 2>/dev/null)" ||
    die "$INSTALL_DIR exists but is not a git checkout; move it away and run the install script again"
  if [ "$(cd "$top" && pwd -P)" != "$(cd "$INSTALL_DIR" && pwd -P)" ]; then
    die "$INSTALL_DIR is not the top of a git checkout; move it away and run the install script again"
  fi
  origin="$(git -C "$INSTALL_DIR" remote get-url origin 2>/dev/null || true)"
  if [ "$origin" != "$REPO" ]; then
    die "$INSTALL_DIR is a checkout of '${origin:-no origin}', expected '$REPO'"
  fi
  changes="$(git -C "$INSTALL_DIR" status --porcelain --untracked-files=no)" ||
    die "git status failed in $INSTALL_DIR"
  if [ -n "$changes" ]; then
    die "$INSTALL_DIR has local changes; undo them (git -C \"$INSTALL_DIR\" checkout -- .) and try again"
  fi
}

# --- checkout & build -----------------------------------------------------------

clone_or_verify() {
  if [ -e "$INSTALL_DIR" ] && ! is_installed; then
    die "$INSTALL_DIR exists but is not a ddev-mcp installation; move it away and try again"
  fi
  if is_installed; then
    verify_checkout
  else
    info "cloning $REPO into $INSTALL_DIR"
    mkdir -p "$(dirname "$INSTALL_DIR")"
    git clone --quiet -- "$REPO" "$INSTALL_DIR"
  fi
}

fetch_origin() {
  git -C "$INSTALL_DIR" fetch --quiet --prune --prune-tags --tags --force origin
}

load_channel() {
  git -C "$INSTALL_DIR" config --get ddev-mcp.channel 2>/dev/null || echo auto
}

save_channel() {
  git -C "$INSTALL_DIR" config ddev-mcp.channel "$1"
}

rev_commit() {
  git -C "$INSTALL_DIR" rev-parse --verify --quiet "$1^{commit}"
}

newest_tag() {
  git -C "$INSTALL_DIR" tag -l 'v*' |
    { grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' || true; } |
    sed 's/^v//' |
    sort -t. -k1,1n -k2,2n -k3,3n |
    tail -n 1 |
    sed 's/^./v&/'
}

# resolve_target <channel>: sets TARGET_LABEL and TARGET_COMMIT (after fetch_origin).
resolve_target() {
  local channel="$1" ref tag
  TARGET_LABEL=""
  TARGET_COMMIT=""
  case "$channel" in
    auto)
      tag="$(newest_tag)" || die "could not list the tags in $INSTALL_DIR"
      if [ -n "$tag" ]; then
        TARGET_LABEL="tag $tag"
        TARGET_COMMIT="$(rev_commit "refs/tags/$tag")"
      elif TARGET_COMMIT="$(rev_commit refs/remotes/origin/main)"; then
        TARGET_LABEL="branch main"
      elif TARGET_COMMIT="$(rev_commit refs/remotes/origin/dev)"; then
        TARGET_LABEL="branch dev"
      else
        die "the repository has no vX.Y.Z tag and no branch main or dev"
      fi
      ;;
    dev)
      TARGET_COMMIT="$(rev_commit refs/remotes/origin/dev)" || die "the repository has no branch dev"
      TARGET_LABEL="branch dev"
      ;;
    ref:*)
      ref="${channel#ref:}"
      [[ "$ref" =~ $REF_PATTERN ]] || die "invalid ref: $ref"
      if TARGET_COMMIT="$(rev_commit "refs/tags/$ref")"; then
        TARGET_LABEL="tag $ref"
      elif TARGET_COMMIT="$(rev_commit "refs/remotes/origin/$ref")"; then
        TARGET_LABEL="branch $ref"
      elif [[ "$ref" =~ ^[0-9a-fA-F]{7,40}$ ]] && TARGET_COMMIT="$(rev_commit "$ref")"; then
        TARGET_LABEL="commit $ref"
      else
        die "unknown tag, branch or commit: $ref"
      fi
      ;;
    *) die "unknown version channel '$channel' (git config ddev-mcp.channel in $INSTALL_DIR)" ;;
  esac
}

current_commit() { git -C "$INSTALL_DIR" rev-parse HEAD 2>/dev/null || true; }

checkout_target() {
  git -C "$INSTALL_DIR" -c advice.detachedHead=false checkout --quiet --detach "$TARGET_COMMIT"
}

build_install() {
  info "installing dependencies (npm ci --ignore-scripts) and building"
  (
    cd "$INSTALL_DIR" &&
      npm ci --ignore-scripts --no-audit --no-fund --loglevel=error &&
      npm run --silent build
  ) || die "build failed in $INSTALL_DIR (see the output above)"
}

installed_version() {
  local version describe
  version="$(node -p 'require(process.argv[1]).version' "$INSTALL_DIR/package.json" 2>/dev/null || echo unknown)"
  describe="$(git -C "$INSTALL_DIR" describe --tags --always 2>/dev/null || echo unknown)"
  printf '%s (%s)' "$version" "$describe"
}

# The commit of the last successful build; a failed build leaves it unchanged, so the next run rebuilds.
built_commit() { git -C "$INSTALL_DIR" config --get ddev-mcp.built 2>/dev/null || true; }

# sync_and_build: bring the checkout to the wanted channel and build it.
sync_and_build() {
  local channel="$1"
  fetch_origin
  resolve_target "$channel"
  info "target: $TARGET_LABEL ($TARGET_COMMIT)"
  if [ "$(current_commit)" = "$TARGET_COMMIT" ] && [ "$(built_commit)" = "$TARGET_COMMIT" ] &&
    [ -f "$INSTALL_DIR/dist/index.js" ]; then
    info "already up to date"
  else
    checkout_target
    build_install
    git -C "$INSTALL_DIR" config ddev-mcp.built "$TARGET_COMMIT"
  fi
  save_channel "$channel"
}

# --- command, PATH ----------------------------------------------------------------

wrapper_path() { printf '%s/ddev-mcp' "$BIN_DIR"; }

write_wrapper() {
  local target node content
  target="$(wrapper_path)"
  node="$(command -v node)"
  case "$node" in
    /*) ;;
    *) die "could not find the absolute path of node (got '$node')" ;;
  esac
  content="#!/bin/sh
$WRAPPER_MARKER
# Re-run the install or update script to refresh it.
exec $(sh_quote "$node") $(sh_quote "$INSTALL_DIR/dist/index.js") \"\$@\""
  if [ -L "$target" ] || { [ -e "$target" ] && ! grep -qF "$WRAPPER_MARKER" "$target"; }; then
    warn "$target exists and was not written by this script"
    ask_yes_no "replace $target (it is moved to a .bak file)?" ||
      die "keeping $target; remove it and run the script again"
    mv -f "$target" "$target.bak-$(timestamp)"
  fi
  if [ -f "$target" ] && [ ! -L "$target" ] && [ "$(cat "$target")" = "$content" ]; then
    return 0
  fi
  mkdir -p "$BIN_DIR"
  (umask 077 && printf '%s\n' "$content" >"$target.tmp.$$") || die "could not write $target"
  chmod 755 "$target.tmp.$$"
  mv -f "$target.tmp.$$" "$target"
  info "wrote $target"
}

path_has_bin_dir() {
  case ":$PATH:" in
    *":$BIN_DIR:"*) return 0 ;;
    *) return 1 ;;
  esac
}

shell_rc_file() {
  case "$(basename "${SHELL:-}")" in
    zsh) printf '%s/.zshrc' "$HOME" ;;
    bash)
      if [ "$OS_LABEL" = macos ]; then
        # bash login shells read only the first of these that exists
        if [ ! -f "$HOME/.bash_profile" ] && [ ! -f "$HOME/.bash_login" ] && [ -f "$HOME/.profile" ]; then
          printf '%s/.profile' "$HOME"
        else
          printf '%s/.bash_profile' "$HOME"
        fi
      else
        printf '%s/.bashrc' "$HOME"
      fi
      ;;
    *) return 1 ;;
  esac
}

ensure_path() {
  local rc line
  line="export PATH=$(sh_quote "$BIN_DIR")\":\$PATH\""
  if path_has_bin_dir; then
    return 0
  fi
  if ! rc="$(shell_rc_file)"; then
    warn "$BIN_DIR is not in your PATH; add it in your shell's startup file:"
    if [ "$(basename "${SHELL:-}")" = fish ]; then
      printf '  fish_add_path %s\n' "$(sh_quote "$BIN_DIR")" >&2
    else
      printf '  %s\n' "$line" >&2
    fi
    return 0
  fi
  if [ -f "$rc" ] && grep -qF "$PATH_BLOCK_START" "$rc"; then
    info "$rc already adds $BIN_DIR to PATH; open a new shell to use ddev-mcp"
    return 0
  fi
  if [ "$NO_PATH" = 1 ] || ! ask_yes_no "$BIN_DIR is not in your PATH. Add it in $rc?"; then
    warn "$BIN_DIR is not in your PATH; add this line to $rc:"
    printf '  %s\n' "$line" >&2
    return 0
  fi
  if [ -f "$rc" ]; then
    cp -p "$rc" "$rc.bak-$(timestamp)"
  fi
  printf '\n%s\n%s\n%s\n' "$PATH_BLOCK_START" "$line" "$PATH_BLOCK_END" >>"$rc"
  PATH_CHANGED="$rc"
  info "added $BIN_DIR to PATH in $rc"
}

# --- registration -----------------------------------------------------------------

choose_access() {
  local answer
  if [ -n "$OPT_ACCESS" ]; then
    printf '%s' "$OPT_ACCESS"
    return 0
  fi
  if [ "$ASSUME_YES" = 1 ] || ! has_tty; then
    printf 'read'
    return 0
  fi
  {
    printf 'ddev-mcp: access level for the server:\n'
    printf '  1) read         status, logs, read-only SQL (default)\n'
    printf '  2) write        also SQL writes, exec, composer require/update, start/stop\n'
    printf '  3) destructive  also DROP TABLE, snapshot restore, database import\n'
    printf 'ddev-mcp: choose [1-3]: '
  } >/dev/tty
  read -r answer </dev/tty || answer=1
  case "$answer" in
    2 | write) printf 'write' ;;
    3 | destructive) printf 'destructive' ;;
    *) printf 'read' ;;
  esac
}

access_flag() {
  case "$1" in
    write) printf -- '--allow-write' ;;
    destructive) printf -- '--allow-destructive' ;;
    *) printf '' ;;
  esac
}

register_claude_code() {
  local access flag
  if ! command -v claude >/dev/null 2>&1; then
    info "Claude Code (claude) not found; to register later run:"
    printf '  claude mcp add -s user ddev -- %s\n' "$(sh_quote "$(wrapper_path)")"
    return 0
  fi
  # from $HOME, so a project-scoped 'ddev' in the current directory does not count
  if (cd "$HOME" && claude mcp get ddev) >/dev/null 2>&1; then
    info "Claude Code already has an MCP server 'ddev'; left unchanged"
    info "to change it: claude mcp remove -s user ddev, then run this script again"
    return 0
  fi
  if ! ask_yes_no "register ddev-mcp in Claude Code (user scope, name 'ddev')?"; then
    if ! has_tty; then
      info "no terminal: skipped Claude Code (use --yes), or register later with:"
    else
      info "skipped Claude Code; register later with:"
    fi
    printf '  claude mcp add -s user ddev -- %s\n' "$(sh_quote "$(wrapper_path)")"
    return 0
  fi
  access="$(choose_access)"
  flag="$(access_flag "$access")"
  if ! claude mcp add -s user ddev -- "$(wrapper_path)" ${flag:+"$flag"} >/dev/null; then
    warn "claude mcp add failed; register later with:"
    printf '  claude mcp add -s user ddev -- %s %s\n' "$(sh_quote "$(wrapper_path)")" "$flag" >&2
    return 0
  fi
  info "registered in Claude Code (access: $access)"
}

desktop_path_env() {
  local result="" dir tool
  for tool in node ddev docker; do
    if command -v "$tool" >/dev/null 2>&1; then
      dir="$(dirname "$(command -v "$tool")")"
      case ":$result:" in
        *":$dir:"*) ;;
        *) result="${result:+$result:}$dir" ;;
      esac
    fi
  done
  for dir in /usr/bin /bin /usr/sbin /sbin; do
    case ":$result:" in
      *":$dir:"*) ;;
      *) result="${result:+$result:}$dir" ;;
    esac
  done
  printf '%s' "$result"
}

# desktop_config <check|write> [args]: read/merge the Claude Desktop JSON with node.
# check: exit 0 = no ddev entry, 3 = ddev entry exists, 2 = file is not valid JSON.
desktop_config() {
  # shellcheck disable=SC2016  # JavaScript, not shell
  node -e '
    const fs = require("fs");
    const [mode, configFile, command, pathEnv, ...args] = process.argv.slice(1);
    // keep symlinks (dotfile managers) and the file mode
    const file = fs.existsSync(configFile) ? fs.realpathSync(configFile) : configFile;
    const fileMode = fs.existsSync(file) ? fs.statSync(file).mode & 0o777 : 0o600;
    let cfg = {};
    if (fs.existsSync(file)) {
      try { cfg = JSON.parse(fs.readFileSync(file, "utf8") || "{}"); } catch { process.exit(2); }
      if (cfg === null || typeof cfg !== "object" || Array.isArray(cfg)) process.exit(2);
    }
    const servers = cfg.mcpServers;
    if (servers !== undefined && (servers === null || typeof servers !== "object" || Array.isArray(servers))) process.exit(2);
    if (servers && Object.prototype.hasOwnProperty.call(servers, "ddev")) process.exit(3);
    if (mode === "check") process.exit(0);
    cfg.mcpServers = servers || {};
    cfg.mcpServers.ddev = { command, args, env: { PATH: pathEnv } };
    const tmp = file + ".tmp-" + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + "\n", { mode: fileMode });
    fs.chmodSync(tmp, fileMode);
    fs.renameSync(tmp, file);
  ' "$@"
}

register_desktop() {
  local config_dir status=0 access flag
  config_dir="$(dirname "$DESKTOP_CONFIG")"
  if [ ! -d "$config_dir" ]; then
    if [ "$WANT_DESKTOP" = 1 ]; then
      warn "Claude Desktop not found ($config_dir does not exist); skipping"
    fi
    return 0
  fi
  if [ "$WANT_DESKTOP" != 1 ]; then
    if [ "$ASSUME_YES" = 1 ] || ! has_tty; then
      info "Claude Desktop found; run again with --desktop to register there"
      return 0
    fi
  elif [ "$ASSUME_YES" != 1 ] && ! has_tty; then
    info "no terminal: skipped Claude Desktop; run again with --desktop --yes"
    return 0
  fi
  desktop_config check "$DESKTOP_CONFIG" || status=$?
  case "$status" in
    0) ;;
    3)
      info "Claude Desktop already has an MCP server 'ddev'; left unchanged"
      return 0
      ;;
    2)
      warn "$DESKTOP_CONFIG is not valid JSON; skipping Claude Desktop"
      return 0
      ;;
    *)
      warn "could not read $DESKTOP_CONFIG; skipping Claude Desktop"
      return 0
      ;;
  esac
  if [ "$WANT_DESKTOP" != 1 ] || [ "$ASSUME_YES" != 1 ]; then
    ask_yes_no "register ddev-mcp in Claude Desktop ($DESKTOP_CONFIG, a backup is made)?" || return 0
  fi
  access="$(choose_access)"
  flag="$(access_flag "$access")"
  if [ -f "$DESKTOP_CONFIG" ]; then
    cp -p "$DESKTOP_CONFIG" "$DESKTOP_CONFIG.bak-$(timestamp)"
  fi
  if ! desktop_config write "$DESKTOP_CONFIG" "$(wrapper_path)" "$(desktop_path_env)" ${flag:+"$flag"}; then
    warn "could not update $DESKTOP_CONFIG; skipping Claude Desktop"
    return 0
  fi
  info "registered in Claude Desktop (access: $access); restart Claude Desktop to load it"
}

# --- entry points -------------------------------------------------------------------

main_install() {
  local channel before=""
  parse_args install "$@"
  refuse_root
  check_os
  check_prereqs

  if is_installed; then
    before="$(installed_version)"
    info "existing installation found: $before"
  fi
  clone_or_verify
  if [ -n "$OPT_CHANNEL" ]; then
    channel="$OPT_CHANNEL"
  else
    channel="$(load_channel)"
  fi
  sync_and_build "$channel"
  write_wrapper
  ensure_path
  if [ "$NO_REGISTER" != 1 ]; then
    register_claude_code
    register_desktop
  fi

  if [ -n "$before" ]; then
    info "version before: $before"
  fi
  info "installed: $(installed_version)"
  info "command: $(wrapper_path)"
  if [ -n "$PATH_CHANGED" ]; then
    info "open a new shell, then run: ddev-mcp --help"
  else
    info "check it with: ddev-mcp --help"
  fi
}

main_update() {
  local channel before
  parse_args update "$@"
  refuse_root
  check_os
  check_prereqs

  is_installed || die "no installation in $INSTALL_DIR; run install/install-${OS_LABEL}.sh first"
  verify_checkout
  before="$(installed_version)"
  info "installed: $before"
  if [ -n "$OPT_CHANNEL" ]; then
    channel="$OPT_CHANNEL"
  else
    channel="$(load_channel)"
  fi
  sync_and_build "$channel"
  write_wrapper
  info "version before: $before"
  info "version after:  $(installed_version)"
}
