// Is the business open right now? (M9). Pure functions, no database: easy to
// unit-test with any "now" and any timezone.
//
// The schedule is written in the business's local time ("09:00–18:00 in
// Africa/Tunis"), but servers and the database think in UTC instants. So we:
//   1. find today's date in the business's timezone,
//   2. turn every opening range from yesterday to two weeks ahead into real
//      UTC instants (this is where DST is handled, by Intl),
//   3. merge ranges that touch (18:00–24:00 + 00:00–02:00 = one evening),
//   4. look where "now" falls.
//
// Inputs use plain values, the same shape the API returns:
//   weekly:   [{ day: 0-6 (0 = Sunday), opens: '09:00', closes: '18:00' }]
//             closes <= opens means past midnight ('18:00'–'02:00').
//   holidays: [{ name, startsOn: '2026-12-25', endsOn: '2026-12-26', opens: null, closes: null }]
//             no hours = closed all day; with hours = special hours on those days.

const DAY_MS = 86_400_000;
const LOOK_AHEAD_DAYS = 15;

const formatters = new Map();
function partsFormatter(timeZone) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

// The wall-clock date and time in `timeZone` at instant `ms`.
export function zonedParts(ms, timeZone) {
  const p = Object.fromEntries(partsFormatter(timeZone).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { year: +p.year, month: +p.month, day: +p.day, hour: +p.hour, minute: +p.minute, second: +p.second };
}

// How far `timeZone` is ahead of UTC at instant `ms`, in ms (+1 h for Tunis).
function offsetMs(ms, timeZone) {
  const p = zonedParts(ms, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

// The UTC instant of a local wall-clock time. `minutes` may be ≥ 1440 (next day).
// A time that doesn't exist (skipped by a DST jump) moves forward with the jump.
export function zonedToUtc(timeZone, { year, month, day }, minutes) {
  const guess = Date.UTC(year, month - 1, day, 0, minutes);
  const first = offsetMs(guess, timeZone);
  const utc = guess - first;
  const second = offsetMs(utc, timeZone);
  return second === first ? utc : guess - second;
}

export const toMinutes = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

// [start, end] in minutes from the start of the day; end > 1440 = past midnight.
export function rangeMinutes(opens, closes) {
  const start = toMinutes(opens);
  let end = toMinutes(closes);
  if (end <= start) end += 1440;
  return [start, end];
}

const dateKey = ({ year, month, day }) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
function addDays(date, n) {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day) + n * DAY_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}
const weekday = (date) => new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();

export function holidayOn(holidays, date) {
  const key = dateKey(date);
  return holidays.find((h) => h.startsOn <= key && key <= h.endsOn) ?? null;
}

// The opening ranges of one local date: the holiday's hours if a holiday
// covers it, otherwise that weekday's hours.
function rangesFor(date, weekly, holidays) {
  const holiday = holidayOn(holidays, date);
  if (holiday) return holiday.opens && holiday.closes ? [{ opens: holiday.opens, closes: holiday.closes }] : [];
  const day = weekday(date);
  return weekly.filter((r) => r.day === day);
}

// Every opening period from yesterday to LOOK_AHEAD_DAYS ahead, as merged
// [startMs, endMs] UTC pairs, sorted.
export function openPeriods({ now, timezone, weekly, holidays }) {
  const today = zonedParts(now, timezone);
  const periods = [];
  for (let i = -1; i <= LOOK_AHEAD_DAYS; i++) {
    const date = addDays(today, i);
    for (const r of rangesFor(date, weekly, holidays)) {
      const [start, end] = rangeMinutes(r.opens, r.closes);
      periods.push([zonedToUtc(timezone, date, start), zonedToUtc(timezone, date, end)]);
    }
  }
  periods.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const p of periods) {
    const last = merged[merged.length - 1];
    if (last && p[0] <= last[1]) last[1] = Math.max(last[1], p[1]);
    else merged.push([...p]);
  }
  return merged;
}

// Manual away is on, and its end time (if any) hasn't passed.
export function manualAwayActive({ on, until }, now) {
  return Boolean(on) && (!until || new Date(until).getTime() > now);
}

// The status of one profile at `now`.
//   state:    'always_open' (no opening hours set) | 'open' | 'closed' | 'holiday' | 'away'
//   isOpen:   open according to the hours (manual away doesn't change it)
//   awayKind: which away message applies now: 'manual_away' | 'out_of_hours' | null
//   closesAt / nextOpenAt: Date or null (null = unknown / not within two weeks)
export function computeAvailability({ now = Date.now(), timezone, hoursEnabled, weekly = [], holidays = [], manualAway = {} }) {
  const nowMs = now instanceof Date ? now.getTime() : now;
  const away = manualAwayActive(manualAway, nowMs);
  const result = {
    state: 'always_open', isOpen: true, isAway: away, awayKind: away ? 'manual_away' : null,
    closesAt: null, nextOpenAt: null, holiday: null, awayUntil: away && manualAway.until ? new Date(manualAway.until) : null,
  };
  if (hoursEnabled) {
    const periods = openPeriods({ now: nowMs, timezone, weekly, holidays });
    const current = periods.find(([s, e]) => s <= nowMs && nowMs < e);
    const next = periods.find(([s]) => s > nowMs);
    const holiday = holidayOn(holidays, zonedParts(nowMs, timezone));
    result.isOpen = Boolean(current);
    result.closesAt = current ? new Date(current[1]) : null;
    result.nextOpenAt = current ? null : next ? new Date(next[0]) : null;
    result.holiday = holiday ? { name: holiday.name } : null;
    result.state = current ? 'open' : holiday ? 'holiday' : 'closed';
    if (!away && !current) result.awayKind = 'out_of_hours';
  }
  if (away) result.state = 'away';
  return result;
}

// ---- Words for {{opens_at}} / {{away_until}} in away messages ----------------

const TODAY = { en: 'today', fr: 'aujourd’hui', ar: 'اليوم', 'ar-TN': 'اليوم' };
const TOMORROW = { en: 'tomorrow', fr: 'demain', ar: 'غدًا', 'ar-TN': 'غدوة' };
const AT = { en: 'at', fr: 'à', ar: 'على الساعة', 'ar-TN': 'على' };
const LOCALE = { en: 'en-GB', fr: 'fr-FR', ar: 'ar-TN-u-nu-latn', 'ar-TN': 'ar-TN-u-nu-latn' };

// "tomorrow at 09:00", "lundi à 09:00", "غدوة على 09:00", "Monday 5 January at 09:00".
export function formatMoment(date, { timezone, language, now = Date.now() }) {
  if (!date) return '';
  const lang = LOCALE[language] ? language : 'en';
  const ms = date instanceof Date ? date.getTime() : new Date(date).getTime();
  const p = zonedParts(ms, timezone);
  const time = `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
  const today = zonedParts(now instanceof Date ? now.getTime() : now, timezone);
  const days = Math.round((Date.UTC(p.year, p.month - 1, p.day) - Date.UTC(today.year, today.month - 1, today.day)) / DAY_MS);
  let when;
  if (days === 0) when = TODAY[lang];
  else if (days === 1) when = TOMORROW[lang];
  else {
    const options = days < 7 ? { weekday: 'long' } : { weekday: 'long', day: 'numeric', month: 'long' };
    when = new Intl.DateTimeFormat(LOCALE[lang], { timeZone: timezone, ...options }).format(new Date(ms));
  }
  return `${when} ${AT[lang]} ${time}`;
}
