#!/bin/bash
# Builds bsv-copy-helper (electron/walletCopy/helper/main.swift), Copy to phone's macOS listener
# (Network.framework, so iPhones can reach it over AWDL too). Universal: Apple silicon and Intel.
# Output: build/bin/bsv-copy-helper (shipped via extraResources; dev runs find it there too).
set -euo pipefail
[ "$(uname)" = "Darwin" ] || { echo "bsv-copy-helper: macOS only, skipped"; exit 0; }
cd "$(dirname "$0")/.."
mkdir -p build/bin
scratch=$(mktemp -d "${TMPDIR:-/tmp}/bsv-copy-helper.XXXXXXXX")
trap 'rm -f "$scratch/arm64" "$scratch/x86_64"; rmdir "$scratch"' EXIT
for arch in arm64 x86_64; do
  swiftc -O -target "$arch-apple-macos11" electron/walletCopy/helper/main.swift -o "$scratch/$arch"
done
lipo -create "$scratch/arm64" "$scratch/x86_64" -output build/bin/bsv-copy-helper
for arch in arm64 x86_64; do
  lipo build/bin/bsv-copy-helper -verify_arch "$arch"
done
echo "built build/bin/bsv-copy-helper"
