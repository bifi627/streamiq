-- Join codes (api/internal/invites): a signed-in user shows one, an admin adds that user
-- to a household with it. Not tenant-owned (no household until it's used), so
-- streamiq_app gets no grant on the table: only these SECURITY DEFINER functions, each
-- limited by its argument, touch it.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
CREATE TABLE public.join_codes (
  code_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX join_codes_user_id ON public.join_codes (user_id);

-- uid's new code, valid 10 minutes: replaces uid's earlier ones and drops every expired one.
CREATE FUNCTION public.create_join_code(uid uuid, hash text) RETURNS timestamptz
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
  AS $$ DELETE FROM public.join_codes WHERE user_id = uid OR expires_at <= now();
        INSERT INTO public.join_codes (code_hash, user_id, expires_at)
        VALUES (hash, uid, now() + interval '10 minutes') RETURNING expires_at $$;

-- The user an unexpired code is for, with their Firebase UID (for the confirm page's name).
CREATE FUNCTION public.join_code_user(hash text) RETURNS TABLE (user_id uuid, firebase_uid text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
  AS $$ SELECT c.user_id, u.firebase_uid FROM public.join_codes c JOIN public.users u ON u.id = c.user_id
        WHERE c.code_hash = hash AND c.expires_at > now() $$;

-- Spends an unexpired code and returns its user; the row lock makes it single-use under a race.
CREATE FUNCTION public.claim_join_code(hash text) RETURNS uuid
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
  AS $$ DELETE FROM public.join_codes WHERE code_hash = hash AND expires_at > now() RETURNING user_id $$;

REVOKE ALL ON FUNCTION public.create_join_code(uuid, text), public.join_code_user(text), public.claim_join_code(text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_join_code(uuid, text), public.join_code_user(text), public.claim_join_code(text)
  TO streamiq_app;
