// Queries for availability profiles and their hours, holidays and away texts (M9).
// Tenant rule: businessId always comes first and is in every WHERE.
//
// Scope: accountId null = the business's shared settings ("All numbers");
// an account id = that number's own settings.
import { prisma } from '../../lib/db.js';
import { manualAwayActive } from './hours.calc.js';

const WITH_CHILDREN = {
  business_hours: { orderBy: [{ day_of_week: 'asc' }, { opens_at: 'asc' }] },
  business_holidays: { orderBy: [{ starts_on: 'asc' }, { name: 'asc' }] },
  away_messages: { orderBy: [{ kind: 'asc' }, { language: 'asc' }] },
};

// Postgres `time` and `date` come back from Prisma as Date objects at 1970-01-01 / midnight UTC.
export const timeToText = (d) => (d ? d.toISOString().slice(11, 16) : null);
export const textToTime = (s) => (s ? new Date(`1970-01-01T${s}:00.000Z`) : null);
export const dateToText = (d) => d.toISOString().slice(0, 10);
const textToDate = (s) => new Date(`${s}T00:00:00.000Z`);

export function findProfile(businessId, accountId, { trx } = {}) {
  return (trx ?? prisma).availability_profiles.findFirst({
    where: { business_id: businessId, whatsapp_account_id: accountId ?? null },
    include: WITH_CHILDREN,
  });
}

// All profiles of a business (shared + each number's own), for the "all numbers" view.
export function listProfiles(businessId) {
  return prisma.availability_profiles.findMany({ where: { business_id: businessId }, include: WITH_CHILDREN });
}

// The settings a number actually uses: its own, else the shared ones, else none (defaults).
export async function effectiveProfile(businessId, accountId, { trx } = {}) {
  const own = accountId ? await findProfile(businessId, accountId, { trx }) : null;
  if (own) return { profile: own, usesShared: false };
  return { profile: await findProfile(businessId, null, { trx }), usesShared: Boolean(accountId) };
}

// The profile to edit for this scope, created if missing. A number's new
// profile starts as a copy of the shared settings, so "use own settings"
// begins from what the number was already doing.
export async function ensureProfile(businessId, accountId, { trx }) {
  const existing = await findProfile(businessId, accountId, { trx });
  if (existing) return existing;
  const shared = accountId ? await findProfile(businessId, null, { trx }) : null;
  const created = await trx.availability_profiles.create({
    data: {
      business_id: businessId,
      whatsapp_account_id: accountId ?? null,
      hours_enabled: shared?.hours_enabled ?? false,
      manual_away: shared?.manual_away ?? false,
      manual_away_until: shared?.manual_away_until ?? null,
      manual_away_since: shared?.manual_away_since ?? null,
      away_interval_minutes: shared?.away_interval_minutes ?? 240,
      replies_when_closed: shared?.replies_when_closed ?? true,
    },
  });
  if (shared) {
    const base = { business_id: businessId, profile_id: created.id };
    await trx.business_hours.createMany({
      data: shared.business_hours.map((h) => ({ ...base, day_of_week: h.day_of_week, opens_at: h.opens_at, closes_at: h.closes_at })),
    });
    await trx.business_holidays.createMany({
      data: shared.business_holidays.map((h) => ({
        ...base, name: h.name, starts_on: h.starts_on, ends_on: h.ends_on, opens_at: h.opens_at, closes_at: h.closes_at,
      })),
    });
    await trx.away_messages.createMany({
      data: shared.away_messages.map((m) => ({ ...base, kind: m.kind, language: m.language, body: m.body, is_enabled: m.is_enabled })),
    });
  }
  return findProfile(businessId, accountId, { trx });
}

// Saves the "Opening hours" page: the on/off switch, the week and the holidays.
export async function replaceHours(businessId, profileId, { hoursEnabled, weekly, holidays }, { trx }) {
  const base = { business_id: businessId, profile_id: profileId };
  await trx.availability_profiles.updateMany({
    where: { business_id: businessId, id: profileId },
    data: { hours_enabled: hoursEnabled, updated_at: new Date() },
  });
  await trx.business_hours.deleteMany({ where: base });
  await trx.business_hours.createMany({
    data: weekly.map((r) => ({ ...base, day_of_week: r.day, opens_at: textToTime(r.opens), closes_at: textToTime(r.closes) })),
  });
  await trx.business_holidays.deleteMany({ where: base });
  await trx.business_holidays.createMany({
    data: holidays.map((h) => ({
      ...base, name: h.name, starts_on: textToDate(h.startsOn), ends_on: textToDate(h.endsOn), opens_at: textToTime(h.opens), closes_at: textToTime(h.closes),
    })),
  });
}

// Saves the "Away messages" page: the manual switch, the interval and the texts.
// Switching "I'm away" on starts a new absence (manual_away_since); saving the
// page again while it is already on doesn't.
export async function replaceAway(businessId, profileId, { manualAway, awayIntervalMinutes, repliesWhenClosed, messages }, { trx }) {
  const base = { business_id: businessId, profile_id: profileId };
  const before = await trx.availability_profiles.findFirst({ where: { business_id: businessId, id: profileId } });
  const wasAway = manualAwayActive({ on: before?.manual_away, until: before?.manual_away_until }, Date.now());
  await trx.availability_profiles.updateMany({
    where: { business_id: businessId, id: profileId },
    data: {
      manual_away: manualAway.on,
      ...(manualAway.on && !wasAway ? { manual_away_since: new Date() } : {}),
      manual_away_until: manualAway.on && manualAway.until ? new Date(manualAway.until) : null,
      away_interval_minutes: awayIntervalMinutes,
      // M10: left as it is when the request doesn't say.
      ...(repliesWhenClosed === undefined ? {} : { replies_when_closed: repliesWhenClosed }),
      updated_at: new Date(),
    },
  });
  await trx.away_messages.deleteMany({ where: base });
  await trx.away_messages.createMany({
    data: messages.map((m) => ({ ...base, kind: m.kind, language: m.language, body: m.body, is_enabled: m.isEnabled })),
  });
}

// Back to the shared settings: the number's own rows go with its profile (ON DELETE CASCADE).
export async function deleteOwnProfile(businessId, accountId, { trx } = {}) {
  const { count } = await (trx ?? prisma).availability_profiles.deleteMany({
    where: { business_id: businessId, whatsapp_account_id: accountId },
  });
  return count > 0;
}
