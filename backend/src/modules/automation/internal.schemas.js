import { z } from 'zod';
import { LANGUAGES } from '../../lib/languages.js';
import { EXTRACT_FIELDS, INTENTS, LANGUAGE_SOURCES, SENTIMENTS, SOURCES } from '../ai/ai.service.js';

// n8n builds keys as "<event_id>:<step>", e.g. "4f6c…:welcome".
export const internalIdempotencyKey = z.string().regex(/^[A-Za-z0-9_.:-]{8,200}$/);

// Which automation produced a reply: shown in the inbox, used for stats later.
const automationSource = z.string().regex(/^[a-z0-9_.-]{1,40}$/, 'Use lowercase letters, digits, "_", "." or "-" (max 40)');

export const sendBody = z.object({
  type: z.literal('text'),
  text: z.string().trim().min(1).max(4096),
  automation_source: automationSource,
  reply_to_message_id: z.string().max(200).nullish(), // accepted for the contract, quoting comes later
  // The FAQ or keyword rule behind this reply (automation_source "faq" /
  // "keyword", "menu" = a menu option that sends an FAQ, or "ai" = Gemini's own reply based on an FAQ), so its "times
  // sent" counter goes up once it's stored.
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

// POST /conversation/handoff (M12): the automation hands the
// conversation to a person. reason: why ("keyword:Talk to someone", "menu",
// "error"...). rule_id: the keyword rule that asked for it; its own reply (if
// it has one) is sent instead of the number's handoff text.
export const handoffBody = z.object({
  reason: z.string().trim().min(1).max(200),
  language: z.enum(LANGUAGES).nullish().transform((v) => v ?? null),
  rule_id: z.uuid().nullish().transform((v) => v ?? null),
  send_message: z.boolean().default(true),
}).strict();

// POST /orders/ask, /orders and /orders/cancel: what n8n understood of the order so far.
const orderDetail = (max) => z.string().trim().max(max).nullish().transform((v) => v || null);
const orderDetails = {
  language: z.enum(LANGUAGES).nullish().transform((v) => v ?? null),
  items: orderDetail(1000),
  address: orderDetail(1000),
  customer_name: orderDetail(200),
};
export const orderAskBody = z.object({
  ...orderDetails,
  // The customer already said what they want: ask for the address only.
  only_address: z.boolean().default(false),
}).strict();
export const orderBody = z.object({
  ...orderDetails,
  // A location pin.
  latitude: z.number().min(-90).max(90).nullish().transform((v) => v ?? null),
  longitude: z.number().min(-180).max(180).nullish().transform((v) => v ?? null),
  // Add to the order the team hasn't decided yet, instead of a new one.
  update: z.boolean().default(false),
}).strict();
export const orderCancelBody = z.object({ language: z.enum(LANGUAGES).nullish().transform((v) => v ?? null) }).strict();

// POST /menu/show: "main" or the id of a submenu's option.
export const menuShowBody = z.object({
  menu_id: z.union([z.literal('main'), z.uuid()]).default('main'),
  language: z.enum(LANGUAGES).nullish().transform((v) => v ?? null),
  // The bot didn't understand the customer: says so above the list.
  lost: z.boolean().default(false),
}).strict();

// POST /ai/analysis: what n8n understood from the event's message, and what it did.
// source: ai (Gemini), fallback (n8n's keyword rules), rules (a fixed check, no AI needed).
const entityValue = z.union([z.string().trim().max(200), z.number().finite(), z.null()]);
export const analysisBody = z.object({
  source: z.enum(SOURCES),
  language: z.enum(LANGUAGES).nullish().transform((v) => v ?? null),
  language_source: z.enum(LANGUAGE_SOURCES).nullish().transform((v) => v ?? null),
  intent: z.enum(INTENTS),
  match: z.object({
    kind: z.enum(['keyword', 'faq']),
    id: z.uuid(),
    confidence: z.number().min(0).max(1).nullish().transform((v) => v ?? null),
  }).strict().nullish().transform((v) => v ?? null),
  confidence: z.number().min(0).max(1).nullish().transform((v) => v ?? null),
  wants_human: z.boolean().default(false),
  entities: z.partialRecord(z.enum(EXTRACT_FIELDS), entityValue).default({})
    .transform((e) => Object.fromEntries(Object.entries(e).filter(([, v]) => v !== null && v !== ''))),
  sentiment: z.enum(SENTIMENTS).nullish().transform((v) => v ?? null),
  urgent: z.boolean().default(false),
  summary: z.string().trim().max(300).nullish().transform((v) => v || null),
  // What n8n did, in order: e.g. ["welcome", "faq", "away"].
  actions: z.array(z.string().regex(/^[a-z0-9_.-]{1,40}$/)).max(10).default([]),
  model: z.string().max(100).nullish().transform((v) => v ?? null),
  latency_ms: z.int().min(0).max(600_000).nullish().transform((v) => v ?? null),
  error: z.string().max(300).nullish().transform((v) => v ?? null),
}).strict();
