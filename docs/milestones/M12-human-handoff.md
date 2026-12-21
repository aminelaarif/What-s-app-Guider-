# M12: Human handoff and assignments

> **Changed in the AI milestone (Dec 2026, [AI-message-analysis.md](AI-message-analysis.md)):** the backend no longer analyses messages. The decision steps described here (language guess, welcome step, away check, keyword/FAQ matching, handoff trigger) now run in n8n's workflow 15 Decide, from the settings sent inside the webhook; workflows 10/20/30/40/50/70, the backend matcher, `languageDetect.js` and the `/internal/v1/automation/match`, `/faqs`, `/welcome`, `/away`, `/customer/language` endpoints are gone. The settings pages and the backend's safety checks described here are unchanged.

**Status:** built. Tested here with unit and integration tests (262 in total, 12 new), a fresh Docker build of every image, the new migration on a fresh database, and the full stack (fake WhatsApp provider + the real n8n 3.6.8 container) with two numbers, an owner and an agent. Real-phone test pending.

M12 does not depend on M11 (chat menus). When menus come, their "Talk to an employee" option and "3 wrong answers" will call the same workflow 70.

## Goal

A person can take a chat from the bot at any time, and the bot can hand a chat to a person when the customer asks for one. While a person handles a chat, the bot stays completely quiet in it. Chats are assigned to team members, and agents (a new kind of team member) work in the inbox without seeing the settings. Everything works **per WhatsApp number**: the handoff message and the "bot takes it back" time are set for all numbers or for one number.

## What you'll learn

- **One switch, checked in three places.** `conversations.handling_mode` is `bot` or `human`. In human mode (1) the backend doesn't even send new messages to n8n (event `skipped: human_mode`), (2) workflow 00 checks it again, and (3) `/internal/v1/messages/send` refuses automation replies with `409 CONVERSATION_IN_HUMAN_MODE`. Point 3 is checked **under a row lock in the same transaction as the insert**, so an agent taking over while n8n is still thinking always wins.
- **Side effects in the same transaction.** An agent's reply switches the chat to human and assigns it to them in the transaction that stores the reply. The bot's handoff message and the switch to human also happen together (`claimHandoff`, the same trick as M8's welcome and M9's away message).
- **History table + current state.** The current assignee lives on `conversations` (fast inbox filters); every change also writes a row in `conversation_assignments` (who, what, when, why), shown in the thread's History.
- **A small background job.** Every minute the API gives back to the bot the chats nobody answered within the number's auto-resume time (`FOR UPDATE SKIP LOCKED`, safe with several API processes).

## How it works

```
Customer: "nheb nahki m3a 3abd"
  ─▶ n8n 00 ─▶ 10 ─▶ 20 ─▶ 50 keyword rules: rule "Talk to someone" (action: hand over)
                         ─▶ 70 Human Handoff ─▶ POST /internal/v1/conversation/handoff
                               backend: sends the handoff message + switches to human (one transaction)
  ─▶ 40, 30 do nothing ─▶ ack "handoff"
Next customer message ─▶ stored, shown in the inbox, NOT sent to n8n
Agent replies          ─▶ chat assigned to them; auto-resume clock restarts
"Hand back to the bot" ─▶ handling_mode = bot, menu state cleared ─▶ next message answered by n8n
```

Ways a chat goes to a person: **Take over** button, a **reply** from the inbox, a **keyword rule** whose action is *Hand over to a person*. Ways back: **Hand back to the bot**, the number's **auto-resume** time, or the chat is resolved (the next message opens a new chat, answered by the bot).

The handoff message: the rule's own text if it has one, else the number's text (**Human handoff** page, own or shared), else a built-in sentence, in the customer's language. *Send a message* can be switched off per number. If the number is offline, the chat still goes to a person, without a message.

Roles: **owner** (everything), **admin** (settings, numbers, automations, adds agents), **agent** (conversations only: reply, take over, hand back, take a chat for themselves). Agents don't see the automation and system pages in the sidebar, and the API refuses their writes there (403).

## Changes by file

| Area | File | Change |
|---|---|---|
| DB | `prisma/migrations/20261221000000_human_handoff` | `conversation_assignments`, `handoff_settings` (per number / shared), indexes for "needs a person" and auto-resume, keyword rule action `handoff` |
| Backend | `src/modules/handoff/*` | Switch to human / back to bot, assign, history, settings API `/handoff-settings`, auto-resume |
| | `src/modules/businesses/members.routes.js` | `/members`: list, add (existing account or new one with a first password), change role, remove / bring back |
| | `src/modules/messaging/*` | `POST …/handoff`, `…/resume-automation`, `…/assign`, `GET …/history`; inbox filters `mode`, `assigned` and counts; agent reply → human mode; 409 guard under a row lock |
| | `src/modules/automation/internal.routes.js` | `POST /internal/v1/conversation/handoff`; `automation/match` returns `action_type: handoff` |
| | `src/jobs/autoResume.js` | Every minute, in the API process |
| n8n | `workflows/70-human-handoff.json` (new), `50-…`, `00-…`, `30-…`, `scripts/import.sh` | 50 passes `handoff_request` to 70; 00 runs 50 → 70 → 40 → 30; import publishes 9 workflows |
| Frontend | `pages/conversations/HandlingBar.jsx` (new), `ConversationList.jsx`, `Thread.jsx`, `Composer.jsx` | Bot/person bar with Take over / Hand back, assignee menu, History; filters *Needs a person* and *Mine* with counts |
| | `pages/handoff/HandoffPage.jsx`, `pages/team/TeamPage.jsx` (new) | **Human handoff** and **Team** pages |
| | `pages/replies/*` | Rule action *Hand over to a person* |
| | `components/layout/navigation.js`, `Sidebar.jsx` | Agents see Overview, Conversations, Customers, Team, Settings |
| Tests | `tests/integration/handoff.test.js` | 12 new tests |

## How you'll test it

1. `docker compose up -d --build` (the API applies the migration at start), then `./n8n/scripts/import.sh` (now 9 workflows).
2. **Keyword rules** → *Add a rule*: name `Talk to someone`, keywords `employee, conseiller, موظف, 3abd`, *When it matches: Hand over to a person*, no text. Save.
3. **Human handoff**: write a French and a Tunisian message (or keep the grey defaults). With two numbers, pick one in the number picker → *Use its own settings* → another text and *Bot answers again after: 2 hours*.
4. From a phone, write `je veux parler à un conseiller` → you get the handoff message. In **Conversations** the chat shows *Needs a person* (orange) and the counter on the filter goes up. Write `prix ?` again → no bot answer.
5. **Team** → *Add a member*: an email, a name, a first password, role *Agent*. Log in as them in a private window: they see only the inbox pages. They open the chat and reply → it becomes theirs (*Mine*).
6. Press **Hand back to the bot**, write `prix ?` from the phone → the FAQ answers again. Open the History (clock icon): handoff, assigned, handed back.
7. On a chat the bot is answering, press **Take over**: the bot stops and it's assigned to you. Replying directly has the same effect.
8. `docker compose exec api npm test` passes.

## Not in M12

Switching to human when someone replies **from the business phone** (left out on purpose: the phone's copy of the bot's own replies can arrive before the reply is matched, which would stop the bot by mistake; it needs a safe way to tell them apart first). Email invitations and password reset for new members (with an email service, later). The **Customers** page (block, notes, tags): moved to M13. Notifications (sound, browser) when a chat needs a person: M13 with the Overview.
