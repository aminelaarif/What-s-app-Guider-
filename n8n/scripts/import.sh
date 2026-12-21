#!/usr/bin/env sh
# Imports the workflows in n8n/workflows/ into the running n8n container,
# creates the Gemini credential from GEMINI_API_KEY (.env), and publishes the
# workflows so the webhooks start receiving events.
#   ./n8n/scripts/import.sh
# Safe to run again: workflows keep their ids, so they are updated, not duplicated.
set -eu
cd "$(dirname "$0")/../.."

# The Gemini node (workflow 15) uses the n8n credential "Google Gemini (from .env)".
# It is made from the GEMINI_API_KEY that docker compose gives n8n, so the key
# lives in one place (.env). Without a key in .env, a credential you created
# yourself in n8n under that name is kept as it is.
key="$(docker compose exec -T n8n printenv GEMINI_API_KEY 2>/dev/null || true)"
host="$(docker compose exec -T n8n printenv GEMINI_BASE_URL 2>/dev/null || true)"
host="${host:-https://generativelanguage.googleapis.com}"
if [ -n "$key" ]; then
  docker compose exec -T -e KEY="$key" -e HOST="$host" n8n sh -c '
    node -e "
      const c = [{ id: \"waGeminiCred0001\", name: \"Google Gemini (from .env)\", type: \"googlePalmApi\",
                   data: { host: process.env.HOST, apiKey: process.env.KEY } }];
      require(\"fs\").writeFileSync(\"/tmp/wa-gemini-credential.json\", JSON.stringify(c));
    " && n8n import:credentials --input=/tmp/wa-gemini-credential.json; rm -f /tmp/wa-gemini-credential.json'
  echo "Gemini credential updated from GEMINI_API_KEY."
elif ! docker compose exec -T n8n n8n export:credentials --id=waGeminiCred0001 --output=/tmp/wa-check.json >/dev/null 2>&1; then
  # No key anywhere yet: a placeholder, so the workflow can be published. Every
  # message then uses the keyword fallback until you set the key.
  docker compose exec -T n8n sh -c '
    node -e "
      const c = [{ id: \"waGeminiCred0001\", name: \"Google Gemini (from .env)\", type: \"googlePalmApi\",
                   data: { host: \"https://generativelanguage.googleapis.com\", apiKey: \"set-GEMINI_API_KEY-in-.env\" } }];
      require(\"fs\").writeFileSync(\"/tmp/wa-gemini-credential.json\", JSON.stringify(c));
    " && n8n import:credentials --input=/tmp/wa-gemini-credential.json; rm -f /tmp/wa-gemini-credential.json'
  echo "No GEMINI_API_KEY in .env: the bot answers with keywords until you add it and run this script again."
fi

docker compose exec -T n8n sh -c 'rm -rf /tmp/wa-import && mkdir -p /tmp/wa-import'
docker compose cp n8n/workflows/. n8n:/tmp/wa-import/
docker compose exec -T n8n n8n import:workflow --separate --input=/tmp/wa-import/

# Publish (activate) them. 00 (customer messages) and 16 (the dashboard's
# "Test a message") hold the webhooks; 15, 80 and 90 are called by them, so they go first.
for id in waAutoErrors0090 waSendMessage080 waDecideMsg00015 waAiTestMsg00016 waIncomingMsg000; do
  docker compose exec -T n8n n8n publish:workflow --id="$id"
done

# Workflows from before the AI (10 language, 20 welcome, 30 away, 40 FAQs,
# 50 keyword rules, 70 handoff): unpublish them if an older import left them
# in n8n. Nothing calls them any more; delete them in the editor.
for id in waCustomerIdn010 waWelcomeMsg0020 waHoursAway0030 waFaqAutomat0040 waKeywordRul0050 waHumanHandof070; do
  docker compose exec -T n8n n8n unpublish:workflow --id="$id" >/dev/null 2>&1 || true
done

echo "Done. Workflows imported and published. Editor: http://localhost:5678"
