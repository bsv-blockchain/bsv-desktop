#!/bin/bash
# Local ad hoc arm64 application, no installer, keychain signing or updates.
set -euo pipefail
umask 077
: "${WALLET_WORK:?private workspace required}" "${STUDIO:?HTTPS origin required}" "${ELECTRON_ZIP:?matching local Electron ZIP required}"
[[ $OSTYPE == darwin* && $(uname -m) == arm64 && -f "$ELECTRON_ZIP" && "$WALLET_WORK" = /* ]]
root=$(git rev-parse --show-toplevel)
cd "$root"
test -d node_modules
[[ $ELECTRON_ZIP = /* ]]
zipName="electron-v$(node -p 'require("electron/package.json").version')-darwin-arm64.zip"
test "$(basename "$ELECTRON_ZIP")" = "$zipName"
expected=$(node -p 'require("./node_modules/electron/checksums.json")[process.argv[1]]' "$zipName")
test "$(shasum -a 256 "$ELECTRON_ZIP" | cut -d' ' -f1)" = "$expected"
test -f "$WALLET_WORK/profile/boot-config.json"
test -f "$WALLET_WORK/profile/vault.dat"
mkdir "$WALLET_WORK/app"
git archive HEAD | tar -x -C "$WALLET_WORK/app"
cd "$WALLET_WORK/app"
# electron-builder resolves transitive dependencies relative to this project.
# A symlink out to the source checkout silently drops required main-process
# modules from the ASAR. APFS clones keep the native Electron ABI intact.
cp -cR "$root/node_modules" node_modules
mkdir -p "$WALLET_WORK/tmp"
export TMPDIR="$WALLET_WORK/tmp" npm_config_offline=true npm_config_audit=false npm_config_fund=false
export VITE_COLOR_TTN=1 VITE_EPIC_TTN=1 VITE_EPIC_LOCAL=0 CSC_IDENTITY_AUTO_DISCOVERY=false
node qa/ttn/prepare.mjs
npm run build
node_modules/.bin/electron-builder --mac dir --arm64 --publish never --config.electronDist="$ELECTRON_ZIP"
bundle="release/mac-arm64/BSV Desktop TTN.app"
node qa/ttn/check-archive.mjs "$bundle/Contents/Resources/app.asar"
codesign --force --deep --sign - "$bundle"
codesign --verify --deep --strict "$bundle"
touch "$WALLET_WORK/ttn-profile-ready"
