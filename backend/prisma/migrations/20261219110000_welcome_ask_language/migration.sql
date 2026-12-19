-- M8: ask a new customer to pick their language (numbered list) before the
-- welcome. Only used when the business has welcome texts in 2+ languages.
ALTER TABLE businesses ADD COLUMN welcome_ask_language boolean DEFAULT true NOT NULL;
