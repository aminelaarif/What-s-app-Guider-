-- Chat menus (M11): a numbered menu customers walk through by answering 1, 2, 3...
-- One menu tree per WhatsApp number (or shared by "All numbers").
-- The menu a customer is looking at is in conversations.automation_state, key "menu".
CREATE TABLE chat_menus (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    business_id uuid NOT NULL,
    -- NULL = shared by every number without its own menu.
    whatsapp_account_id uuid,
    enabled boolean DEFAULT false NOT NULL,
    -- Words that open the menu when a message is just that word.
    keywords text[] DEFAULT '{}'::text[] NOT NULL,
    keywords_normalized text[] DEFAULT '{}'::text[] NOT NULL,
    show_on_greeting boolean DEFAULT true NOT NULL,
    show_when_lost boolean DEFAULT true NOT NULL,
    handoff_when_lost boolean DEFAULT true NOT NULL,
    -- The line above the options: { "fr": "..." }. Missing = the platform's own.
    header jsonb DEFAULT '{}'::jsonb NOT NULL,
    -- [{ id, action, labels: {lang: text}, texts: {lang: text}, faqId, items: [...] }], checked by the API.
    items jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chat_menus_business_id_foreign FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE,
    CONSTRAINT chat_menus_account_foreign FOREIGN KEY (business_id, whatsapp_account_id)
        REFERENCES whatsapp_accounts(business_id, id) ON DELETE CASCADE,
    CONSTRAINT chat_menus_json_check CHECK (jsonb_typeof(header) = 'object' AND jsonb_typeof(items) = 'array')
);
CREATE UNIQUE INDEX chat_menus_shared_unique ON chat_menus (business_id) WHERE whatsapp_account_id IS NULL;
CREATE UNIQUE INDEX chat_menus_account_unique ON chat_menus (whatsapp_account_id) WHERE whatsapp_account_id IS NOT NULL;
