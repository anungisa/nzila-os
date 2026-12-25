-- CR-13: database-enforced linear NAR chain per organization.
--
-- Every insert takes the organization's chain lock (the same key the Union Eyes platform adapter takes before choosing
-- its predecessor), then refuses a record whose predecessor does not exist in that organization or already has a
-- successor. Two writers can therefore never fork the chain, whichever code path they use. Historical records are not
-- touched: an existing fork stays as recorded evidence and new records extend only an unextended tip.

CREATE INDEX IF NOT EXISTS audit_records_org_previous_hash_idx ON audit_records (organization_id, previous_hash);

CREATE OR REPLACE FUNCTION enforce_audit_record_chain_linearity() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('nzila:nar-chain:' || NEW.organization_id, 0));

  IF NEW.previous_hash IS NULL THEN
    IF EXISTS (SELECT 1 FROM audit_records WHERE organization_id = NEW.organization_id) THEN
      RAISE EXCEPTION 'audit_records chain violation: genesis already exists for organization'
        USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM audit_records WHERE organization_id = NEW.organization_id AND nar_hash = NEW.previous_hash
  ) THEN
    RAISE EXCEPTION 'audit_records chain violation: predecessor is not a record of this organization'
      USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM audit_records WHERE organization_id = NEW.organization_id AND previous_hash = NEW.previous_hash
  ) THEN
    RAISE EXCEPTION 'audit_records chain violation: predecessor already has a successor (fork refused)'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_audit_records_chain_linearity ON audit_records;
CREATE TRIGGER trg_audit_records_chain_linearity
  BEFORE INSERT ON audit_records
  FOR EACH ROW
  EXECUTE FUNCTION enforce_audit_record_chain_linearity();
