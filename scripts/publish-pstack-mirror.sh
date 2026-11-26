#!/usr/bin/env bash
# Publish the skills/ folder of the private FasalZein/pi-pstack to the public FasalZein/pstack-skills.
# Only skills/ and vendor/pstack/LICENSE (as LICENSE) leave pi-pstack; the rest of it (trials/ holds
# client data) is never copied. The mirror keeps its own README.md. Pushes only when the tree changed.
# Needs git and an authenticated gh with read access to pi-pstack and push access to pstack-skills.
# PSTACK_SOURCE_URL and PSTACK_MIRROR_PUSH_URL replace the two repository URLs (for a dry run); set
# both or neither, so a dry run can never push to the real mirror or clone the real source into a test.
# Before it commits, the copied tree must pass the secret scan, the private-name check, and hold no
# symlink; any hit aborts without a push.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -n "${PSTACK_SOURCE_URL:-}" && -z "${PSTACK_MIRROR_PUSH_URL:-}" ]] || [[ -z "${PSTACK_SOURCE_URL:-}" && -n "${PSTACK_MIRROR_PUSH_URL:-}" ]]; then
  echo "publish-pstack-mirror: set both PSTACK_SOURCE_URL and PSTACK_MIRROR_PUSH_URL, or neither" >&2
  exit 2
fi

SOURCE_REPO="FasalZein/pi-pstack"
MIRROR_REPO="FasalZein/pstack-skills"

command -v gh >/dev/null || { echo "publish-pstack-mirror: gh is required" >&2; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "publish-pstack-mirror: gh is not logged in" >&2; exit 1; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if [[ -n "${PSTACK_SOURCE_URL:-}" ]]; then
  git clone --quiet --depth 1 "$PSTACK_SOURCE_URL" "$work/source"
else
  gh repo clone "$SOURCE_REPO" "$work/source" -- --quiet --depth 1
fi
if [[ -n "${PSTACK_MIRROR_PUSH_URL:-}" ]]; then
  git clone --quiet "$PSTACK_MIRROR_PUSH_URL" "$work/mirror"
else
  gh repo clone "$MIRROR_REPO" "$work/mirror" -- --quiet
fi

for required in skills vendor/pstack/LICENSE; do
  [[ -e "$work/source/$required" ]] || { echo "publish-pstack-mirror: $SOURCE_REPO has no $required" >&2; exit 1; }
done
short="$(git -C "$work/source" rev-parse --short HEAD)"

# Replace everything in the mirror except .git and README.md with the two allowed paths.
find "$work/mirror" -mindepth 1 -maxdepth 1 ! -name .git ! -name README.md -exec rm -rf {} +
cp -R "$work/source/skills" "$work/mirror/skills"
cp "$work/source/vendor/pstack/LICENSE" "$work/mirror/LICENSE"

# Abort on anything that must not become public.
if links="$(find "$work/mirror" -path "$work/mirror/.git" -prune -o -type l -print)" && [[ -n "$links" ]]; then
  echo "publish-pstack-mirror: the copied tree holds symlinks; nothing was pushed:" >&2
  printf '%s\n' "$links" >&2
  exit 1
fi
python3 "$SCRIPT_DIR/scan-secrets.py" "$work/mirror" >&2 || {
  echo "publish-pstack-mirror: the secret scan failed on the copied tree; nothing was pushed" >&2
  exit 1
}
python3 "$SCRIPT_DIR/private_names.py" "$work/mirror/skills" "$work/mirror/LICENSE" >&2 || {
  echo "publish-pstack-mirror: the copied tree names a private project; nothing was pushed" >&2
  exit 1
}

git -C "$work/mirror" add -A
if git -C "$work/mirror" diff --cached --quiet; then
  echo "publish-pstack-mirror: $MIRROR_REPO already matches $SOURCE_REPO $short; nothing to push."
  exit 0
fi
git -C "$work/mirror" commit --quiet -m "Mirror skills from pi-pstack $short"
git -C "$work/mirror" push --quiet origin HEAD
echo "publish-pstack-mirror: pushed $(git -C "$work/mirror" rev-parse HEAD) to $MIRROR_REPO. Run ./scripts/sync-from-live.sh next."
