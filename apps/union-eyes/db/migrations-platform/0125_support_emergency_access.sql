-- PLATFORM_SQL 0125_support_emergency_access
--
-- Emergency break-glass access (OPS-02) on the governed support grant lifecycle. An emergency is not a separate access path: it
-- marks one ordinary support grant (platform 0100/0115: one administrator requests, a distinct administrator approves, the
-- database clock ends it, any administrator may revoke it, every step audited) and adds what an emergency must carry:
--
--   - the organization's own live operational incident of high or critical severity that justifies it, and a justification;
--   - a short window (60 minutes at most) on a request that is still pending, made by the grant's own requester;
--   - no new emergency while an earlier one of the organization is overdue for its review, and at most three unreviewed at once;
--   - a mandatory post-event review, due seven days after the declaration, made once and only after the access has ended, by an
--     administrator who neither requested, received nor approved it.
--
-- The grant still serves only the least-privilege support projections; an emergency never opens case content. Rows are never
-- deleted. Tenant-scoped; RLS scoped (cache) 0088.
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.ue_support_emergency_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  grant_id uuid NOT NULL,
  incident_id uuid NOT NULL,
  justification varchar(2000) NOT NULL,
  declared_by text NOT NULL,
  declared_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  review_due_at timestamptz NOT NULL,
  reviewed_by text,
  reviewed_at timestamptz,
  review_outcome varchar(20),
  review_note varchar(2000),
  CONSTRAINT ue_support_emergency_access_grant_key UNIQUE (grant_id),
  CONSTRAINT ue_support_emergency_access_justification_check CHECK (length(btrim(justification)) >= 20),
  CONSTRAINT ue_support_emergency_access_review_check CHECK (
    (reviewed_by IS NULL AND reviewed_at IS NULL AND review_outcome IS NULL AND review_note IS NULL)
    OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND review_outcome IN ('appropriate', 'inappropriate', 'inconclusive')
      AND length(btrim(review_note)) >= 10)),
  CONSTRAINT ue_support_emergency_access_due_check CHECK (review_due_at > declared_at),
  CONSTRAINT ue_support_emergency_access_grant_fk FOREIGN KEY (grant_id) REFERENCES public.ue_support_access_grants (id),
  CONSTRAINT ue_support_emergency_access_incident_fk FOREIGN KEY (incident_id) REFERENCES public.ue_operational_incidents (id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ue_support_emergency_access_review_idx
  ON public.ue_support_emergency_access (organization_id, review_due_at) WHERE reviewed_at IS NULL;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ue_support_emergency_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE actor text := NULLIF(current_setting('app.current_user_id', true), ''); g record; at timestamptz := clock_timestamp();
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'UE_SUPPORT_EMERGENCY_RETAINED' USING ERRCODE = '42501';
  END IF;
  SELECT organization_id, requested_by, grantee_user_id, decided_by, status, duration_minutes, purpose, expires_at, revoked_at INTO g
    FROM public.ue_support_access_grants WHERE id = NEW.grant_id;
  IF NOT FOUND OR g.organization_id IS DISTINCT FROM NEW.organization_id THEN
    RAISE EXCEPTION 'UE_SUPPORT_EMERGENCY_GRANT_REQUIRED' USING ERRCODE = '23503';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF actor IS NULL OR NEW.declared_by IS DISTINCT FROM actor OR g.requested_by IS DISTINCT FROM actor OR g.status <> 'requested'
       OR g.purpose <> 'operational_diagnostics' OR g.duration_minutes > 60 THEN
      RAISE EXCEPTION 'UE_SUPPORT_EMERGENCY_PENDING_REQUEST_REQUIRED' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT FROM public.ue_operational_incidents i WHERE i.id = NEW.incident_id AND i.organization_id = NEW.organization_id
        AND i.kind = 'operational' AND i.severity IN ('high', 'critical') AND i.status IN ('open', 'contained')) THEN
      RAISE EXCEPTION 'UE_SUPPORT_EMERGENCY_LIVE_INCIDENT_REQUIRED' USING ERRCODE = '42501';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('ue.support.emergency:' || NEW.organization_id::text, 0));
    IF EXISTS (SELECT FROM public.ue_support_emergency_access e WHERE e.organization_id = NEW.organization_id
        AND e.reviewed_at IS NULL AND e.review_due_at <= at) THEN
      RAISE EXCEPTION 'UE_SUPPORT_EMERGENCY_REVIEW_OVERDUE' USING ERRCODE = '42501';
    END IF;
    IF (SELECT count(*) FROM public.ue_support_emergency_access e WHERE e.organization_id = NEW.organization_id AND e.reviewed_at IS NULL) >= 3 THEN
      RAISE EXCEPTION 'UE_SUPPORT_EMERGENCY_UNREVIEWED_LIMIT' USING ERRCODE = '42501';
    END IF;
    IF NEW.reviewed_by IS NOT NULL OR NEW.reviewed_at IS NOT NULL OR NEW.review_outcome IS NOT NULL OR NEW.review_note IS NOT NULL THEN
      RAISE EXCEPTION 'UE_SUPPORT_EMERGENCY_OPENS_UNREVIEWED' USING ERRCODE = '42501';
    END IF;
    NEW.declared_at := at;
    NEW.review_due_at := at + interval '7 days';
    RETURN NEW;
  END IF;
  IF to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;
  IF (to_jsonb(NEW) - ARRAY['reviewed_by','reviewed_at','review_outcome','review_note'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['reviewed_by','reviewed_at','review_outcome','review_note'])
     OR OLD.reviewed_at IS NOT NULL THEN
    RAISE EXCEPTION 'UE_SUPPORT_EMERGENCY_REVIEWED_ONCE' USING ERRCODE = '42501';
  END IF;
  IF actor IS NULL OR NEW.reviewed_by IS DISTINCT FROM actor OR actor IN (g.requested_by, g.grantee_user_id)
     OR actor IS NOT DISTINCT FROM g.decided_by THEN
    RAISE EXCEPTION 'UE_SUPPORT_EMERGENCY_INDEPENDENT_REVIEWER_REQUIRED' USING ERRCODE = '42501';
  END IF;
  IF g.status = 'requested' OR (g.status = 'approved' AND g.revoked_at IS NULL AND g.expires_at > at) THEN
    RAISE EXCEPTION 'UE_SUPPORT_EMERGENCY_ACCESS_STILL_LIVE' USING ERRCODE = '42501';
  END IF;
  NEW.reviewed_at := at;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS ue_support_emergency_guard ON public.ue_support_emergency_access;
--> statement-breakpoint
CREATE TRIGGER ue_support_emergency_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ue_support_emergency_access
  FOR EACH ROW EXECUTE FUNCTION public.ue_support_emergency_guard();
