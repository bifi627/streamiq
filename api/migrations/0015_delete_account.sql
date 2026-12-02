-- Account deletion (api/internal/me) and the first-sign-in check (api/internal/auth).
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- The users row of a Firebase UID, or NULL: sign-in adds one only after Firebase confirms the account.
CREATE FUNCTION public.user_of(firebase_uid text) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
  AS $$ SELECT u.id FROM public.users u WHERE u.firebase_uid = $1 $$;
REVOKE ALL ON FUNCTION public.user_of(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.user_of(text) TO streamiq_app;

-- uid deletes their account: NULL when uid is the only admin of a household that has
-- other members (nothing deleted), else the ids of the gateways of the households uid
-- was the last member of (their sockets get closed). Those households go with every row
-- that cascades from them, then uid's pending invites, then the users row (memberships cascade).
CREATE FUNCTION public.delete_account(uid uuid) RETURNS uuid[]
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
  AS $$
DECLARE
  gone uuid[];
  gws uuid[];
BEGIN
  -- delete_household's row lock (0013), in id order so two deletions can't deadlock.
  PERFORM FROM public.tenants WHERE id IN (SELECT tenant_id FROM public.memberships WHERE user_id = uid)
    ORDER BY id FOR UPDATE;
  IF EXISTS (SELECT FROM public.memberships m WHERE m.user_id = uid AND m.role = 'admin'
      AND EXISTS (SELECT FROM public.memberships o WHERE o.tenant_id = m.tenant_id AND o.user_id <> uid)
      AND NOT EXISTS (SELECT FROM public.memberships o
        WHERE o.tenant_id = m.tenant_id AND o.user_id <> uid AND o.role = 'admin')) THEN
    RETURN NULL;
  END IF;
  SELECT coalesce(array_agg(m.tenant_id), '{}') INTO gone FROM public.memberships m WHERE m.user_id = uid
    AND NOT EXISTS (SELECT FROM public.memberships o WHERE o.tenant_id = m.tenant_id AND o.user_id <> uid);
  SELECT coalesce(array_agg(id), '{}') INTO gws FROM public.gateways WHERE tenant_id = ANY (gone);
  DELETE FROM public.tenants WHERE id = ANY (gone);
  DELETE FROM public.invites WHERE created_by = uid AND used_at IS NULL;
  DELETE FROM public.users WHERE id = uid;
  RETURN gws;
END $$;
REVOKE ALL ON FUNCTION public.delete_account(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_account(uuid) TO streamiq_app;
