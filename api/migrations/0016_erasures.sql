-- A deleted account's erasure on the gateways of the households it was in: one
-- row per gateway, until that gateway acknowledges it (api/internal/broker). user_id is
-- the deleted users.id, so no foreign key; a removed gateway's rows go with it.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
CREATE TABLE public.erasures (
  tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
  gateway_id uuid NOT NULL REFERENCES public.gateways (id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  PRIMARY KEY (gateway_id, user_id)
);
CREATE INDEX erasures_tenant_id ON public.erasures (tenant_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.erasures TO streamiq_app;
ALTER TABLE public.erasures ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON public.erasures TO streamiq_app
  USING (tenant_id = public.app_tenant()) WITH CHECK (tenant_id = public.app_tenant());

-- 0015's delete_account, plus an erasure for every gateway of the households uid stays in
-- until the end (those it was the last member of go whole).
CREATE OR REPLACE FUNCTION public.delete_account(uid uuid) RETURNS uuid[]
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
  INSERT INTO public.erasures (tenant_id, gateway_id, user_id)
    SELECT g.tenant_id, g.id, uid FROM public.gateways g JOIN public.memberships m ON m.tenant_id = g.tenant_id
    WHERE m.user_id = uid AND NOT g.tenant_id = ANY (gone)
    ON CONFLICT DO NOTHING;
  DELETE FROM public.tenants WHERE id = ANY (gone);
  DELETE FROM public.invites WHERE created_by = uid AND used_at IS NULL;
  DELETE FROM public.users WHERE id = uid;
  RETURN gws;
END $$;
