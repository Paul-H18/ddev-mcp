#!/usr/bin/env bash
# Local smoke test for install/install-linux.sh and install/update-linux.sh.
#
# Runs both scripts in a throwaway HOME against a clone of this repository (committed state only),
# with a stub ddev, and checks: install, `ddev-mcp --help` from a new shell, update with version
# before/after, idempotency and a few refusals. Linux only; needs node, npm, git and network access
# for npm (the real npm cache is reused).
#
#   bash tests/install/smoke.sh [old-ref] [new-ref]   (defaults: HEAD~1 and HEAD)
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OLD_REF="$(git -C "$REPO_ROOT" rev-parse "${1:-HEAD~1}")"
NEW_REF="$(git -C "$REPO_ROOT" rev-parse "${2:-HEAD}")"
NPM_CACHE="$(npm config get cache)"

[ "$(uname -s)" = Linux ] || {
  echo "smoke test runs on Linux only" >&2
  exit 1
}

T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/home" "$T/stubs"

# Stub ddev: the server only needs it for real tool calls, not for --help.
printf '#!/bin/sh\necho "ddev version v0.0.0-stub"\n' >"$T/stubs/ddev"
chmod 755 "$T/stubs/ddev"

NODE_DIR="$(dirname "$(command -v node)")"
GIT_DIR="$(dirname "$(command -v git)")"
BASE_PATH="$T/stubs:$NODE_DIR:$GIT_DIR:/usr/bin:/bin"
CHECKS=0

# run <script> [args...]: run an install script in the throwaway HOME (no terminal, no claude).
run() {
  env -i HOME="$T/home" SHELL=/bin/bash PATH="$BASE_PATH" \
    npm_config_cache="$NPM_CACHE" DDEV_MCP_REPO="file://$REPO_ROOT" \
    bash "$REPO_ROOT/install/$1" "${@:2}" </dev/null
}

pass() {
  CHECKS=$((CHECKS + 1))
  echo "ok $CHECKS - $*"
}

fail() {
  echo "not ok - $*" >&2
  exit 1
}

expect_failure() {
  local description="$1"
  shift
  if "$@" >"$T/out" 2>&1; then
    cat "$T/out" >&2
    fail "$description (succeeded, expected failure)"
  fi
  pass "$description"
}

INSTALL_DIR="$T/home/.local/share/ddev-mcp"
WRAPPER="$T/home/.local/bin/ddev-mcp"
RC="$T/home/.bashrc"

echo "# install $OLD_REF"
run install-linux.sh --yes --no-register --ref "$OLD_REF" | tee "$T/install.log"
[ "$(git -C "$INSTALL_DIR" rev-parse HEAD)" = "$OLD_REF" ] || fail "installed commit is $OLD_REF"
pass "install checks out the requested commit"
[ -x "$WRAPPER" ] || fail "wrapper $WRAPPER exists"
pass "wrapper is executable"
[ "$(grep -c '^# >>> ddev-mcp >>>$' "$RC")" = 1 ] || fail "PATH block in .bashrc"
pass "PATH block added to .bashrc"

# A new interactive shell reads .bashrc and must find ddev-mcp.
env -i HOME="$T/home" SHELL=/bin/bash PATH="$BASE_PATH" TERM=dumb \
  bash -ic 'command -v ddev-mcp && ddev-mcp --help' >"$T/help.log" 2>&1 ||
  {
    cat "$T/help.log" >&2
    fail "ddev-mcp --help from a new shell"
  }
grep -q 'DDEV MCP Server' "$T/help.log" || fail "help text of the server"
pass "ddev-mcp --help runs from a new shell"

echo "# update to $NEW_REF"
run update-linux.sh --ref "$NEW_REF" | tee "$T/update.log"
[ "$(git -C "$INSTALL_DIR" rev-parse HEAD)" = "$NEW_REF" ] || fail "updated commit is $NEW_REF"
pass "update checks out the new commit"
if ! grep -q 'version before:' "$T/update.log" || ! grep -q 'version after:' "$T/update.log"; then
  fail "update shows version before and after"
fi
[ "$(grep 'version before:' "$T/update.log" | tail -n 1 | sed 's/.*(//')" != \
  "$(grep 'version after:' "$T/update.log" | sed 's/.*(//')" ] || fail "versions before and after differ"
pass "update shows different versions before and after"
[ "$(git -C "$INSTALL_DIR" config ddev-mcp.channel)" = "ref:$NEW_REF" ] || fail "channel saved"
pass "update saves the channel"

[ "$(git -C "$INSTALL_DIR" config ddev-mcp.built)" = "$NEW_REF" ] || fail "built commit recorded"
pass "update records the built commit"

echo "# rebuild after an interrupted build"
git -C "$INSTALL_DIR" config --unset ddev-mcp.built
run update-linux.sh >"$T/rebuild.log" 2>&1 || {
  cat "$T/rebuild.log" >&2
  fail "update after interrupted build"
}
! grep -q 'already up to date' "$T/rebuild.log" || fail "update rebuilds when the last build did not finish"
pass "update rebuilds when the last build did not finish"

echo "# update again (no change)"
run update-linux.sh | tee "$T/update2.log"
grep -q 'already up to date' "$T/update2.log" || fail "second update reports up to date"
pass "second update is a no-op"

echo "# install again (idempotent)"
cp "$WRAPPER" "$T/wrapper.before"
cp "$RC" "$T/rc.before"
run install-linux.sh --yes --no-register >"$T/install2.log" 2>&1 || {
  cat "$T/install2.log" >&2
  fail "second install"
}
cmp -s "$WRAPPER" "$T/wrapper.before" || fail "wrapper unchanged"
cmp -s "$RC" "$T/rc.before" || fail ".bashrc unchanged"
[ "$(git -C "$INSTALL_DIR" rev-parse HEAD)" = "$NEW_REF" ] || fail "second install keeps the saved channel"
pass "second install changes nothing"

echo "# default channel: newest vX.Y.Z tag wins (numeric order), foreign command is backed up"
git clone --quiet --bare "$REPO_ROOT" "$T/tagged.git"
git -C "$T/tagged.git" tag v1.9.0 "$OLD_REF"
git -C "$T/tagged.git" tag v1.10.0 "$NEW_REF"
git -C "$T/tagged.git" tag v2.0.0-rc1 "$OLD_REF"
mkdir -p "$T/home2/.local/bin"
printf '#!/bin/sh\necho foreign\n' >"$T/home2/.local/bin/ddev-mcp"
env -i HOME="$T/home2" SHELL=/bin/bash PATH="$BASE_PATH" \
  npm_config_cache="$NPM_CACHE" DDEV_MCP_REPO="file://$T/tagged.git" \
  bash "$REPO_ROOT/install/install-linux.sh" --yes --no-register --no-path </dev/null >"$T/auto.log" 2>&1 || {
  cat "$T/auto.log" >&2
  fail "install with default channel"
}
grep -q 'target: tag v1.10.0' "$T/auto.log" || fail "default channel picks v1.10.0"
[ "$(git -C "$T/home2/.local/share/ddev-mcp" rev-parse HEAD)" = "$NEW_REF" ] || fail "v1.10.0 checked out"
pass "default channel installs the newest vX.Y.Z tag"
ls "$T/home2/.local/bin/ddev-mcp.bak-"* >/dev/null 2>&1 || fail "foreign command backed up"
grep -q 'ddev-mcp wrapper' "$T/home2/.local/bin/ddev-mcp" || fail "wrapper written"
pass "a foreign ddev-mcp command is moved to a .bak file"
[ ! -e "$T/home2/.bashrc" ] || fail "--no-path leaves .bashrc alone"
pass "--no-path does not touch shell startup files"

echo "# refusals"
expect_failure "invalid --ref is rejected" run install-linux.sh --yes --no-register --ref -x
expect_failure "unknown option is rejected" run update-linux.sh --frobnicate
expect_failure "update rejects install-only options" run update-linux.sh --access write
expect_failure "macOS script refuses to run on Linux" run install-macos.sh --yes --no-register
echo "local change" >>"$INSTALL_DIR/README.md"
expect_failure "update refuses a checkout with local changes" run update-linux.sh
git -C "$INSTALL_DIR" checkout --quiet -- README.md
rm -rf "$T/home/other"
mkdir -p "$T/home/other"
expect_failure "update without installation fails" \
  env -i HOME="$T/home/other" SHELL=/bin/bash PATH="$BASE_PATH" bash "$REPO_ROOT/install/update-linux.sh"
# Only node and the basic tools the scripts need before the requirement check: no npm, git or ddev.
mkdir -p "$T/minimal"
for tool in node id uname dirname; do
  ln -s "$(command -v "$tool")" "$T/minimal/$tool"
done
expect_failure "missing requirements are reported" \
  env -i HOME="$T/home/other" SHELL=/bin/bash PATH="$T/minimal" DDEV_MCP_REPO="file://$REPO_ROOT" \
  "$(command -v bash)" "$REPO_ROOT/install/install-linux.sh" --yes --no-register
for word in 'missing requirements' '- git' '- ddev'; do
  grep -q -- "$word" "$T/out" || fail "requirement message contains '$word'"
done
[ ! -e "$T/home/other/.local" ] || fail "nothing written when requirements are missing"
pass "nothing is written when requirements are missing"

echo "# all $CHECKS checks passed"
