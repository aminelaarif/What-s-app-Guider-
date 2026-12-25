# Customers page (part of M13)

**Status:** built and tested together with [M11](M11-chat-menus.md).

## What it does

- **The list:** everyone who wrote to one WhatsApp number, or to all of them, latest first. Search by name, phone number, tag or note; show only blocked customers or spammers; filter by tag.
- **One customer:** name, language, tags, notes, their chats and orders. Every member may edit, agents included.
- **Each number has its own customers.** Someone who writes to two numbers is two customers, each with its own name, tags, notes and block; the page links from one to the other.
- **The name** the team writes replaces the WhatsApp name, also in `{{customer_name}}`. Empty = the WhatsApp name again.
- **Block:** the bot doesn't answer this customer on this number. Their messages still arrive, and the team can still reply. Nothing is blocked in WhatsApp itself.
- **Spammer:** the same label as in the inbox (see [spam-protection.md](spam-protection.md)).

## Privacy

Notes and tags are never sent to n8n, Gemini or the customer. Earlier names are kept in `customers.former_names`, because older messages still contain them: workflow 15 hides them from Gemini like the current name. The audit log says which fields changed, not their content.

## Not in this version

Merging customers, adding one by hand, export and delete (Tunisian data law and GDPR, docs/03).

## Changes by area

| Area | File |
|---|---|
| DB | `prisma/migrations/20261225110000_customer_former_names` |
| Backend | `src/modules/customers/*`, event `customer.updated` on the live stream |
| Frontend | `pages/customers/*`, `features/customers/*`; the inbox links to the page and shows *Blocked* |
| Tests | `backend/tests/integration/customers.test.js` |
