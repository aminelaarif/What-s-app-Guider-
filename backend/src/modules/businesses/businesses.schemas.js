// Request validation for business routes.
import { z } from 'zod';
import { LANGUAGES } from '../../lib/languages.js';
import { isValidTimezone } from '../../lib/timezones.js';

const language = z.enum(LANGUAGES);
const timezone = z.string().refine(isValidTimezone, 'Unknown timezone (use an IANA name such as Africa/Tunis).');
const optionalText = (max) => z.string().trim().max(max).nullable().optional();

export const createBusinessBody = z.object({
  name: z.string().trim().min(2).max(120),
  industry: z.string().trim().max(50).optional(),
  timezone: timezone.optional(),
  defaultLanguage: language.optional(),
  enabledLanguages: z.array(language).min(1).max(LANGUAGES.length).optional(),
});

export const updateBusinessBody = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    industry: optionalText(50),
    timezone: timezone.optional(),
    defaultLanguage: language.optional(),
    enabledLanguages: z.array(language).min(1).max(LANGUAGES.length).optional(),
    phone: optionalText(30),
    email: z.email().max(254).nullable().optional(),
    address: optionalText(300),
    locationUrl: z.url({ protocol: /^https?$/ }).max(500).nullable().optional(),
    automationEnabled: z.boolean().optional(),
  })
  .strict();

export const businessIdParams = z.object({ businessId: z.uuid() });
