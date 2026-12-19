# Switch the WhatsApp gateway from whatsapp-web.js to Baileys

**Status:** built. Unit tests for the new provider pass, the full suite (170 tests) passes, and the gateway starts with `WA_PROVIDER=baileys`. **Still to do on your machine:** link a real phone (the QR scan can't be tested from a sandbox).

## Why

whatsapp-web.js opens a real **Chromium browser for every number** and drives the WhatsApp Web page inside it. That costs a few hundred MB per number, needs a big Docker image, `shm_size`, lock-file cleanup, and a memory watchdog.

[Baileys](https://github.com/WhiskeySockets/Baileys) speaks WhatsApp Web's protocol **directly over a WebSocket, from Node**. No browser at all:

| | whatsapp-web.js | Baileys |
|---|---|---|
| Per connected number | one Chromium, ~250–500 MB | one WebSocket, a few tens of MB |
| Start-up | 20–60 s (browser + page load) | a few seconds |
| Gateway image | + Chromium and fonts (~400 MB) | nothing extra |
| How you link a number | scan a QR code | scan a QR code (same) |
| Official? | no | no (same ban risk) |

## What changed

- **`backend/src/providers/baileys/BaileysProvider.js`** (new): the Baileys client. Same contract as the other providers (`start`, `stop`, `logout`, `sendText`, `healthCheck`, `memoryUsageMb`, events `onEvent` / `onMessage` / `onAck`), so `SessionManager`, the API, the dashboard and n8n didn't change.
  - QR flow: `INITIALIZING → QR_PENDING → AUTHENTICATING → CONNECTED`. After the scan WhatsApp closes the first connection on purpose ("restart required", code 515) and the client opens a new one by itself.
  - Disconnect codes → our statuses: **401** unlinked from the phone → `LOGGED_OUT` (or `AUTH_FAILED` if it never connected), login deleted. **440** another program opened the same login → `FAILED` / `CONNECTION_REPLACED` (no reconnect loop). Anything else (network, timeouts, server restarts) → `DISCONNECTED`, and `SessionManager` reconnects with backoff as before.
  - Ticks: Baileys' status `0..5` becomes our ack `-1..4` (it's the same list shifted by one).
  - Messages typed on the business phone are still stored as "phone" replies; our own sends are not stored twice.
  - Messages WhatsApp re-delivers after a reconnect are forwarded if they're less than 24 h old (duplicates are ignored by the API, as before).
- **`backend/src/providers/baileys/baileysNormalizer.js`** (new): turns a Baileys message into exactly the same shape as `messageNormalizer.js`. The message id is WhatsApp's own id (`key.id`), which is also what quotes point at.
- **Login files:** `WA_AUTH_DIR/baileys-<accountId>/auth.db`, a small SQLite file (Node's built-in `node:sqlite`, no new native module). Recommended by Baileys over its older one-file-per-key format. A login that was never linked (QR not scanned) is deleted when the client stops.
- **`authStore.js` / `SessionManager.js`:** session folders now have a prefix per provider (`session-` for whatsapp-web.js, `baileys-` for Baileys). The provider tells `SessionManager` which one to use.
- **`WA_PROVIDER`** now accepts `baileys` (the new default), `wwebjs` (the old way, still works) and `fake`. whatsapp-web.js is only loaded when `WA_PROVIDER=wwebjs`.
- **Docker:** the gateway image no longer installs Chromium. To go back to whatsapp-web.js set `WA_PROVIDER=wwebjs` and `WA_INSTALL_CHROMIUM=true` in `.env`, then rebuild.
- **Memory watchdog:** all numbers now share the gateway's one Node process, so there's no per-number process to measure. `memoryUsageMb()` returns `null` and the watchdog only checks that each number's connection is open (Baileys also pings WhatsApp every 30 s and closes a dead connection itself).
- **Not changed on purpose:** the database still says `provider = 'wwebjs'` for these accounts. It means "linked by QR code (unofficial)", whichever library is used; the Cloud API will get its own value later. The `wwebjs_version` column now holds `baileys 7.2.4`.

## Upgrading your machine

```bash
git pull
docker compose up -d --build wa-gateway
```

Old whatsapp-web.js logins (`session-<id>` folders) can't be read by Baileys. Each number that was connected needs a new QR code: click **Connect** and scan the QR code once more. The old folders are left untouched, so you can switch back with `WA_PROVIDER=wwebjs` if you need to.

## Test it with a real phone

1. Rebuild the gateway (above) and open the dashboard → WhatsApp → **Connect**.
2. The QR appears within a few seconds (it took 20–60 s with Chromium). Scan it from **WhatsApp → Linked devices**. A new linked device appears on the phone.
3. The number turns **Connected**. `docker stats` should show the gateway around 100–200 MB instead of 1 GB+.
4. Send `#ping` from another phone: the message appears in the inbox and the M7 workflow answers "pong ✅" with ticks updating.
5. Send a photo and a voice note: they appear in the thread.
6. `docker compose restart wa-gateway`: the number reconnects by itself, with no QR.
7. Remove the device from the phone's Linked devices: the number shows **Logged out**.

## Things to know

- Baileys is unofficial, like whatsapp-web.js: the same small risk of a ban applies. Keep messages to customers who wrote first.
- Baileys moves fast. Use **7.2.2 or later** (earlier 7.1.x–7.2.1 releases have a security advisory). This project pins **7.2.4**.
- Possible follow-up: Baileys can also link a number with an **8-character pairing code** instead of a QR (handy on a phone, where you can't scan your own screen).
