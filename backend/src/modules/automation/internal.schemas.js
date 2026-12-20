import { z } from 'zod';
import { LANGUAGES } from '../../lib/languages.js';

// n8n builds keys as "<event_id>:<step>", e.g. "4f6c…:welcome".
export const internalIdempotencyKey = z.string().regex(/^[A-Za-z0-9_.:-]{8,200}$/);

// Which automation produced a reply: shown in the inbox, used for stats later.
const automationSource = z.string().regex(/^[a-z0-9_.-]{1,40}$/, 'Use lowercase letters, digits, "_", "." or "-" (max 40)');

export const sendBody = z.object({
  type: z.literal('text'),
  text: z.string().trim().min(1).max(4096),
  automation_source: automationSource,
  reply_to_message_id: z.string().max(200).nullish(), // accepted for the contract, quoting comes later
  // M10: the FAQ or keyword rule that produced this reply (automation_source
  // "faq" / "keyword"), so its "times sent" counter goes up once it's stored.
  automation_ref: z.uuid().nullish(),
}).strict();

export const errorBody = z.object({
  event_id: z.uuid().nullish(), // informative: the token's event is the one recorded
  workflow_name: z.string().max(200).nullish(),
  workflow_execution_id: z.string().max(100).nullish(),
  node_name: z.string().max(200).nullish(),
  error_code: z.string().regex(/^[A-Za-z0-9_.-]{1,60}$/),
  message: z.string().trim().min(1).max(2000),
  severity: z.enum(['warning', 'error']).default('error'),
  fallback_sent: z.boolean().default(false),
  details: z.record(z.string(), z.unknown()).nullish()
    .refine((d) => !d || JSON.stringify(d).length <= 4000, 'details is too large (max 4000 characters as JSON)'),
}).strict();

export const ackBody = z.object({
  event_id: z.uuid().nullish(),
  result: z.string().regex(/^[a-z0-9_.-]{1,40}$/),
}).strict();

// Workflow 90 (n8n's error workflow) doesn't have a context token: n8n gives
// it only the failed execution's metadata. These reports go to the API logs.
export const workflowErrorBody = z.object({
  workflow_name: z.string().max(200).nullish(),
  workflow_id: z.string().max(100).nullish(),
  workflow_execution_id: z.string().max(100).nullish(),
  node_name: z.string().max(200).nullish(),
  message: z.string().max(2000).nullish(),
  execution_url: z.string().max(500).nullish(),
}).strict();

// GET /welcome?language=fr (M8)
export const welcomeQuery = z.object({
  language: z.enum(LANGUAGES).optional(),
});

// POST /customer/language (M8, workflow 10)
// only_if_empty: save a *detected* language only if none is saved yet, so a
// guess never overwrites what the customer chose.
export const customerLanguageBody = z.object({
  language: z.enum(LANGUAGES),
  only_if_empty: z.boolean().default(false),
}).strict();

// GET /away?language=fr (M9)
export const awayQuery = z.object({
  language: z.enum(LANGUAGES).optional(),
});

// POST /automation/match (M10, workflows 50 and 40)
export const matchBody = z.object({
  text: z.string().max(4096).nullish().transform((v) => v ?? ''),
  language: z.enum(LANGUAGES).nullish().transform((v) => v ?? null),
}).strict();

// GET /faqs?language=fr (M10): every FAQ for the conversation's number, for
// workflows that want their own logic (the AI step later).
export const faqsQuery = z.object({
  language: z.enum(LANGUAGES).optional(),
});

// POST /conversation/handoff (M12, workflow 70): the automation hands the
// conversation to a person. reason: why ("keyword:Talk to someone", "menu",
// "error"...). rule_id: the keyword rule that asked for it; its own reply (if
// it has one) is sent instead of the number's handoff text.
export const handoffBody = z.object({
  reason: z.string().trim().min(1).max(200),
  language: z.enum(LANGUAGES).nullish().transform((v) => v ?? null),
  rule_id: z.uuid().nullish().transform((v) => v ?? null),
  send_message: z.boolean().default(true),
}).strict();
