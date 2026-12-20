import { z } from 'zod';
import { LANGUAGES } from '../../lib/languages.js';
import { normalize } from '../../lib/textNormalize.js';
import { MATCH_TYPES } from './matcher.js';

const MAX_KEYWORDS = 30;
const uniqueLanguages = (items) => new Set(items.map((i) => i.language)).size === items.length;

// "prix", "9adeh", "قداش"... A keyword made only of symbols or emoji can't be
// matched (normalize() removes them), so it's refused with a clear message.
const keyword = z.string().trim().min(1).max(60)
  .refine((k) => normalize(k).length > 0, 'This keyword has only symbols or emoji. Use letters or digits.');

const common = {
  // null = answers on every number ("All numbers"); an id = only on that number.
  accountId: z.uuid({ error: 'Invalid account id' }).nullable().default(null),
  keywords: z.array(keyword).min(1, 'Add at least one keyword.').max(MAX_KEYWORDS, `At most ${MAX_KEYWORDS} keywords.`),
  matchType: z.enum(MATCH_TYPES).default('contains_any'),
  priority: z.int().min(0).max(100).default(0),
  isEnabled: z.boolean().default(true),
};

const faqTranslation = z.object({
  language: z.enum(LANGUAGES),
  question: z.string().trim().min(1, 'Write the question.').max(200),
  answer: z.string().trim().min(1, 'Write the answer.').max(2000),
}).strict();

// POST /faqs, PUT /faqs/:id
export const faqBody = z.object({
  ...common,
  translations: z.array(faqTranslation).min(1, 'Write the question and answer in at least one language.').max(LANGUAGES.length)
    .refine(uniqueLanguages, 'Each language can appear only once.'),
}).strict();

const ruleReply = z.object({
  language: z.enum(LANGUAGES),
  body: z.string().trim().min(1, 'Write the reply.').max(2000),
}).strict();

// POST /keyword-rules, PUT /keyword-rules/:id
export const ruleBody = z.object({
  ...common,
  name: z.string().trim().min(1, 'Give the rule a name.').max(80),
  // M12: handoff = hand the conversation to a person. Its replies are
  // optional: without them the number's handoff text is sent.
  actionType: z.enum(['reply_text', 'handoff']).default('reply_text'),
  replies: z.array(ruleReply).max(LANGUAGES.length)
    .refine(uniqueLanguages, 'Each language can appear only once.'),
}).strict().superRefine((rule, ctx) => {
  if (rule.actionType === 'reply_text' && rule.replies.length === 0) {
    ctx.addIssue({ code: 'custom', path: ['replies'], message: 'Write the reply in at least one language.' });
  }
});

export const enabledBody = z.object({ isEnabled: z.boolean() }).strict();

export const idParams = z.looseObject({
  id: z.uuid({ error: 'Invalid id' }),
});

// GET /faqs?accountId= : no accountId = every item; an id = what answers on that number.
export const listQuery = z.object({
  accountId: z.uuid({ error: 'Invalid account id' }).optional(),
});

// POST /automation/test-match
export const testMatchBody = z.object({
  text: z.string().trim().min(1, 'Write a message to test.').max(1000),
  accountId: z.uuid({ error: 'Invalid account id' }).nullish().transform((v) => v ?? null),
  language: z.enum(LANGUAGES).nullish().transform((v) => v ?? null),
}).strict();
