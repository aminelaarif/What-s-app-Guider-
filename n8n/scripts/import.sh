#!/usr/bin/env sh
# Imports the workflows in n8n/workflows/ into the running n8n container and
# publishes them, so the webhook starts receiving events.
#   ./n8n/scripts/import.sh
# Safe to run again: workflows keep their ids, so they are updated, not duplicated.
set -eu
cd "$(dirname "$0")/../.."

docker compose exec -T n8n sh -c 'rm -rf /tmp/wa-import && mkdir -p /tmp/wa-import'
docker compose cp n8n/workflows/. n8n:/tmp/wa-import/
docker compose exec -T n8n n8n import:workflow --separate --input=/tmp/wa-import/

# Publish (activate) them. 00 (customer messages) and 16 (the dashboard's
# "Test a message") hold the webhooks; 15, 80 and 90 are called by them, so they go first.
for id in waAutoErrors0090 waSendMessage080 waDecideMsg00015 waAiTestMsg00016 waIncomingMsg000; do
  docker compose exec -T n8n n8n publish:workflow --id="$id"
done

# The workflows the AI decision replaced (10 language, 20 welcome, 30 away,
# 40 FAQs, 50 keyword rules, 70 handoff): unpublish them if an older import
# left them in n8n. Nothing calls them any more; delete them in the editor.
for id in waCustomerIdn010 waWelcomeMsg0020 waHoursAway0030 waFaqAutomat0040 waKeywordRul0050 waHumanHandof070; do
  docker compose exec -T n8n n8n unpublish:workflow --id="$id" >/dev/null 2>&1 || true
done

echo "Done. Workflows imported and published. Editor: http://localhost:5678"
