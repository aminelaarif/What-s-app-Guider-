-- Names the team gave this customer before (M13: the team can rename a customer).
-- Older messages still hold them: n8n hides them from Gemini like the current name.
ALTER TABLE customers ADD COLUMN former_names text[] DEFAULT '{}'::text[] NOT NULL;
