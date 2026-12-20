-- M10: FAQs and keyword rules, per WhatsApp number and per language.
--
-- Scope of every FAQ and rule:
--   whatsapp_account_id IS NULL  → it answers on every number ("All numbers")
--   whatsapp_account_id = <id>   → it answers only on that number
--
-- Keywords are shared by all languages (customers mix scripts: "prix",
-- "9adeh", "قداش"), while the text sent back exists once per language.
-- keywords_normalized holds the same keywords after normalize()
-- (src/lib/textNormalize.js), so matching compares like with like.

-- FAQs: a question and its answer, in each language the business writes.
-- This is also the shape the AI step (later) uses as its knowledge.
CREATE TABLE faq_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    business_id uuid NOT NULL,
    whatsapp_account_id uuid,
    keywords text[] DEFAULT '{}'::text[] NOT NULL,
    keywords_normalized text[] DEFAULT '{}'::text[] NOT NULL,
    match_type text DEFAULT 'contains_any' NOT NULL,
    priority integer DEFAULT 0 NOT NULL,
    is_enabled boolean DEFAULT true NOT NULL,
    hit_count integer DEFAULT 0 NOT NULL,
    last_hit_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT faq_items_business_id_foreign FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE,
    CONSTRAINT faq_items_account_foreign FOREIGN KEY (business_id, whatsapp_account_id)
        REFERENCES whatsapp_accounts(business_id, id) ON DELETE CASCADE,
    CONSTRAINT faq_items_business_id_id_unique UNIQUE (business_id, id),
    CONSTRAINT faq_items_match_type_check CHECK (match_type IN ('contains_any', 'exact', 'starts_with')),
    CONSTRAINT faq_items_priority_check CHECK (priority BETWEEN 0 AND 100)
);
CREATE INDEX faq_items_business_idx ON faq_items (business_id, is_enabled);

CREATE TABLE faq_translations (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    business_id uuid NOT NULL,
    faq_id uuid NOT NULL,
    language text NOT NULL,
    question text NOT NULL,
    answer text NOT NULL,
    CONSTRAINT faq_translations_faq_foreign FOREIGN KEY (business_id, faq_id)
        REFERENCES faq_items(business_id, id) ON DELETE CASCADE,
    CONSTRAINT faq_translations_faq_language_unique UNIQUE (faq_id, language),
    CONSTRAINT faq_translations_language_check CHECK (language IN ('ar', 'ar-TN', 'fr', 'en'))
);

-- Keyword rules: "when a message has one of these words, do this". In M10
-- the only action is reply_text; M11 (menus) and M12 (handoff) add more.
CREATE TABLE keyword_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    business_id uuid NOT NULL,
    whatsapp_account_id uuid,
    name text NOT NULL,
    keywords text[] DEFAULT '{}'::text[] NOT NULL,
    keywords_normalized text[] DEFAULT '{}'::text[] NOT NULL,
    match_type text DEFAULT 'contains_any' NOT NULL,
    priority integer DEFAULT 0 NOT NULL,
    action_type text DEFAULT 'reply_text' NOT NULL,
    is_enabled boolean DEFAULT true NOT NULL,
    hit_count integer DEFAULT 0 NOT NULL,
    last_hit_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT keyword_rules_business_id_foreign FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE,
    CONSTRAINT keyword_rules_account_foreign FOREIGN KEY (business_id, whatsapp_account_id)
        REFERENCES whatsapp_accounts(business_id, id) ON DELETE CASCADE,
    CONSTRAINT keyword_rules_business_id_id_unique UNIQUE (business_id, id),
    CONSTRAINT keyword_rules_match_type_check CHECK (match_type IN ('contains_any', 'exact', 'starts_with')),
    CONSTRAINT keyword_rules_priority_check CHECK (priority BETWEEN 0 AND 100),
    CONSTRAINT keyword_rules_action_type_check CHECK (action_type IN ('reply_text'))
);
CREATE INDEX keyword_rules_business_idx ON keyword_rules (business_id, is_enabled);

CREATE TABLE keyword_rule_replies (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    business_id uuid NOT NULL,
    rule_id uuid NOT NULL,
    language text NOT NULL,
    body text NOT NULL,
    CONSTRAINT keyword_rule_replies_rule_foreign FOREIGN KEY (business_id, rule_id)
        REFERENCES keyword_rules(business_id, id) ON DELETE CASCADE,
    CONSTRAINT keyword_rule_replies_rule_language_unique UNIQUE (rule_id, language),
    CONSTRAINT keyword_rule_replies_language_check CHECK (language IN ('ar', 'ar-TN', 'fr', 'en'))
);

-- M9 left this open: do FAQs and keyword rules still answer while a number is
-- closed (or away)? Yes by default; the away message is sent after the answer.
ALTER TABLE availability_profiles ADD COLUMN replies_when_closed boolean DEFAULT true NOT NULL;
