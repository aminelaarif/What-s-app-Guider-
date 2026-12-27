# User guide

For the people who use the dashboard. Guider isn't installed yet? See [Getting started](getting-started.md).

- [First: numbers, languages and roles](#first-numbers-languages-and-roles)
- **Inbox:** [Overview](#overview) · [Conversations](#conversations) · [Orders](#orders) · [Customers](#customers)
- **Automation:** [How a reply is chosen](#how-a-reply-is-chosen) · [AI assistant](#ai-assistant) · [Welcome messages](#welcome-messages) · [FAQs](#faqs) · [Chat menus](#chat-menus) · [Keyword rules](#keyword-rules) · [Working hours](#working-hours) · [Away messages](#away-messages) · [Human handoff](#human-handoff) · [Spam protection](#spam-protection)
- **System:** [WhatsApp connections](#whatsapp-connections) · [Automation status](#automation-status) · [Team](#team) · [Settings](#settings)

## First: numbers, languages and roles

### One number, or all of them

With two or more WhatsApp numbers, a picker at the top of every page chooses **All numbers** or one number. In the inbox it filters what you see. On a settings page it chooses **what you are editing**, and the page always says which number that is.

- **All numbers** holds the *shared settings*. Every number uses them.
- For something different on one number, pick it and press **Use its own settings**. It starts as a copy of the shared ones, and later changes to the shared settings no longer affect it.
- **Use the shared settings** puts it back, and deletes the number's own.

The same person writing to two of your numbers is two customers, each with its own chats, name, tags and notes. Only welcome messages are always the same on all numbers.

### Languages

The menu at the top right changes the language **you** see: English, French, Arabic or Tunisian. The languages your **customers** are answered in are chosen in [Settings](#settings). If a text is missing in the customer's language, the default language is used.

### Placeholders

Messages can contain `{{customer_name}}` and `{{business_name}}`, which are filled in when the message is sent. Some pages offer more, such as `{{opens_at}}`. Buttons under the text insert them.

### Who can do what

| | Owner | Admin | Agent |
|---|:-:|:-:|:-:|
| Read and answer conversations, take over, assign | ✓ | ✓ | ✓ |
| Confirm and reject orders, edit customers | ✓ | ✓ | ✓ |
| Automation settings, WhatsApp numbers, business profile | ✓ | ✓ | |
| Add and remove agents | ✓ | ✓ | |
| Add and remove admins | ✓ | | |

## Overview

How many customers you have, how many conversations are open and how many messages are unread. The figures update live.

![Overview](images/overview.png)

## Conversations

Every message to and from your numbers, live.

![A conversation where a person took over](images/conversations-handoff.png)

**Find a chat** by number, name, phone or text. The tabs are *Open*, *Pending*, *Resolved* and *All*. Below them:

- **Needs a person**: handed over, and nobody has taken it yet.
- **Mine**: assigned to you.
- **Spammers**: customers who sent too many messages.

**Answer a chat.** Type and press Enter; Shift+Enter makes a new line. **As soon as you answer, the bot stops in that chat.** *Take over* does the same without writing. When you are done, press **Hand back to the bot**, or mark the chat as resolved: the customer's next message then opens a new conversation with the bot.

**Assign** a chat with the name menu. The clock button shows its history: who took it, when, and why.

![The bot answers a price question](images/conversations.png)

**What the bot understood** opens to show how the last message was read: what the customer wants, the language, the FAQ or rule used, how sure the AI was, the mood, and details such as a date or number of people.

Each message shows who sent it: a team member, the business phone, or *Automation* with the reason. The ticks mean waiting, sent, delivered and read, as in WhatsApp. If a message failed, press **Retry**.

The dashboard sends text only. Photos, voice notes and documents that customers send can be opened in the chat.

## Orders

Off by default. When it's on, a customer who wants to buy something is asked for the details, and the order appears here.

![A new order](images/orders.png)

1. The customer writes "I want to order 2 pizzas".
2. The bot asks for what is missing, such as the address. A WhatsApp location also counts.
3. The order appears as **New**, with the count in the side menu.
4. You **Confirm** or **Reject** it, with a reason if you like. You see the message before it goes to the customer. A decision can't be changed.

In the **Settings** tab, switch orders on and write the five messages: the question, the question when only the address is missing, received, confirmed and rejected. An empty text sends the grey one. *Words that start an order* are used only when the AI is unavailable.

If the customer adds something while the order is new, it goes into the same order. **While orders are off**, a customer who wants to buy is handed to your team.

## Customers

Everyone who wrote to you. Search by name, phone, tag or note, or show only blocked customers or spammers.

![Customers](images/customers.png)

Open a customer to change their name, language, tags and notes, and to see their chats and orders. Only your team sees tags and notes. The name you write replaces the WhatsApp name, also in automatic messages.

**Block** stops the bot for this customer on this number. Their messages still arrive, and you can still answer. Nothing changes in WhatsApp itself.

![One customer](images/customer.png)

## How a reply is chosen

The **Automated replies** page shows the steps and how many items are switched on. For each message:

1. **Is the bot allowed to answer?** Not if automatic replies are off, the customer is blocked, a person handles the chat, or the bot is paused for spam.
2. **Welcome message**, the first time a customer writes to a number.
3. **Chat menu**, if it's on: a menu word or a menu number is answered at once.
4. **Away message**, if you are closed or away.
5. **The answer.** The AI reads the message. A matching keyword rule sends its own text, word for word. Otherwise the AI writes the answer from your FAQs, description and hours.
6. **No good answer?** Nothing is sent, or the menu, or a person takes over, as you chose.

![Automated replies](images/automated-replies.png)

**Test a message** is on this page. Type what a customer might write, choose the number, and see what the bot understands and would send. Nothing is sent or saved.

## AI assistant

How Google Gemini reads messages and answers.

![AI assistant](images/ai-assistant.png)

| Setting | Advice |
|---|---|
| **Read messages with AI** | Off: only your keywords pick the answer |
| **About your business** | What you offer, where, prices. The AI repeats it to customers, so write only true facts |
| **Extra instructions** | The tone, or words your customers use |
| **How sure the AI must be** | Higher means fewer wrong answers, but more messages without an answer |
| **Hand over when the AI is unsure** | The chat goes to your team instead of staying unanswered |
| **Details to pick up** | Date, time, number of people and so on, shown to your team in the chat |

**Privacy:** the customer names and phone numbers that Guider knows are not sent to Google. The text of the messages is, together with your FAQs, rules, description and hours, so anything a customer types is included. On Gemini's free plan, Google may use it to improve its products. Use a paid plan with real customers.

## Welcome messages

Sent once, when a customer writes to a number for the first time. Write one per language. The preview shows the result.

![Welcome messages](images/welcome-messages.png)

With **Ask for the language first**, a new customer gets a numbered list of your languages and then the welcome in the one they pick. This needs a text in at least two languages. A customer can change language at any time by writing its name, such as "français" or "tounsi".

Customers you wrote to first don't get a welcome. These messages go out on all your numbers.

## FAQs

The questions you answer every day.

![FAQs](images/faqs.png)

For each one, write the question and answer in your languages, and **keywords**: every way customers write it, such as `price, prix, 9adeh, قداش`. Capitals, accents and punctuation don't matter. The AI writes its answer from the FAQ. When the AI is off, the keywords find the FAQ and its answer is sent as written.

An FAQ answers on all numbers or on one only. *Sent N times* shows how useful it is, and *Missing* shows the languages without a text.

## Chat menus

A numbered list the customer answers with 1, 2, 3… Off by default.

![The menu editor with a preview](images/chat-menus.png)

An option can send a text, send an FAQ's answer, open another list, start an order or call a person. A list has up to 9 options, and there are up to 3 levels. `0` returns to the main menu. Try it in the preview.

You choose when the menu is sent: on the words you list, when a customer says hello, or when the bot has no answer. After three messages in a row that the bot can't place, a person can be called. Customers can always write in their own words instead.

> Menu answers count as messages for [Spam protection](#spam-protection). If your menu is long, raise the limit per minute.

## Keyword rules

Your direct orders to the bot: when a message has one of these words, do this.

![Keyword rules](images/keyword-rules.png)

A rule either **replies with a text**, always word for word, or **hands the chat to a person**. Rules win over FAQs. Use them for promotions, and for words such as "employee" or "manager".

Under *Matching and priority*, choose whether the keyword can be anywhere in the message, at the start, or must be the whole message. When several rules fit, the highest priority wins. The page warns you when two rules share a keyword.

## Working hours

When you are open, day by day.

![Working hours](images/working-hours.png)

- Add several ranges for a lunch break. A range that ends before it starts goes past midnight, such as 18:00 to 02:00.
- **Holidays and closures**: days you are closed, or open at different times.
- Off means always open.
- Times use the business timezone from Settings.

Each number is always in one of three states: **Open**, **Away · closed** (automatic, outside your hours) or **Away · by you**.

## Away messages

What customers get while you are closed or away.

![Away messages](images/away-messages.png)

- **I'm away** switches it on now, even during opening hours. It ends at your next opening time, at a date you pick, or when you switch it off. Your opening hours are kept.
- Write a text for *Outside opening hours* and one for *While you're away*. If you write only one, it is used for both.
- **Send at most once every**: a customer who keeps writing doesn't get the same message again before this.
- **Keep answering while away**: on, the bot says that nobody is there and that it is the automatic assistant, then answers what it can. Off, only the away message is sent.

## Human handoff

What happens when the bot passes a chat to your team.

![Human handoff](images/human-handoff.png)

A chat goes to a person when someone takes over or answers in Conversations, when a hand-over rule matches, when the customer asks for a person or picks that menu option, or when the AI is unsure and you chose that. The bot then stays silent in that chat.

Write the message the customer gets, and choose whether the bot takes the chat back by itself after some hours without an answer from the team.

## Spam protection

Protects you from a customer who floods the bot.

![Spam protection](images/spam-protection.png)

| Limit | Default |
|---|---|
| Messages in a minute, one customer | 10 |
| Messages in an hour, one customer | 60 |
| Pause | 15 minutes |
| Messages in a minute, whole number | 60 |

Over the limit, the bot stops answering that customer for the length of the pause and tells them once. All their messages stay in Conversations. **Let the bot answer** in the chat ends the pause early. Over the limit for the whole number, the bot keeps answering from your keywords only.

The customer is also marked as a **Spammer**. This is only a label, and you can remove it here or in the chat.

## WhatsApp connections

Add, connect, rename and remove your numbers.

![WhatsApp connections](images/connections.png)

- **Add a number**, then scan the QR code from WhatsApp → *Linked devices* on that phone.
- A number reconnects by itself after a restart. *Show connection history* explains every change.
- **Disconnect** unlinks the phone; you scan again to reconnect.
- **Remove number** also hides it. Its past conversations stay, but you can't answer them any more.

Keep the business phone charged and online from time to time, or WhatsApp unlinks it.

## Automation status

Whether the automation engine works, and what happened to the messages of the last 24 hours. *Skipped* is normal: the bot wasn't meant to answer those. *Waiting to retry* resolves by itself. For *Failed for good*, open the chat and answer yourself.

![Automation status](images/automation-status.png)

The page also shows how many messages the AI read, how many the keywords answered instead, and the last error.

## Team

Add the people who answer your customers.

![Team](images/team.png)

If the person has no account, choose a first password and give it to them in person. They can change it in Settings. Removing someone ends their access at once, and their open chats return to *Nobody yet*. You can bring them back later.

## Settings

Your business profile, timezone and languages, and your own account and password.

![Settings](images/settings.png)

**Automatic replies** is the main switch: off, the bot answers nobody in this business, on any number. Your team can still write. Changing your password logs you out on every other device.
