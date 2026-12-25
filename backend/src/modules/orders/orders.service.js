// Orders: a customer writes "I want to buy...", the bot asks for their
// details, the answer becomes an order, and the team confirms or rejects it.
//
//   n8n (15 Decide) reads the message and decides; the backend does the work:
//   POST /internal/v1/orders/ask     sends the business's question and remembers
//                                    that this chat waits for the details
//   POST /internal/v1/orders         creates the order (or adds to one the team
//                                    hasn't decided yet) and tells the customer
//   POST /internal/v1/orders/cancel  the customer changed their mind
//
//   dashboard: confirm / reject → the customer gets the business's text. The
//   status changes only together with that message: if the number is offline,
//   the order stays "new".
//
// Off by default. Like handoff, a number follows the shared settings ("All
// numbers") unless it has its own.
import { prisma, transaction } from '../../lib/db.js';
import { AppError, errors } from '../../lib/errors.js';
import { LANGUAGES } from '../../lib/languages.js';
import { fillTemplate } from '../../lib/template.js';
import * as audit from '../audit/audit.service.js';
import { botText } from '../automation/botTexts.js';
import { cleanKeywords } from '../replies/keywords.js';
import * as repo from './orders.repository.js';

// The five texts the business can write, and the platform's own version of each.
export const MESSAGE_KINDS = { ask: 'orderAsk', ask_address: 'orderAskAddress', received: 'orderReceived', confirmed: 'orderConfirmed', rejected: 'orderRejected' };

// How often the bot asks before it takes the order without an address.
export const MAX_ASKS = 2;
// The bot stops waiting for the details after a day.
const WAIT_MS = 24 * 60 * 60 * 1000;
const AWAITING = 'order_details';

// Only used without Gemini. Whole phrases: "order" alone would also catch "where is my order?".
const DEFAULT_KEYWORDS = [
  'want to order', 'want to buy', 'like to order', 'like to buy', 'gonna order', 'gonna buy',
  'veux commander', 'veux acheter', 'voudrais commander', 'voudrais acheter', 'aimerais commander', 'passer une commande',
  'nheb nechri', 'n7eb nechri', 'nheb ncommandi', 'n7eb ncommandi', 'نحب نشري', 'نحب نطلب', 'نحب نكوموندي',
  'أريد شراء', 'أريد أن أشتري', 'أريد أن أطلب', 'أود أن أطلب',
];

// ------------------------------------------------------------ settings

export function toSettingsDto(row) {
  const messages = {};
  for (const kind of Object.keys(MESSAGE_KINDS)) {
    messages[kind] = {};
    for (const language of LANGUAGES) {
      const text = row?.messages?.[kind]?.[language];
      if (typeof text === 'string' && text.trim()) messages[kind][language] = text;
    }
  }
  return { enabled: row?.enabled ?? false, keywords: row ? row.keywords : [...DEFAULT_KEYWORDS], messages };
}

// The settings that apply on a number: its own, else the shared ones, else off.
// accountId null = the shared settings themselves.
export async function settingsFor(businessId, accountId, { trx } = {}) {
  const { shared, own } = await repo.findSettingsRows(businessId, accountId, { trx });
  return { usesShared: !own, hasOwn: Boolean(own), settings: toSettingsDto(own ?? shared) };
}

// The business's text in the customer's language, else in its default
// language, else the platform's own. Placeholders are still in it.
export function templateFor(settings, kind, { language, defaultLanguage }) {
  const ownText = (k) => settings.messages[k][language] ?? settings.messages[k][defaultLanguage];
  // No text for "only the address is missing": the business's own question before ours.
  const text = ownText(kind) ?? (kind === 'ask_address' ? ownText('ask') : null) ?? botText(MESSAGE_KINDS[kind], language);
  // A reason the team typed always reaches the customer.
  return kind === 'rejected' && !/\{\{\s*reason\s*\}\}/.test(text) ? `${text}\n{{reason}}` : text;
}

const namesFor = (business, customer) => ({
  customer_name: customer?.display_name || customer?.profile_name,
  business_name: business.name,
});

// ------------------------------------------------------------ waiting for the details

// The chat's pending request, or null when it isn't waiting (any more).
export function pendingRequest(state) {
  if (state?.awaiting !== AWAITING) return null;
  return Date.now() - Date.parse(state.asked_at) < WAIT_MS ? state : null;
}

// The `settings.orders` block of n8n's webhook (decisionSettings.js).
export async function decisionPart({ business, accountId, customer, conversation, languages }) {
  const { settings } = await settingsFor(business.id, accountId);
  const { keywords, normalized } = cleanKeywords(settings.keywords);
  // Off: the order words still tell n8n that a buyer should go to the team.
  if (!settings.enabled) return { enabled: false, keywords, keywords_normalized: normalized };
  const pending = pendingRequest(conversation.automation_state);
  const open = conversation.id && !pending ? await repo.findOpen(business.id, conversation.id) : null;
  const names = namesFor(business, customer);
  const texts = (kind) => Object.fromEntries(languages.map((l) => [
    l, fillTemplate(templateFor(settings, kind, { language: l, defaultLanguage: business.default_language }), names),
  ]));
  return {
    enabled: true,
    keywords,
    keywords_normalized: normalized,
    // The bot asked for the details and this message may be the answer.
    awaiting_details: Boolean(pending),
    ask_count: pending?.ask_count ?? 0,
    max_asks: MAX_ASKS,
    request: pending ? { items: pending.items ?? null, address: pending.address ?? null } : null,
    // Placed, but not confirmed or rejected yet: the customer may still add to it.
    open_order: open ? { number: open.number, items: open.items, address: open.address } : null,
    // What the customer will get (sent by the backend; here for the dashboard's test).
    texts: { ask: texts('ask'), ask_address: texts('ask_address'), received: texts('received') },
  };
}

// ------------------------------------------------------------ n8n's actions

// Two values for the same detail, from two messages: keep both.
const both = (a, b) => (a && b && a !== b ? `${a}, ${b}`.slice(0, 1000) : b || a || null);

export function createOrdersService({ outbound, broker }) {
  async function publish(businessId, order) {
    await broker.publish({ businessId, event: 'order.updated', data: { id: order.id, number: order.number, status: order.status, accountId: order.whatsapp_account_id } });
  }

  // Everything the three actions need, from the token's event (never from the body).
  async function load(ctx) {
    const { business } = ctx;
    if (!ctx.eventId) throw errors.badRequest('This token is not linked to an event.');
    const event = await prisma.webhook_events.findFirst({ where: { business_id: business.id, id: ctx.eventId }, include: { message: true } });
    const conversation = await prisma.conversations.findFirst({ where: { business_id: business.id, id: ctx.conversationId } });
    if (!event?.message || !conversation) throw errors.notFound('Event');
    const { settings } = await settingsFor(business.id, conversation.whatsapp_account_id);
    if (!settings.enabled) throw new AppError(422, 'ORDERS_OFF', 'Orders are switched off on this WhatsApp number.');
    const customer = await prisma.customers.findFirst({ where: { business_id: business.id, id: conversation.customer_id } });
    return { business, event, message: event.message, conversation, settings, customer };
  }

  const languageOf = (c, language) => language ?? c.customer?.language ?? c.business.default_language;
  const send = (c, { key, prepare }) => outbound.sendText(c.business.id, c.conversation.id, {
    body: null, senderType: 'automation', automationSource: 'order', webhookEventId: c.event.id, idempotencyKey: key, prepare,
  });

  // More details for an order that exists already. Returns the customer's text.
  async function addToOrder(trx, c, order, body, { replace, language }) {
    const words = await repo.customerMessages(trx, c.business.id, c.conversation.id, { from: c.message.provider_timestamp, to: c.message.provider_timestamp });
    const updated = await repo.updateOrder(trx, order.id, {
      items: replace ? body.items || order.items : both(order.items, body.items),
      address: replace ? body.address || order.address : both(order.address, body.address),
      customer_name: body.customer_name || order.customer_name,
      latitude: body.latitude ?? order.latitude,
      longitude: body.longitude ?? order.longitude,
      customer_messages: [...order.customer_messages, ...words].slice(-40),
    });
    return { order: updated, text: fillTemplate(botText('orderUpdated', language), { order_number: order.number }) };
  }

  // Customers often split one thought over several quick messages. One written
  // before the order was placed belongs to that order.
  async function orderPlacedMeanwhile(trx, c) {
    const open = await repo.findOpen(c.business.id, c.conversation.id, { trx });
    return open && open.created_at >= c.message.created_at ? open : null;
  }

  return {
    // Returns { sent, reason?, duplicate }.
    async ask(ctx, body, key) {
      const c = await load(ctx);
      const language = languageOf(c, body.language);
      let merged = null;
      const nextState = (state, over) => ({
        awaiting: AWAITING,
        ask_count: state?.ask_count ?? 0,
        asked_at: state?.asked_at,
        first_message_id: state?.first_message_id ?? c.message.id,
        ...over,
      });
      try {
        const { created } = await send(c, {
          key,
          prepare: async (trx) => {
            const placed = await orderPlacedMeanwhile(trx, c);
            if (placed) {
              const result = await addToOrder(trx, c, placed, body, { replace: false, language });
              merged = result.order;
              return result.text;
            }
            const state = pendingRequest(await repo.getState(trx, c.business.id, c.conversation.id));
            // Written before our question went out: the customer hasn't seen it yet, don't ask twice.
            if (state && c.message.created_at <= new Date(state.asked_at)) throw errors.conflict('ORDER_ALREADY_ASKED', 'The question was just sent.');
            await repo.setState(trx, c.business.id, c.conversation.id, nextState(state, {
              ask_count: (state?.ask_count ?? 0) + 1,
              asked_at: new Date().toISOString(),
              items: body.items || state?.items || null,
              address: body.address || state?.address || null,
              customer_name: body.customer_name || state?.customer_name || null,
            }));
            return fillTemplate(templateFor(c.settings, body.only_address ? 'ask_address' : 'ask', { language, defaultLanguage: c.business.default_language }), namesFor(c.business, c.customer));
          },
        });
        if (merged) await publish(c.business.id, merged);
        return { sent: true, duplicate: !created };
      } catch (err) {
        if (err.code !== 'ORDER_ALREADY_ASKED') throw err;
        // Keep what this message said.
        await transaction(async (trx) => {
          const state = pendingRequest(await repo.getState(trx, c.business.id, c.conversation.id));
          if (!state) return;
          await repo.setState(trx, c.business.id, c.conversation.id, nextState(state, {
            items: both(state.items, body.items), address: both(state.address, body.address), customer_name: state.customer_name || body.customer_name || null,
          }));
        });
        return { sent: false, reason: 'already_asked', duplicate: false };
      }
    },

    // Creates the order, or adds to the open one (body.update). A retried
    // event gets the first answer. If the number is offline, the order is
    // saved without the message.
    // Returns { order_id, order_number, created, message_sent, duplicate }.
    async place(ctx, body, key) {
      const c = await load(ctx);
      const language = languageOf(c, body.language);
      const earlier = await repo.findByEvent(c.business.id, c.event.id);
      if (earlier) return { order_id: earlier.id, order_number: earlier.number, created: false, message_sent: true, duplicate: true };
      let order = null;
      let isNew = false;
      const prepare = async (trx) => {
        if (await repo.findByEvent(c.business.id, c.event.id, { trx })) return null; // the same event won a race a moment ago
        const open = body.update ? await repo.findOpen(c.business.id, c.conversation.id, { trx }) : await orderPlacedMeanwhile(trx, c);
        if (open) {
          const result = await addToOrder(trx, c, open, body, { replace: body.update, language });
          order = result.order;
          return result.text;
        }
        const state = pendingRequest(await repo.getState(trx, c.business.id, c.conversation.id));
        const first = state?.first_message_id
          ? await trx.messages.findFirst({ where: { business_id: c.business.id, id: state.first_message_id }, select: { provider_timestamp: true } })
          : null;
        order = await repo.insertOrder(trx, c.business.id, {
          whatsapp_account_id: c.conversation.whatsapp_account_id,
          customer_id: c.conversation.customer_id,
          conversation_id: c.conversation.id,
          webhook_event_id: c.event.id,
          items: body.items || state?.items || null,
          address: body.address || state?.address || null,
          customer_name: body.customer_name || state?.customer_name || null,
          latitude: body.latitude ?? null,
          longitude: body.longitude ?? null,
          customer_messages: await repo.customerMessages(trx, c.business.id, c.conversation.id, {
            from: first?.provider_timestamp ?? c.message.provider_timestamp, to: c.message.provider_timestamp,
          }),
          language,
        });
        isNew = true;
        if (state) await repo.setState(trx, c.business.id, c.conversation.id, {});
        return fillTemplate(templateFor(c.settings, 'received', { language, defaultLanguage: c.business.default_language }), {
          ...namesFor(c.business, c.customer), order_number: order.number,
        });
      };

      let sent = true;
      let duplicate = false;
      try {
        duplicate = !(await send(c, { key, prepare })).created;
      } catch (err) {
        if (err.code !== 'WHATSAPP_NOT_CONNECTED') throw err;
        sent = false;
        await transaction(prepare);
        duplicate = !order;
      }
      const result = duplicate ? (await repo.findByEvent(c.business.id, c.event.id)) : order;
      if (order && !duplicate) await publish(c.business.id, order);
      return { order_id: result?.id ?? null, order_number: result?.number ?? null, created: isNew && !duplicate, message_sent: sent, duplicate };
    },

    // The customer changed their mind before giving the details.
    async cancel(ctx, body, key) {
      const c = await load(ctx);
      const { created } = await send(c, {
        key,
        prepare: async (trx) => {
          if (!pendingRequest(await repo.getState(trx, c.business.id, c.conversation.id))) throw errors.conflict('ORDER_NOT_WAITING', 'This chat is not waiting for order details.');
          await repo.setState(trx, c.business.id, c.conversation.id, {});
          return botText('orderCancelled', languageOf(c, body.language));
        },
      });
      return { cancelled: true, duplicate: !created };
    },

    // ---------------------------------------------------------- dashboard

    // The text a confirm / reject would send. {{reason}} is still in it.
    async preview(business, orderId, status) {
      const order = await prisma.orders.findFirst({ where: { business_id: business.id, id: orderId }, include: { customers: true } });
      if (!order) throw errors.notFound('Order');
      const { settings } = await settingsFor(business.id, order.whatsapp_account_id);
      const template = templateFor(settings, status, { language: order.language, defaultLanguage: business.default_language });
      return { order, text: fillTemplate(template, { ...namesFor(business, order.customers), order_number: order.number }) };
    },

    async decide(business, orderId, { status, reason, membership, req }) {
      const { order, text } = await this.preview(business, orderId, status);
      const conversation = await repo.currentConversation(business.id, { customerId: order.customer_id, accountId: order.whatsapp_account_id });
      await outbound.sendText(business.id, conversation.id, {
        body: null,
        senderType: 'automation',
        automationSource: 'order',
        // One message per order and decision, however often the button is pressed.
        idempotencyKey: `order:${order.id}:${status}`,
        evenInHumanMode: true,
        prepare: async (trx) => {
          if (!(await repo.decide(trx, business.id, order.id, { status, reason, memberId: membership.id }))) {
            throw errors.conflict('ORDER_ALREADY_DECIDED', 'This order was already confirmed or rejected.');
          }
          await audit.record({
            businessId: business.id, actorUserId: req.user.id, action: `order.${status}`, targetType: 'order', targetId: order.id,
            changes: { number: order.number }, req,
          }, { trx });
          return fillTemplate(text, { reason });
        },
      });
      await publish(business.id, { ...order, status });
      return repo.findWithDetails(business.id, order.id);
    },
  };
}

export function toOrderDto(o) {
  return {
    id: o.id,
    number: o.number,
    status: o.status,
    accountId: o.whatsapp_account_id,
    conversationId: o.conversation_id,
    customer: { id: o.customer_id, name: o.display_name || o.profile_name || null, phoneNumber: o.phone_number },
    items: o.items,
    address: o.address,
    customerName: o.customer_name,
    location: o.latitude != null && o.longitude != null ? { latitude: o.latitude, longitude: o.longitude } : null,
    customerMessages: o.customer_messages,
    language: o.language,
    rejectReason: o.reject_reason,
    decidedAt: o.decided_at,
    decidedByName: o.decided_by_name ?? null,
    // The message that told the customer about the decision (queued, sent, delivered, read, failed).
    notice: o.notice_message_id ? { messageId: o.notice_message_id, conversationId: o.notice_conversation_id, status: o.notice_status } : null,
    createdAt: o.created_at,
  };
}
