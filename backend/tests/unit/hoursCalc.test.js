// M9: the "is the business open now?" calculator.
// Africa/Tunis has no DST (UTC+1 all year); Europe/Paris has DST, to check the jumps.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeAvailability, formatMoment, zonedToUtc } from '../../src/modules/availability/hours.calc.js';
import { awayRecentlySent, fillAwayText } from '../../src/modules/availability/availability.service.js';

const TUNIS = 'Africa/Tunis';
const at = (iso) => new Date(iso).getTime();
const iso = (d) => (d ? d.toISOString() : null);

// Mon–Fri 09:00–13:00 and 15:00–19:00, Saturday 18:00–02:00 (past midnight), Sunday closed.
const WEEK = [
  ...[1, 2, 3, 4, 5].flatMap((day) => [{ day, opens: '09:00', closes: '13:00' }, { day, opens: '15:00', closes: '19:00' }]),
  { day: 6, opens: '18:00', closes: '02:00' },
];
const status = (now, extra = {}) => computeAvailability({ now: at(now), timezone: TUNIS, hoursEnabled: true, weekly: WEEK, ...extra });

describe('opening hours calculator', () => {
  it('no opening hours = always open', () => {
    const s = computeAvailability({ now: at('2026-12-20T03:00:00Z'), timezone: TUNIS, hoursEnabled: false, weekly: WEEK });
    assert.equal(s.state, 'always_open');
    assert.equal(s.isOpen, true);
    assert.equal(s.awayKind, null);
  });

  it('open inside a range, with the closing time (Tunis = UTC+1)', () => {
    const s = status('2026-12-21T09:30:00Z'); // Monday 10:30 in Tunis
    assert.equal(s.state, 'open');
    assert.equal(s.isOpen, true);
    assert.equal(iso(s.closesAt), '2026-12-21T12:00:00.000Z'); // 13:00 Tunis
    assert.equal(s.nextOpenAt, null);
    assert.equal(s.awayKind, null);
  });

  it('closed during the lunch break of a split shift, opens again at 15:00', () => {
    const s = status('2026-12-21T12:30:00Z'); // Monday 13:30
    assert.equal(s.state, 'closed');
    assert.equal(s.awayKind, 'out_of_hours');
    assert.equal(iso(s.nextOpenAt), '2026-12-21T14:00:00.000Z');
  });

  it('closing time is exclusive, opening time inclusive', () => {
    assert.equal(status('2026-12-21T12:00:00Z').isOpen, false); // 13:00 exactly
    assert.equal(status('2026-12-21T08:00:00Z').isOpen, true); // 09:00 exactly
  });

  it('an overnight range keeps the business open after midnight, into Sunday', () => {
    const s = status('2026-12-27T00:30:00Z'); // Sunday 01:30, from Saturday 18:00–02:00
    assert.equal(s.isOpen, true);
    assert.equal(iso(s.closesAt), '2026-12-27T01:00:00.000Z'); // 02:00 Sunday
    const later = status('2026-12-27T02:00:00Z'); // Sunday 03:00
    assert.equal(later.isOpen, false);
    assert.equal(iso(later.nextOpenAt), '2026-12-28T08:00:00.000Z', 'Monday 09:00');
  });

  it('ranges that touch at midnight are one opening (closes_at is the real end)', () => {
    const weekly = [{ day: 1, opens: '20:00', closes: '00:00' }, { day: 2, opens: '00:00', closes: '03:00' }];
    const s = computeAvailability({ now: at('2026-12-21T21:00:00Z'), timezone: TUNIS, hoursEnabled: true, weekly });
    assert.equal(iso(s.closesAt), '2026-12-22T02:00:00.000Z'); // Tuesday 03:00
  });

  it('a holiday closes the whole day; the next opening skips it', () => {
    const holidays = [{ name: 'Eid', startsOn: '2026-12-21', endsOn: '2026-12-22', opens: null, closes: null }];
    const s = status('2026-12-21T09:30:00Z', { holidays });
    assert.equal(s.state, 'holiday');
    assert.deepEqual(s.holiday, { name: 'Eid' });
    assert.equal(s.awayKind, 'out_of_hours');
    assert.equal(iso(s.nextOpenAt), '2026-12-23T08:00:00.000Z', 'Wednesday 09:00');
  });

  it('a holiday with special hours replaces the day\'s hours', () => {
    const holidays = [{ name: 'Ramadan', startsOn: '2026-12-21', endsOn: '2026-12-21', opens: '20:00', closes: '23:30' }];
    assert.equal(status('2026-12-21T09:30:00Z', { holidays }).isOpen, false);
    const evening = status('2026-12-21T20:00:00Z', { holidays }); // 21:00
    assert.equal(evening.isOpen, true);
    assert.equal(iso(evening.closesAt), '2026-12-21T22:30:00.000Z');
  });

  it('closed every day = closed, with no next opening', () => {
    const s = computeAvailability({ now: at('2026-12-21T09:30:00Z'), timezone: TUNIS, hoursEnabled: true, weekly: [] });
    assert.equal(s.state, 'closed');
    assert.equal(s.nextOpenAt, null);
  });

  it('manual away wins over the hours, and ends by itself', () => {
    const manualAway = { on: true, until: '2026-12-21T10:00:00Z' };
    const s = status('2026-12-21T09:30:00Z', { manualAway });
    assert.equal(s.state, 'away');
    assert.equal(s.isOpen, false, 'the hours are paused');
    assert.equal(s.closesAt, null);
    assert.equal(s.awayKind, 'manual_away');
    assert.equal(iso(s.awayUntil), '2026-12-21T10:00:00.000Z');
    assert.equal(status('2026-12-21T10:00:00Z', { manualAway }).state, 'open', 'ended');
    assert.equal(status('2027-06-01T09:30:00Z', { manualAway: { on: true, until: null } }).state, 'away', 'no end = until switched off');
    assert.equal(computeAvailability({ now: at('2026-12-21T03:00:00Z'), timezone: TUNIS, hoursEnabled: false, manualAway }).awayKind, 'manual_away');
  });

  it('manual away says when the business is really back', () => {
    const away = (until, extra) => status('2026-12-21T09:30:00Z', { manualAway: { on: true, until }, ...extra });
    // Monday 10:30 Tunis, open 09:00-13:00 and from 15:00 (see WEEK).
    assert.equal(iso(away('2026-12-21T10:00:00Z').nextOpenAt), '2026-12-21T10:00:00.000Z', 'ends while open');
    assert.equal(iso(away('2026-12-21T12:30:00Z').nextOpenAt), '2026-12-21T14:00:00.000Z', 'ends while closed: the next opening');
    assert.equal(away(null).nextOpenAt, null, 'no end = unknown');
    assert.equal(iso(away(null).scheduleNextOpenAt), '2026-12-21T14:00:00.000Z', 'the hours are still there');
    assert.equal(iso(away('2027-03-01T09:00:00Z').nextOpenAt), '2027-03-01T09:00:00.000Z', 'further than two weeks');
    assert.equal(iso(away('2026-12-21T12:30:00Z', { hoursEnabled: false }).nextOpenAt), '2026-12-21T12:30:00.000Z');
  });

  describe('a timezone with DST (Europe/Paris)', () => {
    const PARIS = 'Europe/Paris';
    const daily = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, opens: '09:00', closes: '18:00' }));
    const paris = (now, weekly = daily) => computeAvailability({ now: at(now), timezone: PARIS, hoursEnabled: true, weekly });

    it('uses UTC+1 in winter and UTC+2 in summer', () => {
      assert.equal(iso(paris('2026-01-15T07:30:00Z').nextOpenAt), '2026-01-15T08:00:00.000Z');
      assert.equal(iso(paris('2026-07-15T06:30:00Z').nextOpenAt), '2026-07-15T07:00:00.000Z');
    });

    it('the day the clocks go forward (29 March 2026)', () => {
      // Saturday evening: next opening is Sunday 09:00 CEST = 07:00 UTC.
      assert.equal(iso(paris('2026-03-28T20:00:00Z').nextOpenAt), '2026-03-29T07:00:00.000Z');
      // An overnight range across the jump (22:00–04:00) lasts one hour less.
      const s = paris('2026-03-28T23:00:00Z', [{ day: 6, opens: '22:00', closes: '04:00' }]);
      assert.equal(s.isOpen, true);
      assert.equal(iso(s.closesAt), '2026-03-29T02:00:00.000Z');
    });

    it('the day the clocks go back (25 October 2026)', () => {
      assert.equal(iso(paris('2026-10-24T20:00:00Z').nextOpenAt), '2026-10-25T08:00:00.000Z');
    });

    it('a time skipped by the jump moves forward with it', () => {
      assert.equal(new Date(zonedToUtc(PARIS, { year: 2026, month: 3, day: 29 }, 150)).toISOString(), '2026-03-29T01:30:00.000Z');
    });
  });
});

describe('away message helpers', () => {
  it('formats {{opens_at}} in the customer\'s language and the business timezone', () => {
    const now = at('2026-12-21T20:00:00Z'); // Monday 21:00 Tunis
    const tomorrow = new Date('2026-12-22T08:00:00Z');
    assert.equal(formatMoment(tomorrow, { timezone: TUNIS, language: 'fr', now }), 'demain à 09:00');
    assert.equal(formatMoment(tomorrow, { timezone: TUNIS, language: 'en', now }), 'tomorrow at 09:00');
    assert.equal(formatMoment(tomorrow, { timezone: TUNIS, language: 'ar-TN', now }), 'غدوة على 09:00');
    assert.equal(formatMoment(new Date('2026-12-21T21:30:00Z'), { timezone: TUNIS, language: 'en', now }), 'today at 22:30');
    assert.equal(formatMoment(new Date('2026-12-24T08:00:00Z'), { timezone: TUNIS, language: 'fr', now }), 'jeudi à 09:00');
    assert.equal(formatMoment(new Date('2027-01-04T08:00:00Z'), { timezone: TUNIS, language: 'en', now }), 'Monday 4 January at 09:00');
  });

  it('fills the away text', () => {
    const business = { name: 'Padel Club', timezone: TUNIS };
    const status = { nextOpenAt: new Date('2026-12-22T08:00:00Z'), awayUntil: null };
    const text = fillAwayText('Bonjour {{customer_name}}, {{business_name}} est fermé. Retour {{opens_at}}.', {
      language: 'fr', business, customerName: 'Sami', status, now: at('2026-12-21T20:00:00Z'),
    });
    assert.equal(text, 'Bonjour Sami, Padel Club est fermé. Retour demain à 09:00.');
    // No next opening known: the placeholder disappears without leaving "Retour ."
    assert.equal(fillAwayText('Fermé. Retour {{opens_at}}.', { language: 'fr', business, status: { nextOpenAt: null } }), 'Fermé. Retour.');
  });

  it('knows when an away message went out recently', () => {
    const now = at('2026-12-21T20:00:00Z');
    assert.equal(awayRecentlySent({ last_away_sent_at: new Date(now - 60 * 60_000) }, { minutes: 240 }, now), true);
    assert.equal(awayRecentlySent({ last_away_sent_at: new Date(now - 5 * 60 * 60_000) }, { minutes: 240 }, now), false);
    assert.equal(awayRecentlySent({ last_away_sent_at: null }, { minutes: 240 }, now), false);

    const hourAgo = { last_away_sent_at: new Date(now - 60 * 60_000), last_away_kind: 'manual_away' };
    const limit = (over) => ({ minutes: 240, kind: 'manual_away', since: new Date(now - 2 * 60 * 60_000), ...over });
    assert.equal(awayRecentlySent(hourAgo, limit(), now), true, 'same absence');
    assert.equal(awayRecentlySent(hourAgo, limit({ since: new Date(now - 60_000) }), now), false, 'switched on again');
    assert.equal(awayRecentlySent(hourAgo, limit({ kind: 'out_of_hours', since: null }), now), false, 'the other message');
  });
});
