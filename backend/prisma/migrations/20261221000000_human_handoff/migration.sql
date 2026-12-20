-- M12: human handoff and assignments.
--
-- conversations already has the handoff columns since M1 (handling_mode,
-- assigned_member_id, handoff_at, handoff_reason, bot_resume_at). This adds:
--   * conversation_assignments: the history of who handled a conversation
--     (assigned, unassigned, handed to a person, given back to the bot, status)
--   * handoff_settings: per WhatsApp number (or shared by "All numbers"), the
--     text the bot sends when it hands over, and when the bot takes back a
--     conversation nobody answered
--   * keyword rules can now hand over to a person (action_type = 'handoff')

CREATE TABLE conversation_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    business_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    -- The member this entry is about (the new assignee), when there is one.
    member_id uuid,
    action text NOT NULL,
    from_value text,
    to_value text,
    -- Who did it: a member (dashboard), the automation (n8n) or the system (auto-resume job).
    actor_type text NOT NULL,
    actor_member_id uuid,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT conversation_assignments_business_id_foreign FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE,
    CONSTRAINT conversation_assignments_conversation_foreign FOREIGN KEY (business_id, conversation_id)
        REFERENCES conversations(business_id, id) ON DELETE CASCADE,
    CONSTRAINT conversation_assignments_member_foreign FOREIGN KEY (business_id, member_id)
        REFERENCES business_members(business_id, id),
    CONSTRAINT conversation_assignments_actor_foreign FOREIGN KEY (business_id, actor_member_id)
        REFERENCES business_members(business_id, id),
    CONSTRAINT conversation_assignments_action_check CHECK (action IN ('assigned', 'unassigned', 'handoff_to_human', 'returned_to_bot', 'status_changed')),
    CONSTRAINT conversation_assignments_actor_type_check CHECK (actor_type IN ('member', 'automation', 'system')),
    CONSTRAINT conversation_assignments_note_check CHECK (note IS NULL OR char_length(note) <= 300)
);
CREATE INDEX conversation_assignments_conversation_idx ON conversation_assignments (business_id, conversation_id, created_at);

-- Handoff settings. whatsapp_account_id NULL = shared by every number without its own.
-- messages: { "<language>": "<text>" }. An empty or missing language falls back
-- to the business default language, then to the platform's built-in text.
CREATE TABLE handoff_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    business_id uuid NOT NULL,
    whatsapp_account_id uuid,
    -- Send a confirmation ("A member of our team will answer you shortly") when the bot hands over.
    send_message boolean DEFAULT true NOT NULL,
    messages jsonb DEFAULT '{}'::jsonb NOT NULL,
    -- The bot answers again after this many hours without a reply from the team (NULL = never).
    auto_resume_hours integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT handoff_settings_business_id_foreign FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE,
    CONSTRAINT handoff_settings_account_foreign FOREIGN KEY (business_id, whatsapp_account_id)
        REFERENCES whatsapp_accounts(business_id, id) ON DELETE CASCADE,
    CONSTRAINT handoff_settings_resume_check CHECK (auto_resume_hours IS NULL OR auto_resume_hours BETWEEN 1 AND 168),
    CONSTRAINT handoff_settings_messages_check CHECK (jsonb_typeof(messages) = 'object')
);
CREATE UNIQUE INDEX handoff_settings_shared_unique ON handoff_settings (business_id) WHERE whatsapp_account_id IS NULL;
CREATE UNIQUE INDEX handoff_settings_account_unique ON handoff_settings (whatsapp_account_id) WHERE whatsapp_account_id IS NOT NULL;

-- "Needs a person" in the inbox, and the auto-resume job.
CREATE INDEX conversations_human_idx ON conversations (business_id, assigned_member_id)
    WHERE handling_mode = 'human' AND status <> 'resolved';
CREATE INDEX conversations_bot_resume_idx ON conversations (bot_resume_at)
    WHERE handling_mode = 'human' AND bot_resume_at IS NOT NULL;

-- Keyword rules: "when a customer writes 'employee', hand over to a person".
ALTER TABLE keyword_rules DROP CONSTRAINT keyword_rules_action_type_check;
ALTER TABLE keyword_rules ADD CONSTRAINT keyword_rules_action_type_check CHECK (action_type IN ('reply_text', 'handoff'));
