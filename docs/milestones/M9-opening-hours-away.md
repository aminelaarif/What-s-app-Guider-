# M9: Opening hours, holidays and away messages

> **Changed in the AI milestone (Dec 2026, [AI-message-analysis.md](AI-message-analysis.md)):** the backend no longer analyses messages. The decision steps described here (language guess, welcome step, away check, keyword/FAQ matching, handoff trigger) now run in n8n's workflow 15 Decide, from the settings sent inside the webhook; workflows 10/20/30/40/50/70, the backend matcher, `languageDetect.js` and the `/internal/v1/automation/match`, `/faqs`, `/welcome`, `/away`, `/customer/language` endpoints are gone. The settings pages and the backend's safety checks described here are unchanged.

**Status:** built. Tested here with unit and integration tests, a fresh Docker build of every image, and the full stack (fake WhatsApp provider + the real n8n 3.6.8 container). Real-phone test pending.

## Goal

The business says when it is open (per day, with lunch breaks and evenings past midnight), which days it closes (holidays, Ramadan hours, vacations), and what to reply when a customer writes while it is closed or "away". Every setting works **per WhatsApp number**: a number follows the business's shared settings ("All numbers") or has its own.

## What you'll learn

- **Timezones are a conversion problem, not a storage problem.** Hours are stored as wall-clock times ("09:00") and the business has a timezone. To answer "open now?", the calculator turns each opening range into real UTC instants with `Intl` (which knows the DST rules), merges ranges that touch, and checks where "now" falls. No library needed. See `backend/src/modules/availability/hours.calc.js`.
- **Shared defaults with per-item overrides.** One `availability_profiles` row per scope: `whatsapp_account_id IS NULL` is the shared profile, otherwise it belongs to one number. Hours, holidays and away texts hang off the profile, so "go back to the shared settings" is a single `DELETE` (the children cascade). "Use its own settings" copies the shared profile first, so the number starts from what it was already doing.
- **The same "claim" trick as M8.** An away message must go out at most once per conversation per interval, even when two messages arrive at once. The send endpoint runs `UPDATE conversations SET last_away_sent_at = now() WHERE … AND (last_away_sent_at IS NULL OR last_away_sent_at <= now() - interval)` in the same transaction as the message. The loser gets `409 AWAY_ALREADY_SENT`, which workflow 80 treats as "nothing to do".

## How it works

```
Customer writes ─▶ backend stores the message + event
                    hours = status of THIS number (own settings or shared ones):
                            state open | closed | holiday | away | always_open, closes_at, next_open_at
                    flags.away_allowed = closed or manual away, a text exists, none sent in the interval
                 ─▶ n8n 00 ─▶ 10 language ─▶ 20 welcome ─▶ 30 away ─▶ decide ─▶ ack
```

**30 Business Hours / Away** (new): when `flags.away_allowed`, asks `GET /internal/v1/away?language=` for the text (customer's language → business default → any text that is on, with placeholders filled) and sends it through 80 with `automation_source: "away"`. It waits while the language list (M8) is unanswered, so a new customer first picks a language, then gets the welcome **and** the away message in that language.

**00 decides** as before; when 30 sent the away message the ack result is `away`, or `welcome_away`, `language_away`, `test_away` when something else was sent too.

**Two kinds of away message**, each written per language:
- *Outside opening hours* (`out_of_hours`): the number is closed or on a holiday. `{{opens_at}}` becomes "demain à 09:00", "lundi à 09:00", "غدوة على 09:00"…
- *While you're away* (`manual_away`): the "I'm away" switch is on (until a time, or until switched off), even during opening hours. `{{away_until}}` becomes the end time.

`{{customer_name}}` and `{{business_name}}` work as in welcome messages.

**Rules of the calculator**
- Opening hours switched off = always open (nothing changes for businesses that don't set hours).
- Several ranges per day (max 4, no overlaps). `closes <= opens` = past midnight: Saturday 18:00–02:00 keeps Sunday 01:30 open.
- A holiday covers one or several days: closed all day, or special hours replacing that day's hours.
- Opening time inclusive, closing time exclusive. Next opening is searched two weeks ahead.

## Changes by file

| Area | File | Change |
|---|---|---|
| DB | `prisma/migrations/20261220000000_opening_hours_away` | `availability_profiles` (one shared + one per number), `business_hours`, `business_holidays`, `away_messages` |
| Backend | `src/modules/availability/hours.calc.js` | Open/closed calculator, DST-safe local→UTC conversion, "demain à 09:00" formatting |
| | `src/modules/availability/*` | `GET /availability[?accountId]`, `GET /availability/numbers`, `PUT /availability/hours`, `PUT /availability/away`, `POST/DELETE /availability/own?accountId` (writes: owner/admin, audit-logged) |
| | `src/modules/automation/events.service.js` | `hours` block in every event; `flags.is_open_now`, `away_kind`, `away_allowed`, `away_skip_reason` |
| | `src/modules/automation/internal.routes.js` | `GET /internal/v1/away`; `automation_source: "away"` claims the conversation's away slot |
| | `src/modules/messaging/outbound.service.js` | `claimAwayMinutes` → `409 AWAY_ALREADY_SENT` |
| | `src/lib/template.js` | Shared placeholder filling (welcome uses it too) |
| n8n | `workflows/30-business-hours-away.json` (new), `00-…`, `80-…`, `scripts/import.sh` | As described above; import publishes 6 workflows |
| Frontend | `pages/availability/WorkingHoursPage.jsx`, `AwayMessagesPage.jsx`, `AvailabilityScope.jsx`, `features/availability/useAvailability.js` | Two pages. The top-bar number picker chooses what you edit: "All numbers" = shared settings + every number's live status; a number = its settings, with "Use its own settings" / "Use the shared settings" |
| | `i18n/locales/*.json` | All texts in English, French, Arabic and Tunisian |
| Tests | `tests/unit/hoursCalc.test.js`, `tests/integration/availability.test.js` | 25 new tests (231 in total), incl. Europe/Paris DST days |

**One status (24 Dec 2026).** Each number is in one of three states: *open* (automatic), *away because it is closed* (automatic, outside the hours or on a holiday), or *away by you* ("I'm away"). "I'm away" pauses the hours without deleting them: the webhook then says `is_open: false`, `closes_at: null`, and `next_open_at` is when the business is really back (null without an end). It ends at the next opening time, at a chosen date, or when it is switched off. With only one of the two away messages written, it is used for both cases.

**The bot keeps answering while away (24 Dec 2026).** With *Keep answering while away* and the AI on, the away message goes out **before** the answer and ends with a line saying nobody from the team can answer now and that this is the automatic assistant (`settings.away.assistant_note`, added by workflow 15). A plain "Hello" gets only that message, which then asks what they need; when an answer or an order question follows, the line has no question (`assistant_note_answering`). Gemini is told the team is away and when it is back (`settings.hours.back_at`). A customer who asks for a person gets the away message, then a confirmation with the return time instead of "shortly" (unless the business wrote its own handoff text).

**One number left.** With a single number there is no number picker, but that number can still have its own settings from when there were several. The settings pages (hours, away, handoff, AI) then edit the number's own settings, because those are the ones the bot uses; without its own, they edit the shared ones. See `frontend/src/features/whatsapp/useScopedSettings.js`.

## How you'll test it

1. `docker compose up -d --build` (the API applies the migration at start), then `./n8n/scripts/import.sh` (now 6 workflows).
2. **Working hours** with "All numbers" picked in the top bar: switch on opening hours, set a week that is closed right now (or add today as a holiday), save. The "Your numbers right now" card shows every number as *Closed · opens …*.
3. **Away messages**: write an *Outside opening hours* text (press *Use an example*), keep the interval at 4 hours, save. The preview shows the real next opening time.
4. From a phone, write to one of your numbers → you get the away message. Write again → nothing more for 4 hours.
5. Pick one number in the top bar, press **Use its own settings**, switch its opening hours off, save. Messages to that number get no away message; the other numbers still do. **Use the shared settings** puts it back.
6. Switch **I'm away** on for one number with an end time and a *While you're away* text: that number answers with it even during opening hours, until the end time.
7. To test step 4 again sooner: `docker compose exec postgres psql -U <POSTGRES_USER> <POSTGRES_DB> -c "update conversations set last_away_sent_at = null;"`
8. `docker compose exec api npm test` passes.

## Not in M9

What happens after the away message: today nothing else is sent (FAQs, keywords and menus come in M10–M11, and whether they still answer while closed becomes a setting then). A quick "I'm away" switch in the top bar. Picking the "I'm away" end time in the business's timezone (the dashboard uses your computer's time).
