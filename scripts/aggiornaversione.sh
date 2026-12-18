#!/usr/bin/env bash
# Release di meshcore-bbs, lanciata a mano invece del workflow GitHub.
# Versione da custom_components/meshcore_bbs/manifest.json (uguale a frontend/package.json).
# Note: la sezione di quella versione in CHANGELOG.md.
set -euo pipefail
cd "$(dirname "$0")/.."
DRY_RUN="${DRY_RUN:-0}"
if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "Ci sono modifiche non committate: committa o annulla prima della release." >&2
  exit 1
fi
git checkout -q main
git pull -q --ff-only origin main
git fetch -q --tags origin
manifest=$(grep -oP "\"version\"\s*:\s*\"\K[^\"]+" custom_components/meshcore_bbs/manifest.json | head -1)
package=$(grep -oP "\"version\"\s*:\s*\"\K[^\"]+" frontend/package.json | head -1)
if [ "$manifest" != "$package" ]; then
  echo "manifest.json ($manifest) e frontend/package.json ($package) non coincidono" >&2
  exit 1
fi
VERSION="$manifest"
if gh release view "v$VERSION" >/dev/null 2>&1; then
  echo "v$VERSION ha già la sua release"
  exit 0
fi
NOTES=$(mktemp)
awk -v v="$VERSION" '
  index($0, "## [" v "]") == 1 { on = 1; next }
  on && /^## \[/ { exit }
  on && !started && $0 == "" { next }
  on { started = 1; print }
' CHANGELOG.md > "$NOTES"
if [ ! -s "$NOTES" ]; then
  echo "Nessuna sezione in CHANGELOG.md per $VERSION" >&2
  exit 1
fi
echo "Creo la release v$VERSION"
if [ "$DRY_RUN" = 1 ]; then echo "[dry-run] gh release create v$VERSION con note di $(wc -l < "$NOTES") righe"; exit 0; fi
gh release create "v$VERSION" --target "$(git rev-parse HEAD)" --title "$VERSION" --notes-file "$NOTES"
echo "Release v$VERSION pubblicata."
