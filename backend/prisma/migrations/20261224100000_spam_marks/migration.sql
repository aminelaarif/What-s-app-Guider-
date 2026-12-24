-- Marks customers who flooded the bot, so the team can see who spammed.
-- Customers are per WhatsApp number, so the mark is too. It is only a label:
-- the bot still answers a marked customer (the pause is what stops it).
ALTER TABLE customers
    -- Set = marked as a spammer (since when). NULL = not marked.
    ADD COLUMN spam_at timestamp with time zone,
    -- auto = the flood limit did it; member = someone on the team.
    ADD COLUMN spam_source text,
    -- How many times this customer paused the bot, and the last time. Kept when the mark is removed.
    ADD COLUMN flood_count integer DEFAULT 0 NOT NULL,
    ADD COLUMN last_flood_at timestamp with time zone,
    ADD CONSTRAINT customers_spam_check CHECK ((spam_at IS NULL) = (spam_source IS NULL)
        AND (spam_source IS NULL OR spam_source IN ('auto', 'member')));
CREATE INDEX customers_spam_idx ON customers (business_id, spam_at DESC) WHERE spam_at IS NOT NULL;

ALTER TABLE conversation_assignments DROP CONSTRAINT conversation_assignments_action_check;
ALTER TABLE conversation_assignments ADD CONSTRAINT conversation_assignments_action_check
    CHECK (action IN ('assigned', 'unassigned', 'handoff_to_human', 'returned_to_bot', 'status_changed', 'bot_paused', 'bot_unpaused', 'marked_spam', 'unmarked_spam'));

-- Customers who already triggered a pause.
UPDATE customers cu
SET spam_at = p.first_at, spam_source = 'auto', flood_count = p.n, last_flood_at = p.last_at
FROM (
    SELECT c.business_id, c.customer_id, count(*)::int AS n, min(h.created_at) AS first_at, max(h.created_at) AS last_at
    FROM conversation_assignments h
    JOIN conversations c ON c.business_id = h.business_id AND c.id = h.conversation_id
    WHERE h.action = 'bot_paused'
    GROUP BY c.business_id, c.customer_id
) p
WHERE cu.business_id = p.business_id AND cu.id = p.customer_id;
