// Opening hours and away messages (M9): turning database rows into what the
// dashboard and n8n need, and deciding whether an away message goes out.
import { fillTemplate } from '../../lib/template.js';
import { computeAvailability, formatMoment, zonedParts, zonedToUtc } from './hours.calc.js';
import * as repo from './availability.repository.js';
import { dateToText, timeToText } from './availability.repository.js';

export const AWAY_KINDS = ['out_of_hours', 'manual_away'];
export const AWAY_PLACEHOLDERS = ['customer_name', 'business_name', 'opens_at', 'away_until'];
export const DEFAULT_AWAY_INTERVAL_MINUTES = 240;

// The settings of one profile, as the API returns them. No profile = defaults
// (no opening hours = always open, no away texts).
export function toSettingsDto(profile) {
  return {
    hoursEnabled: profile?.hours_enabled ?? false,
    weekly: (profile?.business_hours ?? []).map((h) => ({ day: h.day_of_week, opens: timeToText(h.opens_at), closes: timeToText(h.closes_at) })),
    holidays: (profile?.business_holidays ?? []).map((h) => ({
      name: h.name, startsOn: dateToText(h.starts_on), endsOn: dateToText(h.ends_on), opens: timeToText(h.opens_at), closes: timeToText(h.closes_at),
    })),
    manualAway: { on: profile?.manual_away ?? false, until: profile?.manual_away_until?.toISOString() ?? null },
    awayIntervalMinutes: profile?.away_interval_minutes ?? DEFAULT_AWAY_INTERVAL_MINUTES,
    // M10: do FAQs and keyword rules still answer while closed or away?
    repliesWhenClosed: profile?.replies_when_closed ?? true,
    awayMessages: (profile?.away_messages ?? []).map((m) => ({ kind: m.kind, language: m.language, body: m.body, isEnabled: m.is_enabled })),
  };
}

export function statusFor(business, settings, now = Date.now()) {
  return computeAvailability({
    now,
    timezone: business.timezone,
    hoursEnabled: settings.hoursEnabled,
    weekly: settings.weekly,
    holidays: settings.holidays,
    manualAway: settings.manualAway,
  });
}

const iso = (d) => (d ? d.toISOString() : null);
export function toStatusDto(status) {
  return {
    state: status.state,
    isOpen: status.isOpen,
    isAway: status.isAway,
    awayKind: status.awayKind,
    closesAt: iso(status.closesAt),
    nextOpenAt: iso(status.nextOpenAt),
    awayUntil: iso(status.awayUntil),
    holiday: status.holiday,
  };
}

// The scope's settings + live status, in one object (used by routes, events and n8n).
export async function availabilityFor(business, accountId, { trx, now = Date.now() } = {}) {
  const { profile, usesShared } = await repo.effectiveProfile(business.id, accountId, { trx });
  const settings = toSettingsDto(profile);
  return { settings, usesShared, hasOwn: Boolean(accountId) && !usesShared, status: statusFor(business, settings, now) };
}

// Same order as welcome texts: the customer's language, the business default, any text that is on.
export function pickAwayMessage(messages, { kind, language, defaultLanguage }) {
  const enabled = messages.filter((m) => m.kind === kind && m.isEnabled && m.body.trim());
  return enabled.find((m) => m.language === language) ?? enabled.find((m) => m.language === defaultLanguage) ?? enabled[0] ?? null;
}

// {{opens_at}} = when the business opens next, {{away_until}} = when manual away ends,
// both in the text's language and the business's timezone ("demain à 09:00").
export function fillAwayText(body, { language, business, customerName, status, now = Date.now() }) {
  const moment = (date) => formatMoment(date, { timezone: business.timezone, language, now });
  return fillTemplate(body, {
    customer_name: customerName,
    business_name: business.name,
    opens_at: moment(status.nextOpenAt),
    away_until: moment(status.awayUntil),
  });
}

// Was an away message sent to this conversation less than `minutes` ago?
export function awayRecentlySent(conversation, minutes, now = Date.now()) {
  const last = conversation?.last_away_sent_at;
  return Boolean(last) && new Date(last).getTime() > now - minutes * 60_000;
}

// Should this message get an away message? (→ flags.away_allowed). Returns the reason when not.
export function awayDecision({ availability, conversation, language, defaultLanguage, now = Date.now() }) {
  const kind = availability.status.awayKind;
  if (!kind) return { allowed: false, kind: null, reason: 'open' };
  const message = pickAwayMessage(availability.settings.awayMessages, { kind, language, defaultLanguage });
  if (!message) return { allowed: false, kind, reason: 'no_text' };
  if (awayRecentlySent(conversation, availability.settings.awayIntervalMinutes, now)) return { allowed: false, kind, reason: 'recently_sent' };
  return { allowed: true, kind, reason: null, message };
}

// Example values for the dashboard preview: the real next opening when known,
// otherwise "tomorrow at 09:00".
export function placeholderExamples(business, status, languages, now = Date.now()) {
  const today = zonedParts(now, business.timezone);
  const tomorrow9 = new Date(zonedToUtc(business.timezone, today, 1440 + 9 * 60));
  const examples = {};
  for (const language of languages) {
    examples[language] = {
      opens_at: formatMoment(status.nextOpenAt ?? tomorrow9, { timezone: business.timezone, language, now }),
      away_until: formatMoment(status.awayUntil ?? tomorrow9, { timezone: business.timezone, language, now }),
    };
  }
  return examples;
}
