#!/bin/bash
# Builds bsv-copy-helper (electron/walletCopy/helper/main.swift), Copy to phone's macOS listener
# (Network.framework, so iPhones can reach it over AWDL too). Universal: Apple silicon and Intel.
# Output: build/bin/bsv-copy-helper (shipped via extraResources; dev runs find it there too).
set -euo pipefail
[ "$(uname)" = "Darwin" ] || { echo "bsv-copy-helper: macOS only, skipped"; exit 0; }
cd "$(dirname "$0")/.."
mkdir -p build/bin /tmp/bsv-copy-helper
swiftc -O -target arm64-apple-macos11 electron/walletCopy/helper/main.swift -o /tmp/bsv-copy-helper/arm64
swiftc -O -target x86_64-apple-macos11 electron/walletCopy/helper/main.swift -o /tmp/bsv-copy-helper/x86_64
lipo -create /tmp/bsv-copy-helper/arm64 /tmp/bsv-copy-helper/x86_64 -output build/bin/bsv-copy-helper
echo "built build/bin/bsv-copy-helper"
