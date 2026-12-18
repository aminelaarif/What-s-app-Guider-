// Request validation for auth routes. Password strength is checked separately
// (passwordPolicy.js) so the error message can explain exactly what's wrong.
import { z } from 'zod';
import { LANGUAGES } from '../../lib/languages.js';
import { isValidTimezone } from '../../lib/timezones.js';
import { PASSWORD_MAX } from './passwordPolicy.js';

const email = z.email('Enter a valid email address.').trim().toLowerCase().max(254);

export const registerBody = z.object({
  email,
  password: z.string().max(PASSWORD_MAX),
  fullName: z.string().trim().min(2).max(120),
  businessName: z.string().trim().min(2).max(120),
  preferredLanguage: z.enum(LANGUAGES).optional(),
  businessTimezone: z.string().refine(isValidTimezone, 'Unknown timezone.').optional(),
  businessDefaultLanguage: z.enum(LANGUAGES).optional(),
});

export const loginBody = z.object({
  email,
  password: z.string().min(1).max(PASSWORD_MAX),
});

export const changePasswordBody = z.object({
  currentPassword: z.string().min(1).max(PASSWORD_MAX),
  newPassword: z.string().max(PASSWORD_MAX),
});

export const updateMeBody = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    preferredLanguage: z.enum(LANGUAGES).optional(),
  })
  .strict();
