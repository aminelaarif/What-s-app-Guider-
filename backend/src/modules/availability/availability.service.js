// Opening hours and away messages (M9): turning database rows into what the
// dashboard and n8n need. n8n decides whether an away message goes out.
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
    scheduleNextOpenAt: iso(status.scheduleNextOpenAt),
  };
}

// The away texts that apply now: { kind, messages }. With only one of the two
// messages written, it is used for both cases, so customers never get silence.
// A message that is written but switched off stays off. kind = whose texts they are.
export function awayTextsFor(business, settings, awayKind) {
  if (!awayKind) return { kind: null, messages: [] };
  const written = (kind) => settings.awayMessages.filter((m) => m.kind === kind && m.body.trim() && business.enabled_languages.includes(m.language));
  const other = AWAY_KINDS.find((k) => k !== awayKind);
  const kind = !written(awayKind).length && written(other).length ? other : awayKind;
  return { kind, messages: written(kind).filter((m) => m.isEnabled) };
}

// The scope's settings + live status, in one object (used by routes, events and n8n).
export async function availabilityFor(business, accountId, { trx, now = Date.now() } = {}) {
  const { profile, usesShared } = await repo.effectiveProfile(business.id, accountId, { trx });
  const settings = toSettingsDto(profile);
  const status = statusFor(business, settings, now);
  const awayTexts = awayTextsFor(business, settings, status.awayKind);
  return {
    settings,
    usesShared,
    hasOwn: Boolean(accountId) && !usesShared,
    status,
    awayTexts: awayTexts.messages,
    // When may an away message go out again? See awayRecentlySent.
    awayLimit: {
      minutes: settings.awayIntervalMinutes,
      kind: awayTexts.kind,
      since: status.awayKind === 'manual_away' ? profile?.manual_away_since ?? null : null,
    },
  };
}

// {{opens_at}} = when the business is back, {{away_until}} = when "I'm away" ends
// (or the next opening, when the away text is used while closed), both in the text's language and the business's timezone ("demain à 09:00").
export function fillAwayText(body, { language, business, customerName, status, now = Date.now() }) {
  const moment = (date) => formatMoment(date, { timezone: business.timezone, language, now });
  return fillTemplate(body, {
    customer_name: customerName,
    business_name: business.name,
    opens_at: moment(status.nextOpenAt),
    away_until: moment(status.awayUntil ?? status.nextOpenAt),
  });
}

// "tomorrow at 09:00": when the business is back, in `language`. '' = open, or not known.
export function backAtText(business, status, language, now = Date.now()) {
  return status.awayKind ? formatMoment(status.nextOpenAt, { timezone: business.timezone, language, now }) : '';
}

// Did this conversation already get this away message less than `minutes` ago?
// Not the same message, so it may go out: the other kind applies now (closed ↔
// "I'm away"), or "I'm away" was switched on again (since) after the last one.
// outbound.service.js checks the same rule in SQL when the message is sent.
export function awayRecentlySent(conversation, { minutes, kind = null, since = null }, now = Date.now()) {
  if (!conversation?.last_away_sent_at) return false;
  const last = new Date(conversation.last_away_sent_at).getTime();
  if (kind && conversation.last_away_kind !== kind) return false;
  if (since && last < new Date(since).getTime()) return false;
  return last > now - minutes * 60_000;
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
