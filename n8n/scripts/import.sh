#!/usr/bin/env sh
# Imports the workflows in n8n/workflows/ into the running n8n container,
# creates the Gemini credential from GEMINI_API_KEY (.env), and publishes the
# workflows so the webhooks start receiving events.
#   ./n8n/scripts/import.sh
# Safe to run again: workflows keep their ids, so they are updated, not duplicated.
set -eu
cd "$(dirname "$0")/../.."

# Right after `docker compose up` n8n needs a moment: wait until it is ready.
if ! docker compose exec -T n8n node -e '
  (async () => {
    for (let i = 0; i < 60; i++) {
      if (await fetch("http://127.0.0.1:5678/healthz").then((r) => r.ok, () => false)) process.exit(0);
      await new Promise((r) => setTimeout(r, 1000));
    }
    process.exit(1);
  })();
'; then
  echo "n8n is not running or not ready. Start it with: docker compose up -d n8n (logs: docker compose logs n8n)" >&2
  exit 1
fi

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

# Importing switches every workflow off, and until 00 is published again n8n
# answers 404 to every customer message. So import + publish is one command
# inside the container that keeps going if this terminal is closed or Ctrl+C is
# pressed, and one workflow that can't be published doesn't stop the others.
#
# 00 (customer messages) and 16 (the dashboard's "Test a message") hold the
# webhooks; 15, 80 and 90 are called by them, so they go first.
echo "Importing and publishing the workflows. The bot is paused until this is done (about a minute)."
failed=0
docker compose exec -T n8n sh -c '
  trap "" INT HUP TERM PIPE
  failed=0
  n8n import:workflow --separate --input=/tmp/wa-import/ || failed=1
  for id in waAutoErrors0090 waSendMessage080 waDecideMsg00015 waAiTestMsg00016 waIncomingMsg000; do
    n8n publish:workflow --id="$id" || { echo "!! Could not publish $id (see the line above)."; failed=1; }
  done
  exit "$failed"
' || failed=1

# Workflows from before the AI (10 language, 20 welcome, 30 away, 40 FAQs,
# 50 keyword rules, 70 handoff): unpublish them if an older import left them
# in n8n. Nothing calls them any more; delete them in the editor.
active="$(docker compose exec -T n8n n8n list:workflow --active=true --onlyId 2>/dev/null || true)"
for id in waCustomerIdn010 waWelcomeMsg0020 waHoursAway0030 waFaqAutomat0040 waKeywordRul0050 waHumanHandof070; do
  case "$active" in
    *"$id"*) docker compose exec -T n8n n8n unpublish:workflow --id="$id" >/dev/null 2>&1 || true ;;
  esac
done

# Ask n8n itself: an unsigned request must get 401 (the signature check of the
# workflow). 404 means the workflow is not published. A running n8n needs a few
# seconds to pick up a publish, so try for 30 s.
docker compose exec -T n8n node -e '
  const live = async (path) => {
    let status;
    for (let i = 0; i < 30; i++) {
      status = await fetch("http://127.0.0.1:5678/webhook/" + path, { method: "POST", signal: AbortSignal.timeout(5000) })
        .then((r) => r.status, (err) => err.message);
      if (status === 401) return true;
      await new Promise((r) => setTimeout(r, 1000));
    }
    console.error("!! /webhook/" + path + " is not live (answer: " + status + ").");
    return false;
  };
  Promise.all(["wa-incoming", "ai-test"].map(live)).then((ok) => process.exit(ok.every(Boolean) ? 0 : 1));
' || failed=1

if [ "$failed" -ne 0 ]; then
  echo "FAILED: something above did not work, so the bot may not answer. Lines with !! say what." >&2
  echo "Fix it and run this script again (safe to repeat)." >&2
  exit 1
fi
echo "Done. Workflows imported, published and answering. Editor: http://localhost:5678"
