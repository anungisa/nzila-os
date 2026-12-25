-- Prospective platform-only source. Never install in the canonical application database.
-- Existing ledger evidence is retained unchanged. Activation remains independently default-off.
BEGIN;
ALTER TABLE public.audit_records ADD COLUMN nar_v2_envelope jsonb;
ALTER TABLE public.audit_records ADD COLUMN nar_prepared_decision text;
CREATE TABLE public.audit_nar_prepared_settlements (
 organization_id text NOT NULL, decision_id text NOT NULL UNIQUE,
 original jsonb NOT NULL CHECK(jsonb_typeof(original)='object' AND octet_length(original::text)<=2097152),
 intent_sha256 text NOT NULL CHECK(intent_sha256 ~ '^[a-f0-9]{64}$'),
 final jsonb CHECK(final IS NULL OR (jsonb_typeof(final)='object' AND octet_length(final::text)<=2097152)),
 status text NOT NULL DEFAULT 'prepared' CHECK(status IN('prepared','stored','settled')),
 prepared_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,decision_id), CHECK((status='prepared')=(final IS NULL))
);
CREATE UNIQUE INDEX audit_nar_one_unsettled_partition ON public.audit_nar_prepared_settlements(organization_id) WHERE status<>'settled';
REVOKE ALL ON public.audit_nar_prepared_settlements FROM PUBLIC;
ALTER TABLE public.audit_nar_prepared_settlements ENABLE ROW LEVEL SECURITY;
DO $acl$ BEGIN IF EXISTS(SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
 WHERE c.oid='public.audit_nar_prepared_settlements'::regclass AND a.grantee<>c.relowner)
 THEN RAISE EXCEPTION 'NAR_PREPARED_OWNER_ONLY_ACL_REQUIRED'; END IF; END $acl$;
CREATE FUNCTION public.audit_nar_prepared_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $guard$
BEGIN
 IF TG_RELID<>'public.audit_nar_prepared_settlements'::regclass THEN RAISE EXCEPTION 'NAR_PREPARED_TRIGGER_SOURCE_INVALID'; END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'NAR_PREPARED_CUSTODY_RETAINED'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'prepared' OR NEW.final IS NOT NULL THEN RAISE EXCEPTION 'NAR_PREPARED_INITIAL_STATE_REQUIRED'; END IF;
  RETURN NEW;
 END IF;
 IF (to_jsonb(OLD)-ARRAY['status','final']) IS DISTINCT FROM(to_jsonb(NEW)-ARRAY['status','final'])
  OR NOT((OLD.status='prepared' AND NEW.status='stored' AND NEW.final IS NOT NULL)
    OR(OLD.status='stored' AND NEW.status='settled' AND NEW.final=OLD.final)) THEN RAISE EXCEPTION 'NAR_PREPARED_TRANSITION_REFUSED'; END IF;
 IF OLD.status='prepared' AND (NEW.final->>'preparedIntentSha256' IS DISTINCT FROM OLD.intent_sha256
   OR ((NEW.final->'record')-ARRAY['storage','seal']) IS DISTINCT FROM ((OLD.original->'record')-ARRAY['storage','seal'])
   OR NEW.final->'record'->'seal'->>'previousHash' IS DISTINCT FROM OLD.original->'record'->'seal'->>'previousHash'
   OR NEW.final->'record'->'seal'->>'signedAt' IS DISTINCT FROM OLD.original->'record'->'seal'->>'signedAt')
 THEN RAISE EXCEPTION 'NAR_PREPARED_FINAL_BINDING_REQUIRED'; END IF;
 IF NEW.status='settled' AND NOT EXISTS(SELECT FROM public.audit_records a WHERE a.decision_record_id=OLD.decision_id
  AND a.organization_id=OLD.organization_id AND a.nar_v2_envelope=NEW.final AND a.nar_prepared_decision=OLD.decision_id)
  THEN RAISE EXCEPTION 'NAR_PREPARED_LEDGER_REQUIRED'; END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION public.audit_nar_prepared_guard() FROM PUBLIC;
CREATE TRIGGER audit_nar_prepared_guard BEFORE INSERT OR UPDATE OR DELETE ON public.audit_nar_prepared_settlements FOR EACH ROW EXECUTE FUNCTION public.audit_nar_prepared_guard();
CREATE FUNCTION public.audit_nar_prepared_ledger_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $guard$
DECLARE p record;
BEGIN
 IF TG_RELID<>'public.audit_records'::regclass OR TG_OP<>'INSERT' THEN RAISE EXCEPTION 'NAR_PREPARED_TRIGGER_SOURCE_INVALID'; END IF;
 SELECT * INTO p FROM public.audit_nar_prepared_settlements WHERE organization_id=NEW.organization_id AND status<>'settled';
 IF FOUND THEN
  IF p.status<>'stored' OR p.decision_id IS DISTINCT FROM NEW.decision_record_id
   OR NEW.nar_prepared_decision IS DISTINCT FROM p.decision_id OR current_setting('nzila.nar_prepared_decision',true) IS DISTINCT FROM p.decision_id
   OR NEW.nar_v2_envelope IS DISTINCT FROM p.final OR NEW.nar_hash IS DISTINCT FROM p.final->'record'->'seal'->>'hash'
   OR NEW.id IS DISTINCT FROM p.final->'record'->>'id' OR NEW.previous_hash IS DISTINCT FROM p.final->'record'->'seal'->>'previousHash'
   OR NEW.organization_id IS DISTINCT FROM p.final->'record'->>'organizationId'
   OR NEW.decision_type IS DISTINCT FROM p.final->'record'->>'decisionType' OR NEW.action_type IS DISTINCT FROM p.final->'record'->>'actionType'
   OR NEW.actor_id IS DISTINCT FROM p.final->'record'->>'actorId' OR NEW.actor_type IS DISTINCT FROM p.final->'record'->>'actorType'
   OR NEW.resource_type IS DISTINCT FROM p.final->'record'->>'resourceType' OR NEW.resource_id IS DISTINCT FROM p.final->'record'->>'resourceId'
   OR NEW.policy_id IS DISTINCT FROM p.final->'record'->>'policyId' OR NEW.policy_version IS DISTINCT FROM p.final->'record'->>'policyVersion'
   OR NEW.input_hash IS DISTINCT FROM p.final->'record'->>'inputHash' OR NEW.outcome_hash IS DISTINCT FROM p.final->'record'->>'outcomeHash'
   OR NEW.payload IS DISTINCT FROM p.final->'record'->'payload' OR NEW.nar_signature IS DISTINCT FROM p.final->'record'->'seal'->>'signature'
   OR NEW.key_id IS DISTINCT FROM p.final->'record'->'seal'->>'keyId' OR NEW.storage_type IS DISTINCT FROM p.final->'record'->'storage'->>'type'
   OR NEW.storage_uri IS DISTINCT FROM p.final->'record'->'storage'->>'uri' OR NEW.immutable IS DISTINCT FROM true
   OR NEW.retention_until IS DISTINCT FROM (p.final->'record'->'storage'->>'retentionUntil')::timestamptz
   OR NEW.created_at IS DISTINCT FROM (p.final->'record'->>'createdAt')::timestamptz
   THEN RAISE EXCEPTION 'NAR_PREPARED_PARTITION_RESERVED'; END IF;
 ELSIF NEW.nar_v2_envelope IS NOT NULL OR NEW.nar_prepared_decision IS NOT NULL THEN RAISE EXCEPTION 'NAR_PREPARED_CUSTODY_REQUIRED'; END IF;
 RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION public.audit_nar_prepared_ledger_guard() FROM PUBLIC;
CREATE TRIGGER audit_nar_prepared_ledger_guard BEFORE INSERT ON public.audit_records FOR EACH ROW EXECUTE FUNCTION public.audit_nar_prepared_ledger_guard();
COMMIT;
