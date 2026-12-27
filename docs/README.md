# Documentation

For **version 1.0.0**.

## Guides

| Guide | For |
|---|---|
| [Getting started](getting-started.md) | Installing Guider and getting a first automatic answer |
| [User guide](user-guide.md) | Business owners and their team: every page of the dashboard |
| [Configuration](configuration.md) | Every setting of the `.env` file |
| [Operations](operations.md) | Updating, backups, logs and troubleshooting |

## For developers

| Document | Contents |
|---|---|
| [How it works](how-it-works.md) | The services, the path of a message, the data and the security, as built |
| [Development](development.md) | Project layout, tests, and how to change the code, database, workflows and translations |
| [API reference](api-reference.md) | Every endpoint of version 1 |
| [n8n workflows](../n8n/README.md) | The five workflows in detail |
| [Example requests](api/auth-and-businesses.http) | Ready to run in the VS Code REST Client |

## History

These explain **why** things are the way they are. They were written before or during the work, so parts of them describe plans or earlier versions. Where they differ from the documents above, the documents above are right.

- Design: [architecture](01-system-architecture.md) · [database](02-database-schema.md) · [API, n8n and security](03-api-n8n-contracts-security.md) · [roadmap, decisions and Cloud API migration](04-roadmap-risks-migration.md)
- Milestones: [M0 infrastructure](milestones/M0-infrastructure-skeleton.md) · [M1 accounts](milestones/M1-database-auth-businesses.md) · [M2 dashboard](milestones/M2-dashboard-shell.md) · [M3 QR connection](milestones/M3-whatsapp-qr-connection.md) · [M4 session lifecycle](milestones/M4-session-lifecycle.md) · [M5 inbound messages](milestones/M5-inbound-messages.md) · [M6 inbox](milestones/M6-conversations-inbox.md) · [M7 n8n bridge](milestones/M7-n8n-bridge.md) · [M8 welcome and language](milestones/M8-welcome-and-language.md) · [M9 opening hours](milestones/M9-opening-hours-away.md) · [M10 FAQs and rules](milestones/M10-faqs-keyword-rules.md) · [M11 chat menus](milestones/M11-chat-menus.md) · [M12 handoff](milestones/M12-human-handoff.md)
- Later changes: [Prisma](milestones/prisma-switch.md) · [Baileys](milestones/baileys-switch.md) · [AI analysis](milestones/AI-message-analysis.md) · [spam protection](milestones/spam-protection.md) · [orders](milestones/orders.md) · [customers](milestones/customers.md)
