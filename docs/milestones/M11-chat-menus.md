# M11: chat menus

**Status:** built. Tested with unit and integration tests, a fresh Docker build of every image, the migrations on a database at the previous version, and the full stack (fake WhatsApp provider, the real n8n container, a stand-in for the Gemini API) with two numbers. Real Gemini and real-phone tests pending.

## Goal

A business writes a numbered list, and customers walk through it by answering 1, 2, 3… **Off by default**, per WhatsApp number: a shared menu for all numbers, or a number's own.

```
Bonjour Sami, comment pouvons-nous vous aider ?
1️⃣ Horaires
2️⃣ Tarifs
3️⃣ Le club
4️⃣ Parler à une personne

Répondez avec le numéro.
```

## How it works

- **An option** sends a text, sends an FAQ's answer, opens another list, starts an order, or calls a person. Up to 9 options in a list, 3 levels deep. When Orders is off on the number, "starts an order" hands the chat to the team.
- **The menu is sent** when the customer writes one of its words, says hello (also after the welcome message), or writes something the bot has no answer to. The last two can be switched off.
- **A number, or an option's exact name**, right after the menu is answered at once, without Gemini. `0` goes back to the main menu.
- **A number can also answer a question** ("for how many people?"). So when something other than the menu was sent last, Gemini reads the number with the conversation.
- **In their own words** ("what are your hours?"): Gemini answers as usual, or picks the option. It may use the options' texts as facts.
- **Three messages in a row the bot can't place:** a person takes over (or, if that is switched off, the bot stops repeating the menu).
- **The backend remembers what each customer sees** (24 hours). If the menu is edited meanwhile, "2" is still the second option they saw.
- An option whose FAQ was deleted or switched off is not shown.
- Texts are per language: the customer's, else the business's default, else any. The menu page shows a dot on a language with missing texts.
- **Spam protection counts menu answers like any message.** With its default limit, more than 10 messages in a minute pause the bot for that customer.

## Privacy

Names in the menu's texts (`{{customer_name}}`) are replaced with `(customer)` before Gemini reads them, as in the message history. This now also covers FAQ answers, the WhatsApp name, and earlier names of a renamed customer.

## Not in this version

A keyword rule that opens a menu, WhatsApp buttons (they don't work reliably on non-official clients), statistics per option.

## Changes by area

| Area | File | Change |
|---|---|---|
| DB | `prisma/migrations/20261225100000_chat_menus` | `chat_menus` |
| Backend | `src/modules/menus/*` | The menu per number, its text, sending it |
| | `automation/decisionSettings.js`, `internal.routes.js` | `settings.menu`; `POST /internal/v1/menu/show` |
| n8n | `00`, `15`, `80` | Menu choices, action `menu_show`, answers with source `menu` |
| Frontend | `pages/menus/*`, `features/menus/*` | The editor and the preview |
| Tests | `backend/tests/integration/menus.test.js`, `n8n/tests/decide.test.js` | |

## Check it locally

1. `git pull`, `docker compose up -d --build`, then `./n8n/scripts/import.sh` (the workflows changed).
2. **Chat menus**: pick a number, press *Use its own settings*, add options (one that opens another list), switch it on, save.
3. From another phone write "menu", then a number, then `0`. Ask a question in your own words.
4. Answer `9` three times: the chat goes to your team.
5. On a number without a menu, "menu" must not send a list.
