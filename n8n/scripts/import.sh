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

# Publish (activate) them. 00 holds the webhook; 10, 20, 30, 40, 50, 70, 80 and 90 are
# called by it, so they go first.
for id in waAutoErrors0090 waSendMessage080 waCustomerIdn010 waWelcomeMsg0020 waHoursAway0030 waFaqAutomat0040 waKeywordRul0050 waHumanHandof070 waIncomingMsg000; do
  docker compose exec -T n8n n8n publish:workflow --id="$id"
done

echo "Done. Workflows imported and published. Editor: http://localhost:5678"
