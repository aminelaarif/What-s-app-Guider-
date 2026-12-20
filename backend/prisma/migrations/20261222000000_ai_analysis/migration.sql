-- AI message analysis in n8n (Google Gemini).
--
-- The backend no longer reads message text. n8n receives every setting of the
-- WhatsApp number in the webhook, decides what to do (fixed checks, then one
-- Gemini call, or the keyword fallback when Gemini is unavailable) and reports
-- its decision here. This adds:
--   * ai_settings: per WhatsApp number (or shared by "All numbers"), what the
--     AI should know about the business and how sure it must be to answer
--   * message_analyses: what n8n understood from each customer message, shown
--     in the dashboard (thread panel, inbox chips, AI usage)

CREATE TABLE ai_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    business_id uuid NOT NULL,
    -- NULL = shared by every number without its own settings.
    whatsapp_account_id uuid,
    -- Off = n8n never calls Gemini for this number; the keyword fallback answers.
    enabled boolean DEFAULT true NOT NULL,
    -- "We are a padel club in Sousse with 6 courts..." Sent to the AI with every message.
    business_description text DEFAULT '' NOT NULL,
    -- Extra rules for the AI: "Never promise a booking, a person confirms it."
    instructions text DEFAULT '' NOT NULL,
    -- Below this, the AI's pick is ignored (0.30 to 0.95).
    min_confidence numeric(3, 2) DEFAULT 0.60 NOT NULL,
    -- When the AI finds no answer: hand the conversation to a person.
    handoff_when_unsure boolean DEFAULT false NOT NULL,
    -- Details the AI pulls out of messages: date, time, party_size, customer_name, product_or_service.
    extract_fields text[] DEFAULT ARRAY['date', 'time', 'party_size', 'customer_name', 'product_or_service']::text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ai_settings_business_id_foreign FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE,
    CONSTRAINT ai_settings_account_foreign FOREIGN KEY (business_id, whatsapp_account_id)
        REFERENCES whatsapp_accounts(business_id, id) ON DELETE CASCADE,
    CONSTRAINT ai_settings_description_check CHECK (char_length(business_description) <= 2000),
    CONSTRAINT ai_settings_instructions_check CHECK (char_length(instructions) <= 2000),
    CONSTRAINT ai_settings_confidence_check CHECK (min_confidence BETWEEN 0.30 AND 0.95),
    CONSTRAINT ai_settings_fields_check CHECK (extract_fields <@ ARRAY['date', 'time', 'party_size', 'customer_name', 'product_or_service']::text[])
);
CREATE UNIQUE INDEX ai_settings_shared_unique ON ai_settings (business_id) WHERE whatsapp_account_id IS NULL;
CREATE UNIQUE INDEX ai_settings_account_unique ON ai_settings (whatsapp_account_id) WHERE whatsapp_account_id IS NOT NULL;

-- One row per analysed customer message. n8n may retry: one row per event.
CREATE TABLE message_analyses (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    business_id uuid NOT NULL,
    webhook_event_id uuid NOT NULL,
    message_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    whatsapp_account_id uuid NOT NULL,
    -- ai = Gemini answered; fallback = keyword rules in n8n (Gemini off, failed or rate-limited); rules = a fixed check decided, no AI needed.
    source text NOT NULL,
    language text,
    -- How the language was decided: choice (answer to the language list), request ("english please"), saved, detected, default.
    language_source text,
    intent text NOT NULL,
    match_kind text,
    match_id uuid,
    confidence numeric(3, 2),
    wants_human boolean DEFAULT false NOT NULL,
    entities jsonb DEFAULT '{}'::jsonb NOT NULL,
    sentiment text,
    urgent boolean DEFAULT false NOT NULL,
    summary text,
    -- What n8n did: e.g. ["welcome", "faq", "away"].
    actions text[] DEFAULT ARRAY[]::text[] NOT NULL,
    model text,
    latency_ms integer,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT message_analyses_business_id_foreign FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE,
    CONSTRAINT message_analyses_event_foreign FOREIGN KEY (business_id, webhook_event_id)
        REFERENCES webhook_events(business_id, id) ON DELETE CASCADE,
    CONSTRAINT message_analyses_message_foreign FOREIGN KEY (business_id, message_id)
        REFERENCES messages(business_id, id) ON DELETE CASCADE,
    CONSTRAINT message_analyses_conversation_foreign FOREIGN KEY (business_id, conversation_id)
        REFERENCES conversations(business_id, id) ON DELETE CASCADE,
    CONSTRAINT message_analyses_account_foreign FOREIGN KEY (business_id, whatsapp_account_id)
        REFERENCES whatsapp_accounts(business_id, id) ON DELETE CASCADE,
    CONSTRAINT message_analyses_source_check CHECK (source IN ('ai', 'fallback', 'rules')),
    CONSTRAINT message_analyses_language_source_check CHECK (language_source IS NULL OR language_source IN ('choice', 'request', 'saved', 'detected', 'default')),
    CONSTRAINT message_analyses_intent_check CHECK (intent IN ('greeting', 'question', 'handoff_request', 'language_change', 'booking_request', 'complaint', 'thanks_bye', 'other')),
    CONSTRAINT message_analyses_match_check CHECK ((match_kind IS NULL AND match_id IS NULL) OR (match_kind IN ('keyword', 'faq') AND match_id IS NOT NULL)),
    CONSTRAINT message_analyses_confidence_check CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1),
    CONSTRAINT message_analyses_sentiment_check CHECK (sentiment IS NULL OR sentiment IN ('positive', 'neutral', 'negative')),
    CONSTRAINT message_analyses_summary_check CHECK (summary IS NULL OR char_length(summary) <= 300),
    CONSTRAINT message_analyses_entities_check CHECK (jsonb_typeof(entities) = 'object')
);
CREATE UNIQUE INDEX message_analyses_event_unique ON message_analyses (business_id, webhook_event_id);
CREATE INDEX message_analyses_conversation_idx ON message_analyses (business_id, conversation_id, created_at DESC);
-- AI usage per number and per day (dashboard).
CREATE INDEX message_analyses_usage_idx ON message_analyses (business_id, whatsapp_account_id, created_at);
