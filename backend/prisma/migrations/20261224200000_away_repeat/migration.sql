-- "Send at most once every 4 hours" is about the same away message during the
-- same absence. These two columns let the bot see that it is a new one:
-- the "I'm away" switch was turned on again, or the other text applies now.

-- When "I'm away" was last switched on. NULL = never since this column exists.
ALTER TABLE availability_profiles
    ADD COLUMN manual_away_since timestamp with time zone;

-- Which away text last_away_sent_at is about. NULL = sent before this column existed.
ALTER TABLE conversations
    ADD COLUMN last_away_kind text,
    ADD CONSTRAINT conversations_last_away_kind_check CHECK (last_away_kind IN ('out_of_hours', 'manual_away'));
