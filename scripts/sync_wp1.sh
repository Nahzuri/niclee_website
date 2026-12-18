#!/usr/bin/env bash
# Sync the latest White Paper 01 web bundle from a local Google Drive sync folder
# into research/what-does-nature-want/
#
# Usage:
#   ./scripts/sync_wp1.sh "/path/to/Google Drive/01_Projects/whitepapers_2026/01_WhatNatureWants/share_review"

set -euo pipefail

SRC="${1:-}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
DEST="$SCRIPT_DIR/../research/what-does-nature-want"

if [ -z "$SRC" ] || [ ! -d "$SRC" ]; then
  echo "Usage: $0 <path-to-01_WhatNatureWants/share_review>"
  exit 1
fi

mkdir -p "$DEST"
rsync -av --delete \
  --exclude '.DS_Store' \
  --exclude 'geotiffs/' \
  --exclude 'houdini_gis_package/' \
  "$SRC/" "$DEST/"

echo "Synced White Paper 01 bundle to $DEST"
echo "Run python3 scripts/check_site.py to verify links and assets."
