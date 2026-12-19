-- Each WhatsApp number has its own customers.
-- Before: one customer per business and phone (business_id, wa_id).
-- After:  one customer per number and phone (whatsapp_account_id, wa_id), so
-- the same person writing to "Shop" and to "Support" is two customers, each
-- with their own name, notes, tags and welcome message.

ALTER TABLE customers ADD COLUMN whatsapp_account_id uuid;
-- The old rule (one customer per phone in the whole business) goes first,
-- so the copies below can be made.
ALTER TABLE customers DROP CONSTRAINT customers_business_id_wa_id_unique;

-- 1. Each customer belongs to the number of their first conversation.
UPDATE customers cu
SET whatsapp_account_id = first_conv.whatsapp_account_id
FROM (
  SELECT DISTINCT ON (customer_id) customer_id, whatsapp_account_id
  FROM conversations
  ORDER BY customer_id, created_at, id
) first_conv
WHERE first_conv.customer_id = cu.id;

-- 2. A customer who also wrote to other numbers gets a copy for each of them.
INSERT INTO customers (business_id, whatsapp_account_id, wa_id, phone_number, profile_name, display_name,
                       language, tags, notes, first_contact_at, last_contact_at, welcomed_at, is_blocked)
SELECT cu.business_id, other.whatsapp_account_id, cu.wa_id, cu.phone_number, cu.profile_name, cu.display_name,
       cu.language, cu.tags, cu.notes, other.first_at, GREATEST(other.last_at, other.first_at), cu.welcomed_at, cu.is_blocked
FROM customers cu
JOIN (
  SELECT customer_id, whatsapp_account_id,
         min(created_at) AS first_at,
         max(COALESCE(last_inbound_at, created_at)) AS last_at
  FROM conversations
  GROUP BY customer_id, whatsapp_account_id
) other ON other.customer_id = cu.id AND other.whatsapp_account_id <> cu.whatsapp_account_id;

-- ...and those conversations now point to the copy.
UPDATE conversations c
SET customer_id = copy.id
FROM customers original, customers copy
WHERE original.id = c.customer_id
  AND original.whatsapp_account_id <> c.whatsapp_account_id
  AND copy.business_id = original.business_id
  AND copy.wa_id = original.wa_id
  AND copy.whatsapp_account_id = c.whatsapp_account_id;

-- 3. Customers without any conversation go to the business's oldest number.
UPDATE customers cu
SET whatsapp_account_id = (
  SELECT a.id FROM whatsapp_accounts a WHERE a.business_id = cu.business_id ORDER BY a.created_at, a.id LIMIT 1
)
WHERE cu.whatsapp_account_id IS NULL;

-- A customer can't exist without a number to have written to.
DELETE FROM customers WHERE whatsapp_account_id IS NULL;

ALTER TABLE customers ALTER COLUMN whatsapp_account_id SET NOT NULL;
ALTER TABLE customers
  ADD CONSTRAINT customers_whatsapp_account_id_wa_id_unique UNIQUE (whatsapp_account_id, wa_id);
ALTER TABLE customers
  ADD CONSTRAINT customers_business_id_whatsapp_account_id_foreign
  FOREIGN KEY (business_id, whatsapp_account_id) REFERENCES whatsapp_accounts (business_id, id) ON DELETE CASCADE;
CREATE INDEX customers_account_last_contact_idx ON customers (whatsapp_account_id, last_contact_at DESC);
