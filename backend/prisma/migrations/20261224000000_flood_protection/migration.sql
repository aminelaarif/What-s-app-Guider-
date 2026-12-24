-- Spam protection: a customer who floods the bot is paused for a while.
--
-- Their messages are still stored and shown in the inbox; they are just not
-- sent to n8n, so there is no Gemini call and no reply. This adds:
--   * flood_settings: the limits, per WhatsApp number (or shared by "All numbers")
--   * conversations.bot_paused_until: the bot is quiet in this chat until then
--   * conversations.flood_counted_from: older messages no longer count (set when
--     a pause ends or a person hands the chat back, so the customer starts fresh)

CREATE TABLE flood_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    business_id uuid NOT NULL,
    -- NULL = shared by every number without its own settings.
    whatsapp_account_id uuid,
    enabled boolean DEFAULT true NOT NULL,
    -- One customer: more messages than this pauses the bot in their chat.
    max_per_minute integer DEFAULT 10 NOT NULL,
    max_per_hour integer DEFAULT 60 NOT NULL,
    pause_minutes integer DEFAULT 15 NOT NULL,
    -- One short message to the customer when the pause starts.
    send_notice boolean DEFAULT true NOT NULL,
    -- { "fr": "...", "ar-TN": "..." }. Missing language = the platform's own text.
    messages jsonb DEFAULT '{}'::jsonb NOT NULL,
    -- The whole WhatsApp number, all customers together: above this, the bot
    -- answers with keyword rules and FAQs only (no Gemini).
    number_max_per_minute integer DEFAULT 60 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT flood_settings_business_id_foreign FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE,
    CONSTRAINT flood_settings_account_foreign FOREIGN KEY (business_id, whatsapp_account_id)
        REFERENCES whatsapp_accounts(business_id, id) ON DELETE CASCADE,
    CONSTRAINT flood_settings_minute_check CHECK (max_per_minute BETWEEN 3 AND 100),
    CONSTRAINT flood_settings_hour_check CHECK (max_per_hour BETWEEN 10 AND 1000 AND max_per_hour >= max_per_minute),
    CONSTRAINT flood_settings_pause_check CHECK (pause_minutes BETWEEN 1 AND 1440),
    CONSTRAINT flood_settings_number_check CHECK (number_max_per_minute BETWEEN 10 AND 1000),
    CONSTRAINT flood_settings_messages_check CHECK (jsonb_typeof(messages) = 'object')
);
CREATE UNIQUE INDEX flood_settings_shared_unique ON flood_settings (business_id) WHERE whatsapp_account_id IS NULL;
CREATE UNIQUE INDEX flood_settings_account_unique ON flood_settings (whatsapp_account_id) WHERE whatsapp_account_id IS NOT NULL;

ALTER TABLE conversations ADD COLUMN bot_paused_until timestamp with time zone;
ALTER TABLE conversations ADD COLUMN flood_counted_from timestamp with time zone;

-- Two more lines in a chat's history.
ALTER TABLE conversation_assignments DROP CONSTRAINT conversation_assignments_action_check;
ALTER TABLE conversation_assignments ADD CONSTRAINT conversation_assignments_action_check
    CHECK (action IN ('assigned', 'unassigned', 'handoff_to_human', 'returned_to_bot', 'status_changed', 'bot_paused', 'bot_unpaused'));
