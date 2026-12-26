// Chat menus (M11): "1️⃣ Prices  2️⃣ Book  3️⃣ Talk to someone".
//
//   n8n (15 Decide) reads the message and decides: which option was picked, or
//   that the menu should be shown. The answer of an option goes out through
//   /messages/send like any other; showing a menu goes through
//   POST /internal/v1/menu/show, which sends the list and remembers, together,
//   which options the customer sees (automation_state.menu). "2" then means
//   the second option they saw, even if the menu was edited since.
//
// Off by default. Like Orders, a number follows the shared menu ("All
// numbers") unless it has its own.
import { prisma } from '../../lib/db.js';
import { AppError, errors } from '../../lib/errors.js';
import { LANGUAGES } from '../../lib/languages.js';
import { fillTemplate } from '../../lib/template.js';
import { KEYCAPS, botText } from '../automation/botTexts.js';
import { cleanKeywords } from '../replies/keywords.js';
import { loadForNumber } from '../replies/replies.service.js';
import { getState, setState } from '../orders/orders.repository.js';
import * as repo from './menus.repository.js';

export const MAIN = 'main'; // the main menu's id; a submenu's id is its option's id
// After this many messages in a row the bot can't place, a person takes over (or the bot stops repeating the menu).
export const MAX_LOST = 3;
// A menu sent longer ago no longer explains a bare "2".
const OPEN_MS = 24 * 60 * 60 * 1000;

const DEFAULT_KEYWORDS = ['menu', 'المنيو', 'القائمة', 'قائمة'];

export function toMenuDto(row) {
  return {
    enabled: row?.enabled ?? false,
    keywords: row ? row.keywords : [...DEFAULT_KEYWORDS],
    showOnGreeting: row?.show_on_greeting ?? true,
    showWhenLost: row?.show_when_lost ?? true,
    handoffWhenLost: row?.handoff_when_lost ?? true,
    header: row?.header ?? {},
    items: row?.items ?? [],
  };
}

// The menu that applies on a number: its own, else the shared one, else none.
// accountId null = the shared menu itself.
export async function menuFor(businessId, accountId, { trx } = {}) {
  const { shared, own } = await repo.findMenuRows(businessId, accountId, { trx });
  return { usesShared: !own, hasOwn: Boolean(own), menu: toMenuDto(own ?? shared) };
}

// The text in this language, else the default language, else any.
const pick = (texts, language, defaultLanguage) => texts[language] ?? texts[defaultLanguage] ?? Object.values(texts)[0] ?? null;

// Every list of the tree: [{ id, header, labels, options }], the main menu first.
// An option whose FAQ was deleted, switched off or answers on another number
// is left out, and so is a submenu with nothing left in it.
export function menuNodes(menu, faqIds) {
  const visible = (items) => items
    .map((o) => (o.action === 'submenu' ? { ...o, items: visible(o.items) } : o))
    .filter((o) => (o.action === 'faq' ? faqIds.has(o.faqId) : o.action !== 'submenu' || o.items.length));
  const nodes = [];
  const walk = (id, header, labels, options) => {
    nodes.push({ id, header, labels, options });
    for (const o of options) if (o.action === 'submenu') walk(o.id, o.texts, o.labels, o.items);
  };
  walk(MAIN, menu.header, null, visible(menu.items));
  return nodes[0].options.length ? nodes : [];
}

const backLine = (language) => `0️⃣ ${botText('menuBack', language)}`;

// The list as the customer gets it.
export function renderMenu(node, { language, defaultLanguage, names, lost = false }) {
  const header = pick(node.header, language, defaultLanguage) ?? (node.labels ? pick(node.labels, language, defaultLanguage) : botText('menuHeader', language));
  return [
    ...(lost ? [botText('menuLost', language), ''] : []),
    fillTemplate(header, names),
    ...node.options.map((o, i) => `${KEYCAPS[i]} ${pick(o.labels, language, defaultLanguage)}`),
    ...(node.id === MAIN ? [] : [backLine(language)]),
    '',
    botText('menuFooter', language),
  ].join('\n');
}

const namesFor = (business, customer) => ({ customer_name: customer?.display_name || customer?.profile_name, business_name: business.name });

async function nodesFor(businessId, accountId, menu) {
  const { faqs } = await loadForNumber(businessId, accountId);
  return menuNodes(menu, new Set(faqs.map((f) => f.id)));
}

// The menu this customer was shown, or null when there is none (any more).
export function shownMenu(state) {
  const shown = state?.menu;
  return shown && Date.now() - Date.parse(shown.shown_at) < OPEN_MS ? shown : null;
}

// The `settings.menu` block of n8n's webhook (decisionSettings.js).
export async function decisionPart({ business, accountId, customer, conversation, languages }) {
  const { menu } = await menuFor(business.id, accountId);
  const nodes = menu.enabled ? await nodesFor(business.id, accountId, menu) : [];
  if (!nodes.length) return { enabled: false };
  const names = namesFor(business, customer);
  const shown = conversation.id ? shownMenu(conversation.automation_state) : null;
  const isLast = shown ? await repo.menuWasLast(business.id, conversation.id) : false;
  const { keywords, normalized } = cleanKeywords(menu.keywords);
  const perLanguage = (text) => Object.fromEntries(languages.map((l) => [l, text(l)]));
  return {
    enabled: true,
    keywords,
    keywords_normalized: normalized,
    show_on_greeting: menu.showOnGreeting,
    show_when_lost: menu.showWhenLost,
    handoff_when_lost: menu.handoffWhenLost,
    max_lost: MAX_LOST,
    // What the customer has in front of them. is_last: nothing else was sent since.
    shown: shown ? { menu_id: shown.menu_id, options: shown.options, language: shown.language ?? null, is_last: isLast, lost_count: isLast ? shown.lost_count ?? 0 : 0 } : null,
    // Added under the answer of an option.
    back_hint: perLanguage(backLine),
    menus: nodes.map((node) => ({
      id: node.id,
      // What the customer gets (sent by the backend; here for the dashboard's test).
      texts: perLanguage((language) => renderMenu(node, { language, defaultLanguage: business.default_language, names })),
      options: node.options.map((o) => ({
        id: o.id,
        action: o.action,
        labels: o.labels,
        texts: o.action === 'reply' ? Object.fromEntries(Object.entries(o.texts).map(([l, text]) => [l, fillTemplate(text, names)])) : {},
        faq_id: o.faqId ?? null,
      })),
    })),
  };
}

export function createMenusService({ outbound }) {
  return {
    // Sends a list and remembers what the customer sees. lost = the bot didn't
    // understand their message. Returns { sent, duplicate }.
    // 409 MENU_ALREADY_SHOWN: this message was written before the same list
    // went out (two quick messages), so the customer just got it.
    async show(ctx, { menu_id: menuId, language: asked, lost }, key) {
      const { business } = ctx;
      const conversation = await prisma.conversations.findFirst({ where: { business_id: business.id, id: ctx.conversationId } });
      if (!conversation) throw errors.notFound('Conversation');
      const accountId = conversation.whatsapp_account_id;
      const { menu } = await menuFor(business.id, accountId);
      const nodes = menu.enabled ? await nodesFor(business.id, accountId, menu) : [];
      if (!nodes.length) throw new AppError(422, 'MENU_OFF', 'The chat menu is switched off on this WhatsApp number.');
      // A submenu removed a moment ago: the main menu.
      const node = nodes.find((n) => n.id === menuId) ?? nodes[0];
      const [customer, event] = await Promise.all([
        prisma.customers.findFirst({ where: { business_id: business.id, id: conversation.customer_id } }),
        ctx.eventId ? prisma.webhook_events.findFirst({ where: { business_id: business.id, id: ctx.eventId }, include: { message: true } }) : null,
      ]);
      const language = asked ?? customer?.language ?? business.default_language;

      const { created } = await outbound.sendText(business.id, conversation.id, {
        body: null,
        senderType: 'automation',
        automationSource: 'menu',
        webhookEventId: ctx.eventId,
        idempotencyKey: key,
        prepare: async (trx) => {
          const state = await getState(trx, business.id, conversation.id);
          const before = shownMenu(state);
          if (before?.menu_id === node.id && event?.message && event.message.created_at <= new Date(before.shown_at)) {
            throw errors.conflict('MENU_ALREADY_SHOWN', 'This menu was just sent.');
          }
          const wasLast = before ? await repo.menuWasLast(business.id, conversation.id, { trx }) : false;
          await setState(trx, business.id, conversation.id, {
            ...state,
            menu: {
              menu_id: node.id,
              options: node.options.map((o) => o.id),
              language,
              shown_at: new Date().toISOString(),
              lost_count: lost ? (wasLast ? before.lost_count ?? 0 : 0) + 1 : 0,
            },
          });
          return renderMenu(node, { language, defaultLanguage: business.default_language, names: namesFor(business, customer), lost });
        },
      });
      return { sent: true, duplicate: !created };
    },
  };
}

// What is used when the business wrote nothing (shown in grey on the page).
export const menuDefaults = () => Object.fromEntries(
  Object.entries({ header: 'menuHeader', footer: 'menuFooter', back: 'menuBack' })
    .map(([name, textKey]) => [name, Object.fromEntries(LANGUAGES.map((l) => [l, botText(textKey, l)]))]),
);
