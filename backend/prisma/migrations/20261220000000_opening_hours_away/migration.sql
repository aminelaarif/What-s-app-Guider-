-- M9: opening hours, holidays and away messages, per WhatsApp number.
--
-- An "availability profile" holds everything for one scope:
--   whatsapp_account_id IS NULL  → the business's shared settings ("All numbers")
--   whatsapp_account_id = <id>   → this number's own settings
-- A number without its own profile follows the shared one. Hours, holidays and
-- away texts hang off the profile, so deleting a number's profile (going back
-- to the shared settings) removes its own rows in one go.
CREATE TABLE availability_profiles (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    business_id uuid NOT NULL,
    whatsapp_account_id uuid,
    -- Off = no opening hours: the business counts as open all the time.
    hours_enabled boolean DEFAULT false NOT NULL,
    -- The manual "I'm away" switch, until a time or (NULL) until switched off.
    manual_away boolean DEFAULT false NOT NULL,
    manual_away_until timestamp with time zone,
    -- An away message is sent at most once per conversation in this many minutes.
    away_interval_minutes integer DEFAULT 240 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT availability_profiles_business_id_foreign FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE,
    CONSTRAINT availability_profiles_account_foreign FOREIGN KEY (business_id, whatsapp_account_id)
        REFERENCES whatsapp_accounts(business_id, id) ON DELETE CASCADE,
    CONSTRAINT availability_profiles_business_id_id_unique UNIQUE (business_id, id),
    CONSTRAINT availability_profiles_interval_check CHECK (away_interval_minutes BETWEEN 15 AND 10080)
);
-- One shared profile per business, one profile per number.
CREATE UNIQUE INDEX availability_profiles_shared_unique ON availability_profiles (business_id) WHERE whatsapp_account_id IS NULL;
CREATE UNIQUE INDEX availability_profiles_account_unique ON availability_profiles (whatsapp_account_id) WHERE whatsapp_account_id IS NOT NULL;

-- Weekly opening hours. Several rows per day = split shifts (09:00–13:00 and
-- 15:00–22:00). closes_at <= opens_at means "past midnight" (18:00–02:00).
-- A day with no rows is closed.
CREATE TABLE business_hours (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    business_id uuid NOT NULL,
    profile_id uuid NOT NULL,
    day_of_week smallint NOT NULL,
    opens_at time without time zone NOT NULL,
    closes_at time without time zone NOT NULL,
    CONSTRAINT business_hours_profile_foreign FOREIGN KEY (business_id, profile_id)
        REFERENCES availability_profiles(business_id, id) ON DELETE CASCADE,
    CONSTRAINT business_hours_day_check CHECK (day_of_week BETWEEN 0 AND 6),
    CONSTRAINT business_hours_range_check CHECK (opens_at <> closes_at)
);
CREATE INDEX business_hours_profile_idx ON business_hours (profile_id, day_of_week);

-- Holidays and closures (one day or several). No hours = closed all day;
-- with hours = special opening hours on those days (e.g. Ramadan).
CREATE TABLE business_holidays (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    business_id uuid NOT NULL,
    profile_id uuid NOT NULL,
    name text NOT NULL,
    starts_on date NOT NULL,
    ends_on date NOT NULL,
    opens_at time without time zone,
    closes_at time without time zone,
    CONSTRAINT business_holidays_profile_foreign FOREIGN KEY (business_id, profile_id)
        REFERENCES availability_profiles(business_id, id) ON DELETE CASCADE,
    CONSTRAINT business_holidays_dates_check CHECK (ends_on >= starts_on),
    CONSTRAINT business_holidays_name_check CHECK (char_length(name) BETWEEN 1 AND 80),
    CONSTRAINT business_holidays_hours_check CHECK (
        (opens_at IS NULL AND closes_at IS NULL) OR (opens_at IS NOT NULL AND closes_at IS NOT NULL AND opens_at <> closes_at))
);
CREATE INDEX business_holidays_profile_idx ON business_holidays (profile_id, starts_on);

-- Away texts: one per profile, kind and language.
--   out_of_hours  sent when a customer writes while the business is closed
--   manual_away   sent while the manual "I'm away" switch is on
CREATE TABLE away_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    business_id uuid NOT NULL,
    profile_id uuid NOT NULL,
    kind text NOT NULL,
    language text NOT NULL,
    body text NOT NULL,
    is_enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT away_messages_profile_foreign FOREIGN KEY (business_id, profile_id)
        REFERENCES availability_profiles(business_id, id) ON DELETE CASCADE,
    CONSTRAINT away_messages_profile_kind_language_unique UNIQUE (profile_id, kind, language),
    CONSTRAINT away_messages_kind_check CHECK (kind = ANY (ARRAY['out_of_hours'::text, 'manual_away'::text])),
    CONSTRAINT away_messages_language_check CHECK (language = ANY (ARRAY['ar'::text, 'ar-TN'::text, 'fr'::text, 'en'::text])),
    CONSTRAINT away_messages_body_check CHECK (char_length(body) BETWEEN 1 AND 1000)
);
