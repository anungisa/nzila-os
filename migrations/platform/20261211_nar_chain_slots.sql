-- Prospective defense for platform NAR writers at any transaction isolation level.
-- The append-only ledger is not changed. Historical collisions occupy their original slots.
BEGIN;
LOCK TABLE public.audit_records IN ACCESS EXCLUSIVE MODE;

CREATE TABLE public.audit_nar_chain_slots (
  organization_id text NOT NULL,
  slot_kind text NOT NULL CHECK (slot_kind IN ('record', 'predecessor', 'quarantine')),
  slot_hash text NOT NULL,
  CONSTRAINT audit_nar_chain_slots_key PRIMARY KEY (organization_id, slot_kind, slot_hash)
);
REVOKE ALL ON public.audit_nar_chain_slots FROM PUBLIC;
ALTER TABLE public.audit_nar_chain_slots ENABLE ROW LEVEL SECURITY;
DO $acl$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c
    CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))) a
    WHERE c.oid = 'public.audit_nar_chain_slots'::regclass AND a.grantee <> c.relowner
  ) THEN
    RAISE EXCEPTION 'NAR_CHAIN_SLOT_OWNER_ONLY_ACL_REQUIRED';
  END IF;
END;
$acl$;

INSERT INTO public.audit_nar_chain_slots (organization_id, slot_kind, slot_hash)
SELECT organization_id, 'record', nar_hash FROM public.audit_records
UNION
SELECT organization_id, 'predecessor', COALESCE(previous_hash, '') FROM public.audit_records;

-- Quarantine ambiguous historical partitions without choosing a branch or changing evidence.
WITH RECURSIVE records AS NOT MATERIALIZED (
  SELECT organization_id, nar_hash, previous_hash FROM public.audit_records
), shape AS (
  SELECT organization_id, count(*) AS records,
    count(*) FILTER (WHERE previous_hash IS NULL) AS roots,
    bool_or(nar_hash = '' OR coalesce(previous_hash = '', false)) AS empty_link,
    count(*) <> count(DISTINCT nar_hash) AS duplicate_hash,
    count(previous_hash) <> count(DISTINCT previous_hash) AS fork
  FROM records GROUP BY organization_id
), checked AS (
  SELECT s.organization_id, s.records, CASE
    WHEN s.empty_link THEN 'empty_link'
    WHEN s.duplicate_hash THEN 'duplicate_hash'
    WHEN s.fork THEN 'fork'
    WHEN s.roots <> 1 THEN 'invalid_genesis_count'
    WHEN EXISTS (
      SELECT 1 FROM records r WHERE r.organization_id = s.organization_id AND r.previous_hash IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM records p WHERE p.organization_id = r.organization_id AND p.nar_hash = r.previous_hash)
    ) THEN 'missing_predecessor'
  END AS issue
  FROM shape s
), walk(organization_id, hash) AS (
  SELECT r.organization_id, r.nar_hash
  FROM records r JOIN checked c ON c.organization_id = r.organization_id AND c.issue IS NULL
  WHERE r.previous_hash IS NULL
  UNION ALL
  SELECT r.organization_id, r.nar_hash FROM walk w
  JOIN records r ON r.organization_id = w.organization_id AND r.previous_hash = w.hash
), admitted_counts AS (
  SELECT organization_id, count(*) AS walked FROM walk GROUP BY organization_id
)
INSERT INTO public.audit_nar_chain_slots (organization_id, slot_kind, slot_hash)
SELECT c.organization_id, 'quarantine', COALESCE(c.issue, 'disconnected')
FROM checked c LEFT JOIN admitted_counts a ON a.organization_id = c.organization_id
WHERE c.issue IS NOT NULL OR COALESCE(a.walked, 0) <> c.records;

CREATE FUNCTION public.reserve_audit_nar_chain_slots() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $reserve$
BEGIN
  IF TG_RELID <> 'public.audit_records'::regclass OR TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'NAR_CHAIN_SLOT_SOURCE_INVALID' USING ERRCODE = '42501';
  END IF;
  IF NEW.nar_hash = '' OR NEW.previous_hash = '' OR NEW.nar_hash = NEW.previous_hash THEN
    RAISE EXCEPTION 'NAR_CHAIN_SLOT_LINK_INVALID' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM public.audit_nar_chain_slots s
    WHERE s.organization_id = NEW.organization_id AND s.slot_kind = 'quarantine') THEN
    RAISE EXCEPTION 'NAR_CHAIN_PARTITION_QUARANTINED' USING ERRCODE = '55000';
  END IF;

  -- Unique indexes enforce reservations even when another writer's commits are not
  -- visible in the caller's snapshot. The reservation rolls back with the ledger insert.
  INSERT INTO public.audit_nar_chain_slots (organization_id, slot_kind, slot_hash) VALUES
    (NEW.organization_id, 'record', NEW.nar_hash),
    (NEW.organization_id, 'predecessor', COALESCE(NEW.previous_hash, ''));
  RETURN NEW;
END;
$reserve$;
REVOKE ALL ON FUNCTION public.reserve_audit_nar_chain_slots() FROM PUBLIC;

CREATE TRIGGER trg_audit_records_chain_slots
  BEFORE INSERT ON public.audit_records FOR EACH ROW
  EXECUTE FUNCTION public.reserve_audit_nar_chain_slots();
COMMIT;
