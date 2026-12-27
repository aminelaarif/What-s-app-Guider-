# Changelog

Versions follow [Semantic Versioning](https://semver.org): the first number changes when an update needs special care, the second for new features, the third for fixes.

## 1.0.0 (2026-12-27)

The first complete version.

### WhatsApp
- Connect several numbers per business by QR code (5 by default). Each has its own customers and conversations.
- Numbers reconnect by themselves after a restart or a network problem, with a connection history on the page.
- Uses Baileys, without a browser. `whatsapp-web.js` with Chromium is still available as an option.
- A test mode simulates numbers and customers without a phone.

### The bot
- Google Gemini reads every text message in n8n and writes the answer from the business's own information. Keywords answer when the AI is off, fails or reaches its limit.
- Welcome message once per customer, with an optional language list first.
- FAQs and keyword rules, in four languages, for all numbers or one.
- Chat menus: up to 9 options per list and 3 levels.
- Orders: the bot collects them, the team confirms or rejects.
- Opening hours, holidays, away messages and the "I'm away" switch.
- Handoff to a person, by rule, by request, from the menu, or when the AI isn't sure.
- Spam protection that pauses the bot for a customer who sends too much.

### The dashboard
- Live inbox with replies, delivery ticks, media, search, filters and assignments.
- Customers with names, tags, notes and blocking.
- Team with owner, admin and agent roles.
- "Test a message", "What the bot understood" and an Automation status page.
- English, French, Arabic and Tunisian, with right-to-left layout.

### Known limits
- **Unofficial WhatsApp connection.** WhatsApp can restrict a number, and a change on their side can break the connection until the library is updated. The official Cloud API is not supported yet.
- **No ready-made internet deployment.** Docker Compose runs the development setup (Vite's development server, no HTTPS). It is meant for one machine and a private network.
- **No email.** There is no "forgot password" and no invitation by email: an owner or admin chooses a new member's first password.
- **Welcome messages are shared** by all the numbers of a business.
- **Automation errors can be read but not retried** from the dashboard. Deliveries to n8n are retried automatically before they are marked as failed.
- **A run that crashes inside n8n is reported, not repeated.** That customer message gets no automatic answer, and stays in the inbox. This can happen when several answers are due while the number is offline.
- **Customer data can't be exported or deleted** from the dashboard. Check the data-protection rules that apply to you.
- **No bookings, payments, product list or bulk messages.**
