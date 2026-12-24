-- Orders: a customer writes that they want to buy something, the bot asks for
-- their details, and the answer becomes an order the team confirms or rejects.
--   * order_settings: on/off (off by default), order words and the four
--     messages, per WhatsApp number (or shared by "All numbers")
--   * orders: one row per order
-- While the bot waits for the details, conversations.automation_state holds
-- { "awaiting": "order_details", ... } (like the language list).

CREATE TABLE order_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    business_id uuid NOT NULL,
    -- NULL = shared by every number without its own settings.
    whatsapp_account_id uuid,
    enabled boolean DEFAULT false NOT NULL,
    -- Used when Gemini is off or not available. Empty = none (only Gemini spots orders).
    keywords text[] DEFAULT '{}'::text[] NOT NULL,
    keywords_normalized text[] DEFAULT '{}'::text[] NOT NULL,
    -- { "ask": { "fr": "..." }, "received": {...}, "confirmed": {...}, "rejected": {...} }
    -- Missing text = the platform's own.
    messages jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_settings_business_id_foreign FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE,
    CONSTRAINT order_settings_account_foreign FOREIGN KEY (business_id, whatsapp_account_id)
        REFERENCES whatsapp_accounts(business_id, id) ON DELETE CASCADE,
    CONSTRAINT order_settings_messages_check CHECK (jsonb_typeof(messages) = 'object')
);
CREATE UNIQUE INDEX order_settings_shared_unique ON order_settings (business_id) WHERE whatsapp_account_id IS NULL;
CREATE UNIQUE INDEX order_settings_account_unique ON order_settings (whatsapp_account_id) WHERE whatsapp_account_id IS NOT NULL;

CREATE TABLE orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    business_id uuid NOT NULL,
    whatsapp_account_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    -- The n8n event that created it: a retried workflow never makes a second order.
    -- No foreign key: events are deleted after 30 days, orders are kept.
    webhook_event_id uuid NOT NULL,
    -- #1, #2, #3... per business.
    number integer NOT NULL,
    status text DEFAULT 'new' NOT NULL,
    -- What n8n understood. Any of these can be missing: customer_messages has the customer's own words.
    items text,
    address text,
    customer_name text,
    latitude double precision,
    longitude double precision,
    -- [{ "type": "text", "text": "...", "at": "..." }], from the request to the details.
    customer_messages jsonb DEFAULT '[]'::jsonb NOT NULL,
    -- Language of the messages about this order.
    language text NOT NULL,
    reject_reason text,
    decided_at timestamp with time zone,
    decided_by_member_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT orders_business_id_foreign FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE,
    CONSTRAINT orders_account_foreign FOREIGN KEY (business_id, whatsapp_account_id)
        REFERENCES whatsapp_accounts(business_id, id) ON DELETE CASCADE,
    CONSTRAINT orders_customer_foreign FOREIGN KEY (business_id, customer_id)
        REFERENCES customers(business_id, id) ON DELETE CASCADE,
    CONSTRAINT orders_conversation_foreign FOREIGN KEY (business_id, conversation_id)
        REFERENCES conversations(business_id, id) ON DELETE CASCADE,
    CONSTRAINT orders_decided_by_foreign FOREIGN KEY (business_id, decided_by_member_id)
        REFERENCES business_members(business_id, id),
    CONSTRAINT orders_status_check CHECK (status IN ('new', 'confirmed', 'rejected')),
    CONSTRAINT orders_decided_check CHECK ((status = 'new') = (decided_at IS NULL)),
    CONSTRAINT orders_messages_check CHECK (jsonb_typeof(customer_messages) = 'array')
);
CREATE UNIQUE INDEX orders_number_unique ON orders (business_id, number);
CREATE UNIQUE INDEX orders_event_unique ON orders (business_id, webhook_event_id);
CREATE INDEX orders_list_idx ON orders (business_id, status, created_at DESC);

-- n8n can now report that a message is about an order.
ALTER TABLE message_analyses DROP CONSTRAINT message_analyses_intent_check;
ALTER TABLE message_analyses ADD CONSTRAINT message_analyses_intent_check
    CHECK (intent IN ('greeting', 'question', 'handoff_request', 'language_change', 'booking_request', 'order', 'complaint', 'thanks_bye', 'other'));
