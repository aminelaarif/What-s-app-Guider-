import { z } from 'zod';
import { LANGUAGES } from '../../lib/languages.js';
import { rangeMinutes } from './hours.calc.js';
import { AWAY_KINDS } from './availability.service.js';

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM, e.g. 09:00');
const date = z.iso.date({ error: 'Use YYYY-MM-DD' });
const MAX_RANGES_PER_DAY = 4;

// ?accountId=<uuid> edits that number's own settings; no accountId = the shared settings ("All numbers").
export const scopeQuery = z.object({
  accountId: z.uuid({ error: 'Invalid account id' }).optional(),
});
export const ownScopeQuery = z.object({
  accountId: z.uuid({ error: 'Invalid account id' }),
});

const range = z.object({ day: z.int().min(0).max(6), opens: time, closes: time }).strict()
  .refine((r) => r.opens !== r.closes, { message: 'Opening and closing times must differ.', path: ['closes'] });

const holiday = z.object({
  name: z.string().trim().min(1, 'Give the holiday a name.').max(80),
  startsOn: date,
  endsOn: date,
  opens: time.nullish().transform((v) => v ?? null),
  closes: time.nullish().transform((v) => v ?? null),
}).strict()
  .refine((h) => h.endsOn >= h.startsOn, { message: 'The last day must be on or after the first day.', path: ['endsOn'] })
  .refine((h) => (h.opens === null) === (h.closes === null), { message: 'Give both times, or none for closed all day.', path: ['closes'] })
  .refine((h) => h.opens === null || h.opens !== h.closes, { message: 'Opening and closing times must differ.', path: ['closes'] });

// Two ranges on the same day must not overlap (09:00–13:00 and 12:00–18:00).
function overlappingDay(weekly) {
  for (let day = 0; day <= 6; day++) {
    const ranges = weekly.filter((r) => r.day === day).map((r) => rangeMinutes(r.opens, r.closes)).sort((a, b) => a[0] - b[0]);
    if (ranges.length > MAX_RANGES_PER_DAY) return { day, message: `At most ${MAX_RANGES_PER_DAY} time ranges per day.` };
    for (let i = 1; i < ranges.length; i++) if (ranges[i][0] < ranges[i - 1][1]) return { day, message: 'Time ranges on the same day overlap.' };
  }
  return null;
}

// PUT /availability/hours
export const putHoursBody = z.object({
  hoursEnabled: z.boolean(),
  weekly: z.array(range).max(7 * MAX_RANGES_PER_DAY),
  holidays: z.array(holiday).max(100),
}).strict().superRefine((body, ctx) => {
  const problem = overlappingDay(body.weekly);
  if (problem) ctx.addIssue({ code: 'custom', message: problem.message, path: ['weekly', problem.day] });
});

const awayMessage = z.object({
  kind: z.enum(AWAY_KINDS),
  language: z.enum(LANGUAGES),
  body: z.string().trim().min(1, 'Write a message, or remove this language.').max(1000),
  isEnabled: z.boolean(),
}).strict();

// PUT /availability/away
export const putAwayBody = z.object({
  manualAway: z.object({
    on: z.boolean(),
    until: z.iso.datetime({ offset: true, error: 'Use an ISO date and time' }).nullish().transform((v) => v ?? null),
  }).strict(),
  awayIntervalMinutes: z.int().min(15).max(10080),
  // M10: FAQs and keyword rules still answer while closed or away (the away message follows).
  repliesWhenClosed: z.boolean().optional(),
  messages: z.array(awayMessage).max(AWAY_KINDS.length * LANGUAGES.length)
    .refine((items) => new Set(items.map((m) => `${m.kind}:${m.language}`)).size === items.length, 'Each language can appear only once per kind.'),
}).strict();
