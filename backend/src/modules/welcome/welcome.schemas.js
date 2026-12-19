import { z } from 'zod';
import { LANGUAGES } from '../../lib/languages.js';

const item = z.object({
  language: z.enum(LANGUAGES),
  body: z.string().trim().min(1, 'Write a message, or remove this language.').max(1000),
  isEnabled: z.boolean(),
}).strict();

// PUT /welcome-messages: every language in one document.
export const putWelcomeBody = z.object({
  items: z.array(item).max(LANGUAGES.length)
    .refine((items) => new Set(items.map((i) => i.language)).size === items.length, 'Each language can appear only once.'),
  // Send the numbered language list before the welcome (businesses.welcome_ask_language).
  askLanguage: z.boolean().optional(),
}).strict();
