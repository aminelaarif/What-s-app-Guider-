#!/usr/bin/env sh
# Writes the platform's workflows from the running n8n back to n8n/workflows/,
# after you changed them in the n8n editor, so the change can be committed.
#   ./n8n/scripts/export.sh
# Then run the tests of the Code nodes: cd n8n && npm test
# Credentials are NOT exported. Check the diff before committing.
set -eu
cd "$(dirname "$0")/../.."

tmp="$(mktemp -d)"
docker compose exec -T n8n sh -c 'rm -rf /tmp/wa-export && mkdir -p /tmp/wa-export'
for pair in waIncomingMsg000:00-incoming-message-handler waDecideMsg00015:15-decide waAiTestMsg00016:16-test-a-message \
            waSendMessage080:80-act waAutoErrors0090:90-automation-error-handler; do
  id="${pair%%:*}"; file="${pair#*:}"
  docker compose exec -T n8n n8n export:workflow --id="$id" --pretty --output="/tmp/wa-export/$file.json" >/dev/null
done
docker compose cp n8n:/tmp/wa-export/. "$tmp/" >/dev/null
cp "$tmp"/*.json n8n/workflows/
rm -rf "$tmp"
echo "Exported to n8n/workflows/. Review with: git diff n8n/workflows"
