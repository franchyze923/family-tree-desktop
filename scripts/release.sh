#!/bin/zsh
# Build the macOS app and publish (or update) the GitHub release for the current version.
# Usage: scripts/release.sh            builds and uploads
#        scripts/release.sh --no-build  uploads what is already in target/release/bundle
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="/opt/homebrew/opt/rustup/bin:/opt/homebrew/opt/node@24/bin:$PATH"

VERSION=$(node -p "require('./src-tauri/tauri.conf.json').version")
TAG="v$VERSION"
REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)

if [[ "${1:-}" != "--no-build" ]]; then
  echo "Building Family Tree $VERSION for macOS…"
  npm run tauri build
fi

DMG=$(ls src-tauri/target/release/bundle/dmg/*.dmg | head -1)
ARCH=$(uname -m); [[ $ARCH == arm64 ]] && NICE="Apple Silicon" || NICE="Intel"
OUT="Family-Tree-$VERSION-macOS-$NICE.dmg"; OUT=${OUT// /-}
cp "$DMG" "/tmp/$OUT"

if gh release view "$TAG" -R "$REPO" >/dev/null 2>&1; then
  echo "Release $TAG exists, replacing the $NICE disk image…"
  gh release upload "$TAG" "/tmp/$OUT" -R "$REPO" --clobber
else
  echo "Creating release $TAG…"
  git tag -f "$TAG" && git push -q origin "$TAG"
  gh release create "$TAG" "/tmp/$OUT" -R "$REPO" --title "Family Tree $VERSION" --generate-notes
fi
rm -f "/tmp/$OUT"
gh release view "$TAG" -R "$REPO" --json url -q .url
