# M10: FAQs and keyword rules

> **Changed in the AI milestone (Dec 2026, [AI-message-analysis.md](AI-message-analysis.md)):** the backend no longer analyses messages. The decision steps described here (language guess, welcome step, away check, keyword/FAQ matching, handoff trigger) now run in n8n's workflow 15 Decide, from the settings sent inside the webhook; workflows 10/20/30/40/50/70, the backend matcher, `languageDetect.js` and the `/internal/v1/automation/match`, `/faqs`, `/welcome`, `/away`, `/customer/language` endpoints are gone. The settings pages and the backend's safety checks described here are unchanged.

**Status:** built. Tested here with unit and integration tests (250 in total), a fresh Docker build of every image, migrations on a new and on an existing database, and the full stack (fake WhatsApp provider + the real n8n 3.6.8 container). Real-phone test pending.

## Goal

The bot answers the questions customers ask every day ("prix", "9adeh", "قداش", "horaires", "parking") on its own, in the customer's language, and the business can add its own keyword rules ("promo" → this month's offer). Everything works **per WhatsApp number**: each FAQ or rule answers on every number ("All numbers") or on one number only.

## What you'll learn

- **Normalize once, compare many times.** Keywords are saved twice: as typed (shown in the dashboard) and after `normalize()` (`keywords_normalized`). Incoming messages go through the same function, so "PRIX ?", "prix" and "Prix!!", or "قَدَّاش" and "قداش", are the same word. Matching is by whole words, and Arabic keywords also match with the small prefixes written attached (و ب ال بال…): "سوم" matches "بالسوم".
- **One deterministic winner.** The matcher (`backend/src/modules/replies/matcher.js`) is a pure function, unit-tested without a database: keyword rules beat FAQs → higher priority → this number's own item before an "All numbers" one → longer matched keyword → older item. The dashboard warns when two items share a keyword at the same priority and scope.
- **Translations as rows.** An FAQ is one row (`faq_items`) with one `faq_translations` row per language (question + answer). This is also the shape the AI step will use later (`GET /internal/v1/faqs`).
- **Count what was sent, not what was matched.** The send endpoint gets `automation_ref` (the FAQ/rule id) and bumps `hit_count` only when the reply is stored the first time (an n8n retry with the same idempotency key doesn't count twice).

## How it works

```
Customer writes ─▶ backend stores message + event (flags.replies_allowed for THIS number)
                ─▶ n8n 00 ─▶ 10 language ─▶ 20 welcome ─▶ 50 keyword rules ─▶ 40 FAQs ─▶ 30 away ─▶ ack
                                                         └── POST /internal/v1/automation/match (once, reused by 40)
```

- **50 Keyword Automation** (new) asks the backend which rule or FAQ answers this text on this number, in the customer's language. If a rule wins, it sends the rule's reply (`automation_source: "keyword"`).
- **40 FAQ Automation** (new) sends the FAQ answer if an FAQ won (`automation_source: "faq"`).
- Both skip: a message that only picks a language, the message right after the language list, `#ping`, and closed/away numbers whose settings say "don't answer then".
- A new customer who asks "c'est combien ?" gets the welcome **and** the answer. While closed, the away message follows the answer (setting **Keep answering FAQs and keyword rules** on the Away messages page, per number, on by default).
- Ack results: `welcome_faq`, `keyword`, `faq_away`, `welcome_faq_away`…

## Changes by file

| Area | File | Change |
|---|---|---|
| DB | `prisma/migrations/20261220100000_faqs_keyword_rules` | `faq_items` + `faq_translations`, `keyword_rules` + `keyword_rule_replies`, `availability_profiles.replies_when_closed` |
| Backend | `src/modules/replies/matcher.js` | Keyword matching, winner order, conflicts |
| | `src/modules/replies/*` | `/faqs` and `/keyword-rules` (list `?accountId=`, create, edit, on/off, delete; owner/admin write, audit-logged), `POST /automation/test-match` |
| | `src/modules/automation/internal.routes.js` | `POST /internal/v1/automation/match`, `GET /internal/v1/faqs`, `automation_ref` on send |
| | `src/modules/automation/events.service.js`, `availability/*` | `flags.replies_allowed`; `repliesWhenClosed` setting |
| n8n | `workflows/50-…`, `40-…` (new), `00-…`, `80-…`, `scripts/import.sh` | As above; import publishes 8 workflows |
| Frontend | `pages/replies/*`, `features/replies/useReplies.js` | **FAQs**, **Keyword rules** and **Automated replies** pages, number chips, editor with one tab per language, "Test a message" |
| | `pages/availability/AwayMessagesPage.jsx`, `i18n/locales/*.json` | "Keep answering" switch; all texts in English, French, Arabic and Tunisian |
| Tests | `tests/unit/matcher.test.js`, `tests/integration/replies.test.js` | 19 new tests |

## How you'll test it

1. `docker compose up -d --build` (the API applies the migration at start), then `./n8n/scripts/import.sh` (now 8 workflows).
2. **FAQs** → *Add an FAQ*: keywords `prix, tarif, price, 9adeh, قداش, سوم`, answers in French, English and Tunisian, *Answers on: All numbers*. Save.
3. **Automated replies** → *Test a message*: try `Bonjour, quel est le prix ?`, `aslema 9adeh soum?`, `بقداش السوم`. Each shows the FAQ, the keyword found, and the answer in that language.
4. From a phone, write `c'est quoi le prix ?` to one of your numbers → you get the French answer. Write `9adeh` → you get it in the language saved for you.
5. With two numbers: add a keyword rule *Answers on: (one number)*, keyword `prix`. On that number the rule answers; on the other number the FAQ still answers. The *Test a message* number picker shows the same.
6. **Away messages**: close a number (Working hours), switch *Keep answering FAQs and keyword rules* off for it → a question gets only the away message. Switch it on → the away message, then the answer.
7. The FAQ list shows "Sent N times" per item.
8. `docker compose exec api npm test` passes.

## Not in M10

Regex keywords (left out on purpose: risk of very slow patterns). Rule actions other than a text reply (menus come in M11, handoff in M12). Remembering a question asked before the customer picked a language. Typo tolerance ("prx"); add the spellings you see as keywords, or wait for the AI step.
