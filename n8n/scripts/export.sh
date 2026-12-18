#!/usr/bin/env sh
# Exports every workflow from the running n8n into n8n/workflows/ (one file each),
# so changes made in the editor can be committed to git.
#   ./n8n/scripts/export.sh
# Credentials are NOT exported. Check the diff before committing.
set -eu
cd "$(dirname "$0")/../.."

docker compose exec -T n8n sh -c 'rm -rf /tmp/wa-export && mkdir -p /tmp/wa-export'
docker compose exec -T n8n n8n export:workflow --all --separate --pretty --output=/tmp/wa-export/
tmp="$(mktemp -d)"
docker compose cp n8n:/tmp/wa-export/. "$tmp/"

# n8n names exports by id; rename them after the workflow name ("00 Incoming
# Message Handler" → 00-incoming-message-handler.json) to match the files in git.
for f in "$tmp"/*.json; do
  name="$(sed -n 's/^  "name": "\(.*\)",$/\1/p' "$f" | head -n 1)"
  slug="$(printf '%s' "$name" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9]\{1,\}/-/g; s/^-//; s/-$//')"
  cp "$f" "n8n/workflows/${slug:-$(basename "$f")}.json"
done
rm -rf "$tmp"
echo "Exported to n8n/workflows/. Review with: git diff n8n/workflows"
