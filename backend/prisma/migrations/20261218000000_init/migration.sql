-- Baseline: the schema built by the Knex migrations of M0 to M7 (the switch to
-- Prisma). Existing databases are marked as having this applied without
-- running it (see src/lib/migrate.js). Features Prisma's schema file can't
-- describe (check constraints, partial and expression indexes, triggers,
-- "ON DELETE SET NULL (column)") live here and keep working.

CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public;


CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;


CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;


CREATE FUNCTION public.audit_logs_block_changes() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      RAISE EXCEPTION 'audit_logs is append-only';
    END;
    $$;

CREATE FUNCTION public.set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      NEW.updated_at = now();
      RETURN NEW;
    END;
    $$;

CREATE TABLE public.audit_logs (
    id bigint NOT NULL,
    business_id uuid,
    actor_type text NOT NULL,
    actor_user_id uuid,
    action text NOT NULL,
    target_type text,
    target_id text,
    ip inet,
    user_agent text,
    changes jsonb,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT audit_logs_actor_type_check CHECK ((actor_type = ANY (ARRAY['user'::text, 'n8n'::text, 'system'::text])))
);

CREATE SEQUENCE public.audit_logs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.audit_logs_id_seq OWNED BY public.audit_logs.id;

CREATE TABLE public.automation_errors (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id uuid NOT NULL,
    webhook_event_id uuid,
    conversation_id uuid,
    source text NOT NULL,
    workflow_name text,
    workflow_execution_id text,
    node_name text,
    error_code text NOT NULL,
    message text NOT NULL,
    details jsonb,
    severity text DEFAULT 'error'::text NOT NULL,
    fallback_sent boolean DEFAULT false NOT NULL,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT automation_errors_severity_check CHECK ((severity = ANY (ARRAY['warning'::text, 'error'::text]))),
    CONSTRAINT automation_errors_source_check CHECK ((source = ANY (ARRAY['n8n'::text, 'api'::text, 'gateway'::text])))
);

CREATE TABLE public.business_members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role text NOT NULL,
    display_name text,
    is_active boolean DEFAULT true NOT NULL,
    invited_by uuid,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT business_members_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text, 'agent'::text])))
);

CREATE TABLE public.businesses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    industry text,
    timezone text DEFAULT 'Africa/Tunis'::text NOT NULL,
    default_language text DEFAULT 'ar-TN'::text NOT NULL,
    enabled_languages text[] DEFAULT '{ar-TN}'::text[] NOT NULL,
    phone text,
    email text,
    address text,
    location_url text,
    automation_enabled boolean DEFAULT true NOT NULL,
    plan text DEFAULT 'trial'::text NOT NULL,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT businesses_default_language_check CHECK ((default_language = ANY (ARRAY['ar'::text, 'ar-TN'::text, 'fr'::text, 'en'::text]))),
    CONSTRAINT businesses_enabled_languages_check CHECK (((enabled_languages <@ ARRAY['ar'::text, 'ar-TN'::text, 'fr'::text, 'en'::text]) AND (default_language = ANY (enabled_languages))))
);

CREATE TABLE public.conversations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    whatsapp_account_id uuid NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    handling_mode text DEFAULT 'bot'::text NOT NULL,
    assigned_member_id uuid,
    handoff_at timestamp with time zone,
    handoff_reason text,
    bot_resume_at timestamp with time zone,
    automation_state jsonb DEFAULT '{}'::jsonb NOT NULL,
    last_message_at timestamp with time zone,
    last_message_preview text,
    last_inbound_at timestamp with time zone,
    unread_count integer DEFAULT 0 NOT NULL,
    last_away_sent_at timestamp with time zone,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT conversations_handling_mode_check CHECK ((handling_mode = ANY (ARRAY['bot'::text, 'human'::text]))),
    CONSTRAINT conversations_status_check CHECK ((status = ANY (ARRAY['open'::text, 'pending'::text, 'resolved'::text]))),
    CONSTRAINT conversations_unread_check CHECK ((unread_count >= 0))
);

CREATE TABLE public.customers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id uuid NOT NULL,
    wa_id text NOT NULL,
    phone_number text,
    profile_name text,
    display_name text,
    language text,
    tags text[] DEFAULT '{}'::text[] NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    first_contact_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    last_contact_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    welcomed_at timestamp with time zone,
    is_blocked boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    whatsapp_account_id uuid NOT NULL,
    direction text NOT NULL,
    sender_type text NOT NULL,
    sender_member_id uuid,
    automation_source text,
    type text NOT NULL,
    body text,
    media jsonb,
    provider_message_id text,
    quoted_provider_message_id text,
    status text NOT NULL,
    error_code text,
    error_message text,
    idempotency_key text,
    provider_timestamp timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    webhook_event_id uuid,
    CONSTRAINT messages_direction_check CHECK ((direction = ANY (ARRAY['inbound'::text, 'outbound'::text]))),
    CONSTRAINT messages_sender_type_check CHECK ((sender_type = ANY (ARRAY['customer'::text, 'automation'::text, 'agent'::text, 'phone'::text, 'system'::text]))),
    CONSTRAINT messages_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'sending'::text, 'sent'::text, 'delivered'::text, 'read'::text, 'played'::text, 'failed'::text, 'received'::text]))),
    CONSTRAINT messages_type_check CHECK ((type = ANY (ARRAY['text'::text, 'image'::text, 'audio'::text, 'video'::text, 'document'::text, 'sticker'::text, 'location'::text, 'contact'::text, 'poll'::text, 'unsupported'::text])))
);

CREATE TABLE public.user_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    token_hash text NOT NULL,
    csrf_token text NOT NULL,
    ip inet,
    user_agent text,
    expires_at timestamp with time zone NOT NULL,
    last_used_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email public.citext NOT NULL,
    password_hash text NOT NULL,
    full_name text NOT NULL,
    preferred_language text DEFAULT 'en'::text NOT NULL,
    email_verified_at timestamp with time zone,
    last_login_at timestamp with time zone,
    disabled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT users_language_check CHECK ((preferred_language = ANY (ARRAY['ar'::text, 'ar-TN'::text, 'fr'::text, 'en'::text])))
);

CREATE TABLE public.webhook_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id uuid NOT NULL,
    event_type text NOT NULL,
    idempotency_key text NOT NULL,
    conversation_id uuid,
    message_id uuid,
    payload jsonb NOT NULL,
    target text DEFAULT 'n8n.incoming'::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    last_response_code integer,
    last_error text,
    delivered_at timestamp with time zone,
    processed_at timestamp with time zone,
    result text,
    skip_reason text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT webhook_events_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'delivered'::text, 'failed'::text, 'dead'::text, 'skipped'::text])))
);

CREATE TABLE public.whatsapp_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id uuid NOT NULL,
    label text DEFAULT 'Main number'::text NOT NULL,
    provider text DEFAULT 'wwebjs'::text NOT NULL,
    wa_id text,
    phone_number text,
    display_name text,
    desired_state text DEFAULT 'disconnected'::text NOT NULL,
    provider_config jsonb DEFAULT '{}'::jsonb NOT NULL,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT whatsapp_accounts_desired_state_check CHECK ((desired_state = ANY (ARRAY['connected'::text, 'disconnected'::text]))),
    CONSTRAINT whatsapp_accounts_provider_check CHECK ((provider = ANY (ARRAY['wwebjs'::text, 'cloud_api'::text])))
);

CREATE TABLE public.whatsapp_connection_events (
    id bigint NOT NULL,
    business_id uuid NOT NULL,
    whatsapp_account_id uuid NOT NULL,
    event text NOT NULL,
    from_status text,
    to_status text,
    reason text,
    meta jsonb,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE SEQUENCE public.whatsapp_connection_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.whatsapp_connection_events_id_seq OWNED BY public.whatsapp_connection_events.id;

CREATE TABLE public.whatsapp_sessions (
    whatsapp_account_id uuid NOT NULL,
    business_id uuid NOT NULL,
    status text DEFAULT 'DISCONNECTED'::text NOT NULL,
    worker_id text,
    auth_strategy text DEFAULT 'local'::text NOT NULL,
    auth_storage_ref text,
    last_qr_at timestamp with time zone,
    last_authenticated_at timestamp with time zone,
    last_connected_at timestamp with time zone,
    last_disconnected_at timestamp with time zone,
    last_seen_at timestamp with time zone,
    last_error_code text,
    last_error_message text,
    reconnect_attempts integer DEFAULT 0 NOT NULL,
    wwebjs_version text,
    wa_web_version text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT whatsapp_sessions_status_check CHECK ((status = ANY (ARRAY['DISCONNECTED'::text, 'INITIALIZING'::text, 'QR_PENDING'::text, 'QR_EXPIRED'::text, 'AUTHENTICATING'::text, 'CONNECTED'::text, 'RECONNECTING'::text, 'AUTH_FAILED'::text, 'LOGGED_OUT'::text, 'FAILED'::text])))
);

ALTER TABLE ONLY public.audit_logs ALTER COLUMN id SET DEFAULT nextval('public.audit_logs_id_seq'::regclass);

ALTER TABLE ONLY public.whatsapp_connection_events ALTER COLUMN id SET DEFAULT nextval('public.whatsapp_connection_events_id_seq'::regclass);

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.automation_errors
    ADD CONSTRAINT automation_errors_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.business_members
    ADD CONSTRAINT business_members_business_id_id_unique UNIQUE (business_id, id);

ALTER TABLE ONLY public.business_members
    ADD CONSTRAINT business_members_business_id_user_id_unique UNIQUE (business_id, user_id);

ALTER TABLE ONLY public.business_members
    ADD CONSTRAINT business_members_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.businesses
    ADD CONSTRAINT businesses_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.businesses
    ADD CONSTRAINT businesses_slug_unique UNIQUE (slug);

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_business_id_id_unique UNIQUE (business_id, id);

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.customers
    ADD CONSTRAINT customers_business_id_id_unique UNIQUE (business_id, id);

ALTER TABLE ONLY public.customers
    ADD CONSTRAINT customers_business_id_wa_id_unique UNIQUE (business_id, wa_id);

ALTER TABLE ONLY public.customers
    ADD CONSTRAINT customers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_business_id_id_unique UNIQUE (business_id, id);

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.user_sessions
    ADD CONSTRAINT user_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.user_sessions
    ADD CONSTRAINT user_sessions_token_hash_unique UNIQUE (token_hash);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_email_unique UNIQUE (email);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.webhook_events
    ADD CONSTRAINT webhook_events_business_id_id_unique UNIQUE (business_id, id);

ALTER TABLE ONLY public.webhook_events
    ADD CONSTRAINT webhook_events_business_id_idempotency_key_unique UNIQUE (business_id, idempotency_key);

ALTER TABLE ONLY public.webhook_events
    ADD CONSTRAINT webhook_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.whatsapp_accounts
    ADD CONSTRAINT whatsapp_accounts_business_id_id_unique UNIQUE (business_id, id);

ALTER TABLE ONLY public.whatsapp_accounts
    ADD CONSTRAINT whatsapp_accounts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.whatsapp_connection_events
    ADD CONSTRAINT whatsapp_connection_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.whatsapp_sessions
    ADD CONSTRAINT whatsapp_sessions_pkey PRIMARY KEY (whatsapp_account_id);

CREATE INDEX audit_logs_actor_user_id_created_at_index ON public.audit_logs USING btree (actor_user_id, created_at);

CREATE INDEX audit_logs_business_id_created_at_index ON public.audit_logs USING btree (business_id, created_at);

CREATE INDEX automation_errors_business_idx ON public.automation_errors USING btree (business_id, resolved_at, created_at DESC);

CREATE INDEX business_members_user_id_index ON public.business_members USING btree (user_id);

CREATE INDEX conversations_assignee_idx ON public.conversations USING btree (business_id, assigned_member_id, status);

CREATE INDEX conversations_inbox_idx ON public.conversations USING btree (business_id, status, last_message_at DESC);

CREATE UNIQUE INDEX conversations_one_active_idx ON public.conversations USING btree (whatsapp_account_id, customer_id) WHERE (status <> 'resolved'::text);

CREATE INDEX conversations_unread_idx ON public.conversations USING btree (business_id, unread_count) WHERE (unread_count > 0);

CREATE INDEX customers_last_contact_idx ON public.customers USING btree (business_id, last_contact_at DESC);

CREATE INDEX customers_search_trgm_idx ON public.customers USING gin ((((((COALESCE(display_name, ''::text) || ' '::text) || COALESCE(profile_name, ''::text)) || ' '::text) || COALESCE(phone_number, ''::text))) public.gin_trgm_ops);

CREATE INDEX messages_body_trgm_idx ON public.messages USING gin (body public.gin_trgm_ops) WHERE (body IS NOT NULL);

CREATE UNIQUE INDEX messages_idempotency_unique ON public.messages USING btree (business_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);

CREATE UNIQUE INDEX messages_provider_id_unique ON public.messages USING btree (whatsapp_account_id, provider_message_id) WHERE (provider_message_id IS NOT NULL);

CREATE INDEX messages_thread_idx ON public.messages USING btree (business_id, conversation_id, provider_timestamp DESC);

CREATE INDEX user_sessions_user_id_index ON public.user_sessions USING btree (user_id);

CREATE INDEX webhook_events_business_idx ON public.webhook_events USING btree (business_id, created_at DESC);

CREATE INDEX webhook_events_due_idx ON public.webhook_events USING btree (next_attempt_at) WHERE (status = ANY (ARRAY['pending'::text, 'failed'::text]));

CREATE INDEX whatsapp_accounts_business_id_index ON public.whatsapp_accounts USING btree (business_id);

CREATE UNIQUE INDEX whatsapp_accounts_wa_id_unique ON public.whatsapp_accounts USING btree (wa_id) WHERE ((deleted_at IS NULL) AND (wa_id IS NOT NULL));

CREATE INDEX whatsapp_connection_events_business_id_whatsapp_account_id_crea ON public.whatsapp_connection_events USING btree (business_id, whatsapp_account_id, created_at);

CREATE INDEX whatsapp_sessions_business_id_index ON public.whatsapp_sessions USING btree (business_id);

CREATE INDEX whatsapp_sessions_status_index ON public.whatsapp_sessions USING btree (status);

CREATE TRIGGER audit_logs_append_only BEFORE DELETE OR UPDATE ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.audit_logs_block_changes();

CREATE TRIGGER business_members_updated_at BEFORE UPDATE ON public.business_members FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER businesses_updated_at BEFORE UPDATE ON public.businesses FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER conversations_updated_at BEFORE UPDATE ON public.conversations FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER customers_updated_at BEFORE UPDATE ON public.customers FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER users_updated_at BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER webhook_events_updated_at BEFORE UPDATE ON public.webhook_events FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER whatsapp_accounts_updated_at BEFORE UPDATE ON public.whatsapp_accounts FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER whatsapp_sessions_updated_at BEFORE UPDATE ON public.whatsapp_sessions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE ONLY public.automation_errors
    ADD CONSTRAINT automation_errors_business_id_foreign FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.automation_errors
    ADD CONSTRAINT automation_errors_conversation_fk FOREIGN KEY (business_id, conversation_id) REFERENCES public.conversations(business_id, id) ON DELETE SET NULL (conversation_id);

ALTER TABLE ONLY public.automation_errors
    ADD CONSTRAINT automation_errors_event_fk FOREIGN KEY (business_id, webhook_event_id) REFERENCES public.webhook_events(business_id, id) ON DELETE SET NULL (webhook_event_id);

ALTER TABLE ONLY public.business_members
    ADD CONSTRAINT business_members_business_id_foreign FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.business_members
    ADD CONSTRAINT business_members_invited_by_foreign FOREIGN KEY (invited_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.business_members
    ADD CONSTRAINT business_members_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_business_id_assigned_member_id_foreign FOREIGN KEY (business_id, assigned_member_id) REFERENCES public.business_members(business_id, id);

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_business_id_customer_id_foreign FOREIGN KEY (business_id, customer_id) REFERENCES public.customers(business_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_business_id_foreign FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_business_id_whatsapp_account_id_foreign FOREIGN KEY (business_id, whatsapp_account_id) REFERENCES public.whatsapp_accounts(business_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.customers
    ADD CONSTRAINT customers_business_id_foreign FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_business_id_conversation_id_foreign FOREIGN KEY (business_id, conversation_id) REFERENCES public.conversations(business_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_business_id_foreign FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_business_id_sender_member_id_foreign FOREIGN KEY (business_id, sender_member_id) REFERENCES public.business_members(business_id, id);

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_business_id_whatsapp_account_id_foreign FOREIGN KEY (business_id, whatsapp_account_id) REFERENCES public.whatsapp_accounts(business_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_webhook_event_fk FOREIGN KEY (business_id, webhook_event_id) REFERENCES public.webhook_events(business_id, id) ON DELETE SET NULL (webhook_event_id);

ALTER TABLE ONLY public.user_sessions
    ADD CONSTRAINT user_sessions_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.webhook_events
    ADD CONSTRAINT webhook_events_business_id_conversation_id_foreign FOREIGN KEY (business_id, conversation_id) REFERENCES public.conversations(business_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.webhook_events
    ADD CONSTRAINT webhook_events_business_id_foreign FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.webhook_events
    ADD CONSTRAINT webhook_events_business_id_message_id_foreign FOREIGN KEY (business_id, message_id) REFERENCES public.messages(business_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.whatsapp_accounts
    ADD CONSTRAINT whatsapp_accounts_business_id_foreign FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.whatsapp_connection_events
    ADD CONSTRAINT whatsapp_connection_events_business_id_whatsapp_account_id_fore FOREIGN KEY (business_id, whatsapp_account_id) REFERENCES public.whatsapp_accounts(business_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.whatsapp_sessions
    ADD CONSTRAINT whatsapp_sessions_business_id_whatsapp_account_id_foreign FOREIGN KEY (business_id, whatsapp_account_id) REFERENCES public.whatsapp_accounts(business_id, id) ON DELETE CASCADE;
