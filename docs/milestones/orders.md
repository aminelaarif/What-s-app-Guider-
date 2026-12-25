# Orders: the bot collects orders, the team confirms them

**Status:** built. Tested with unit and integration tests, a fresh Docker build of every image, the migration on a database at the previous version, and the full stack (fake WhatsApp provider, the real n8n container, a stand-in for the Gemini API) with three numbers. Real Gemini and real-phone tests pending.

## Goal

A customer writes that they want to buy something. The bot asks for their details with a message **the business writes**, the answer becomes an order on the **Orders** page, and the customer is told when the team confirms or rejects it. **Off by default**, and everything is per WhatsApp number: shared settings for all numbers, or a number's own.

## How it works

```
"I want to order 2 pizzas" ─▶ bot: the question        (orders/ask)
"12 rue de Marseille"      ─▶ order #1 "New", bot: received   (orders)
Orders page: Confirm / Reject ─▶ bot: confirmed / rejected
```

- **Who spots an order:** Gemini, in the same call that reads every message. When Gemini is off or fails, the *words that start an order* are used, and the next message is taken as the answer.
- **When the customer already said what they want**, the bot asks only for the address (its own text, *Only the address is missing*). Empty = the business's own first question if it wrote one, else the platform's text. Without Gemini the bot can't tell, so it sends the full question.
- **The bot's messages** (question, only the address, received, confirmed, rejected) are sent word for word, in the customer's language. Empty = the platform's own text.
- **While waiting for the details** (24 hours at most) other questions are still answered. "Forget it" cancels. If the address is missing the bot asks once more, then saves what it has.
- A WhatsApp **location pin** counts as the address (the order links to the map).
- "Add a coke" while the order is still new goes into the same order.
- **While Orders is off**, a customer who clearly wants to buy is handed to the team (reason *the customer wants to order*): the bot sends the handoff message and never asks for an address or says an order was taken. A keyword rule that matches still sends its own text. A number that doesn't answer while closed only sends its away message.
- Asking for a person, a paused bot, a blocked customer or a chat handled by a person come first, as before.
- **Confirm and Reject** are open to every member, agents included. The status changes only together with its message: if the number is offline the order stays *New*. A decision is final. If WhatsApp refuses the message later, the order shows it and offers *Send it again*.

## Privacy

Names and phone numbers known to the platform are not sent to Gemini. The bot's earlier messages can contain the name (`{{customer_name}}`), so workflow 15 replaces it with `(customer)` in the message history; this also covers welcome messages and keyword replies. What the customer types, an address included, is read by Gemini like any other message.

## Not in this version

Product list, prices, payments, editing an order, changing a decision, notifying the team outside the dashboard.

## Changes by area

| Area | File | Change |
|---|---|---|
| DB | `prisma/migrations/20261225000000_orders` | `order_settings`, `orders`, intent `order` |
| Backend | `src/modules/orders/*` | Settings, list, confirm/reject, and what n8n calls |
| | `automation/decisionSettings.js`, `internal.routes.js` | `settings.orders`; `/orders/ask`, `/orders`, `/orders/cancel` |
| n8n | `00`, `15`, `80` | Order detection, actions `order_ask`, `order_place`, `order_cancel` |
| Frontend | `pages/orders/*`, `features/orders/*` | The page, its settings, the count in the menu, live updates |
| Tests | `backend/tests/integration/orders.test.js`, `n8n/tests/*` | |

## Check it locally

1. `git pull`, `docker compose up -d --build`, then `./n8n/scripts/import.sh` (the workflows changed).
2. **Orders → Settings**: pick a number, turn it on, write your question, save.
3. From another phone write "I want to order 2 pizzas", answer with an address, then confirm it on the Orders page.
4. Repeat with a location pin, and on a number where Orders is off: the bot must not ask anything.
