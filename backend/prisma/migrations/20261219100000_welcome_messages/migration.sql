-- M8: welcome messages and the customer's reply language.

-- One welcome text per business and language. The same texts are used by all
-- of the business's WhatsApp numbers; "welcomed or not" is stored per customer,
-- and each number has its own customers, so each number greets a person once.
CREATE TABLE welcome_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    business_id uuid NOT NULL,
    language text NOT NULL,
    body text NOT NULL,
    is_enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT welcome_messages_business_id_foreign FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE,
    CONSTRAINT welcome_messages_business_language_unique UNIQUE (business_id, language),
    CONSTRAINT welcome_messages_language_check CHECK ((language = ANY (ARRAY['ar'::text, 'ar-TN'::text, 'fr'::text, 'en'::text]))),
    CONSTRAINT welcome_messages_body_check CHECK ((char_length(body) >= 1 AND char_length(body) <= 1000))
);

-- customers.language is the language automatic replies use for this person.
ALTER TABLE customers ADD CONSTRAINT customers_language_check
    CHECK ((language IS NULL OR language = ANY (ARRAY['ar'::text, 'ar-TN'::text, 'fr'::text, 'en'::text])));

-- Customers who wrote before M8 already know the business: count them as
-- welcomed, so turning welcome messages on doesn't greet old customers.
UPDATE customers SET welcomed_at = first_contact_at WHERE welcomed_at IS NULL;
