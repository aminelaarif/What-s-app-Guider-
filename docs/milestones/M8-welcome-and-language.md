# M8: Welcome messages and the customer's language

> **Changed in the AI milestone (Dec 2026, [AI-message-analysis.md](AI-message-analysis.md)):** the backend no longer analyses messages. The decision steps described here (language guess, welcome step, away check, keyword/FAQ matching, handoff trigger) now run in n8n's workflow 15 Decide, from the settings sent inside the webhook; workflows 10/20/30/40/50/70, the backend matcher, `languageDetect.js` and the `/internal/v1/automation/match`, `/faqs`, `/welcome`, `/away`, `/customer/language` endpoints are gone. The settings pages and the backend's safety checks described here are unchanged.

**Status:** built. Tested here with the fake WhatsApp provider and the real n8n 3.6.8 container. Real-phone test pending.

## Goal

A customer who writes to one of the business's numbers for the first time first gets a **numbered list of the business's languages**, answers with a number, then gets **one** welcome message **in that language**. The business writes the welcome in each language it uses, on a new **Welcome messages** page. A customer can also change the language the bot answers in by sending its name ("français", "english", "tounsi").

## What you'll learn

- **Deciding in the backend, acting in n8n.** The backend computes facts that need the database or careful rules (`needs_welcome`, a language guess). n8n only applies the order of steps. Rules in the backend can be unit-tested; rules hidden in n8n nodes can't.
- **"Exactly once" with two writers.** Two quick first messages create two events, and both say "needs welcome". The send endpoint claims the welcome with one SQL `UPDATE … WHERE welcomed_at IS NULL` in the same transaction as the message. Only one can win; the other gets `409 ALREADY_WELCOMED`, which workflow 80 treats as "nothing to do".
- **Sub-workflows in n8n.** 00 calls 10 and 20 with *Execute Workflow*. A sub-workflow returns the output of the **last node that ran**, so every branch must end in a node (a branch that ends at an IF returns nothing and silently stops the caller: that bug happened while building this).

## How it works

```
Customer writes ─▶ backend stores the message + event (M7 outbox)
                    flags.needs_welcome     = never welcomed on this number AND a welcome text is switched on
                    message.detected_language = guess from the words (or null)
                    message.language_request  = the message IS a language name (or null)
                    message.language_choice   = the answer to the language list ("2" → 2nd language) (or null)
                    flags.welcome_step        = 'none' | 'ask_language' | 'welcome'
                 ─▶ n8n 00 ─▶ guard ─▶ 10 Customer Identification ─▶ 20 Welcome ─▶ decide ─▶ ack
```

**10 Customer Identification** picks the reply language in this order: the language the customer asks for → the language already saved for them → the guess → the business default. A choice is always saved; a guess is saved only if nothing is saved yet (`only_if_empty`), so a guess never overrides a choice.

**The language list (asked by Amine).** When the business has a welcome switched on in 2 or more languages (and "Ask for the language first" is on, the default), a new customer's first message gets:

```
👋 Padel Club Lac 2
عسلامة · Bonjour
اختار اللغة · Choisissez votre langue
1️⃣ تونسي
2️⃣ Français
```

`POST /internal/v1/language-menu` builds this text and remembers in `conversations.automation_state` that we're waiting for an answer (`{ awaiting: "language_choice", options, ask_count }`). The next message's event then carries `message.language_choice`: "2", "٢", "2️⃣" or "français" all work. A clear answer → the language is saved and the welcome goes out in it. An unclear answer → the list is sent once more ("Reply with the number"); after that the welcome goes out in the guessed or default language, so nobody gets stuck. A customer who names a language or already has one saved skips the list. Sending the welcome clears the waiting state. Two quick first messages get one list (`already_asked`).

**20 Welcome** follows `flags.welcome_step`: `ask_language` sends the list, `welcome` sends the welcome. It asks `GET /internal/v1/welcome?language=` for the text (customer's language → business default → any text that is on), with `{{customer_name}}` and `{{business_name}}` filled in, and sends it through 80 with `automation_source: "welcome"`.

**00 decides** what else to send: nothing after the list or a welcome; a short confirmation ("C’est noté, je vous répondrai en français…") when the message was only a language choice; "pong ✅" for `#ping`. The event's ack says which: `language_menu`, `welcome`, `language`, `test` or `ignored`.

### Who gets a welcome
- Once per customer **per WhatsApp number** (each number has its own customers since PR 5).
- **Not** customers who wrote before M8: the migration marks them as welcomed, so switching welcomes on doesn't greet old customers.
- **Not** a customer the business wrote to first (from the phone): they're created already welcomed.
- Nothing if every welcome text is off, or automation is off for the business.

### Language guessing
`backend/src/lib/languageDetect.js`: word lists and simple signals, no library. Arabic letters → Arabic (Tunisian if the business uses it); Latin words with 3/5/7/9 inside or common Derja words → Tunisian Arabizi; otherwise French vs English word hits. A tie or no hits → `null` (then the saved language or the default is used). A wrong guess is worse than none.

## Changes by file

| Area | File | Change |
|---|---|---|
| DB | `prisma/migrations/20261219100000_welcome_messages` | `welcome_messages` (one per business and language), a check on `customers.language`, old customers marked as welcomed |
| | `prisma/migrations/20261219110000_welcome_ask_language` | `businesses.welcome_ask_language` (default on) |
| Backend | `src/lib/languageDetect.js` | `detectLanguage()`, `languageRequest()`, `parseLanguageChoice()` |
| | `src/modules/welcome/*` | `GET/PUT /businesses/:id/welcome-messages` (read: all members, write: owner/admin, audit-logged), placeholder filling and template choice |
| | `src/modules/automation/events.service.js` | `flags.needs_welcome`, `message.detected_language`, `message.language_request` |
| | `src/modules/automation/internal.routes.js` | `GET /internal/v1/welcome`, `POST /internal/v1/language-menu`, `POST /internal/v1/customer/language`; welcome sends claim the customer |
| | `src/modules/messaging/outbound.service.js` | `claimWelcome`: mark + send in one transaction, `409 ALREADY_WELCOMED` |
| | `src/modules/messaging/customers.repository.js` | Customer created by a business message starts as welcomed |
| | `src/modules/automation/botTexts.js` | The language list and the language confirmation, in 4 languages |
| n8n | `workflows/10-…`, `20-…` (new), `00-…`, `80-…` | As described above; `import.sh` imports and publishes all five |
| Frontend | `pages/welcome/WelcomeMessagesPage.jsx`, `features/welcome/useWelcomeMessages.js` | "Ask for the language first" switch with a preview of the list; one card per language: on/off, text, placeholder buttons, example, live WhatsApp-style preview |
| | `Thread.jsx`, `MessageBubble.jsx` | "replies in Français" in the thread header; bot messages labelled *Automation · Welcome* / *Language* |
| | `i18n/locales/*.json` | All texts in English, French, Arabic and Tunisian |
| Tests | `tests/unit/languageDetect.test.js`, `tests/unit/welcome.test.js`, `tests/integration/welcome.test.js` | 32 new tests (206 in total) |

## How you'll test it

1. `docker compose up -d --build`, then `./n8n/scripts/import.sh` (now imports 5 workflows).
2. **Settings:** enable the languages you want (e.g. Tunisian, French).
3. **Welcome messages:** write a text per language (or press *Use an example*), keep them on, save. The preview shows what a customer named Sami would get.
4. From a phone that **never wrote** to the number, send "Aslema" → the language list arrives. Answer "2" → the welcome in the 2nd language. Send another message → no second welcome, and the thread header shows *replies in Français*.
5. Later, send "tounsi" → "باهي، من توّا نجاوبك بالتونسي." and replies switch to Tunisian.
6. Turn "Ask for the language first" off and try with another new phone: the welcome comes straight away, in the language guessed from the message.
7. Your own test phone has probably written before, so it counts as welcomed. To test again with it:
   `docker compose exec postgres psql -U postgres wa_platform -c "update customers set welcomed_at = null, language = null where phone_number = '+216XXXXXXXX'; update conversations set automation_state = '{}';"`
8. `docker compose exec api npm test` passes.

## Not in M8

A different welcome per WhatsApp number (the texts are per business for now). Changing a customer's language from the dashboard (comes with the Customers page). Showing the main menu after the welcome (`send_menu_after`, with menus in M11).
