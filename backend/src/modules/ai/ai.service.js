// AI message analysis: the settings n8n uses for each WhatsApp number, and
// turning n8n's reports into what the dashboard shows.
//
// The backend never reads message text. n8n receives the number's settings in
// every webhook, asks Google Gemini (or falls back to the keyword rules when
// Gemini is off, failing or rate-limited), acts, and reports its decision to
// POST /internal/v1/ai/analysis. Like opening hours and handoff, a number
// follows the shared settings ("All numbers") unless it has its own.
import * as repo from './ai.repository.js';

export const EXTRACT_FIELDS = ['date', 'time', 'party_size', 'customer_name', 'product_or_service'];
export const INTENTS = ['greeting', 'question', 'handoff_request', 'language_change', 'booking_request', 'order', 'complaint', 'thanks_bye', 'other'];
export const SOURCES = ['ai', 'fallback', 'rules'];
export const LANGUAGE_SOURCES = ['choice', 'request', 'saved', 'detected', 'default'];
export const SENTIMENTS = ['positive', 'neutral', 'negative'];

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  businessDescription: '',
  instructions: '',
  minConfidence: 0.6,
  handoffWhenUnsure: false,
  extractFields: EXTRACT_FIELDS,
});

export function toSettingsDto(row) {
  if (!row) return { ...DEFAULT_SETTINGS, extractFields: [...EXTRACT_FIELDS] };
  return {
    enabled: row.enabled,
    businessDescription: row.business_description,
    instructions: row.instructions,
    minConfidence: Number(row.min_confidence),
    handoffWhenUnsure: row.handoff_when_unsure,
    extractFields: EXTRACT_FIELDS.filter((f) => row.extract_fields.includes(f)),
  };
}

// The settings that apply on a number: its own, else the shared ones, else the defaults.
// accountId null = the shared settings themselves.
export async function settingsFor(businessId, accountId, { trx } = {}) {
  const { shared, own } = await repo.findSettingsRows(businessId, accountId, { trx });
  return { usesShared: !own, hasOwn: Boolean(own), settings: toSettingsDto(own ?? shared) };
}

export function toAnalysisDto(row) {
  if (!row) return null;
  return {
    id: row.id,
    messageId: row.message_id,
    source: row.source,
    language: row.language,
    languageSource: row.language_source,
    intent: row.intent,
    match: row.match_kind ? { kind: row.match_kind, id: row.match_id, confidence: row.confidence == null ? null : Number(row.confidence) } : null,
    confidence: row.confidence == null ? null : Number(row.confidence),
    wantsHuman: row.wants_human,
    entities: row.entities ?? {},
    sentiment: row.sentiment,
    urgent: row.urgent,
    summary: row.summary,
    actions: row.actions,
    model: row.model,
    latencyMs: row.latency_ms,
    error: row.error,
    createdAt: row.created_at,
  };
}
