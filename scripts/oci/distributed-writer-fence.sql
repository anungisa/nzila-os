-- OCI distributed writer fencing candidate.
-- Install as a dedicated trusted schema owner on a single authoritative
-- PostgreSQL write endpoint. No production grants or activation by installation.
-- Application principals MUST NOT own this schema, be superusers, inherit the
-- owner role, or possess direct DML privileges. Do not grant roles to PUBLIC.
BEGIN;
CREATE ROLE oci_fence_controller NOLOGIN;
CREATE ROLE oci_fence_writer NOLOGIN;
CREATE SCHEMA oci_fence_candidate;
REVOKE ALL ON SCHEMA oci_fence_candidate FROM PUBLIC;
CREATE DOMAIN oci_fence_candidate.digest AS text
    CHECK (VALUE ~ '^[0-9a-f]{64}$');
CREATE TABLE oci_fence_candidate.streams (
    stream_id uuid PRIMARY KEY,
    checkpoint_hash oci_fence_candidate.digest NOT NULL,
    epoch_hash oci_fence_candidate.digest NOT NULL UNIQUE,
    genesis_head oci_fence_candidate.digest NOT NULL,
    head oci_fence_candidate.digest NOT NULL,
    term bigint NOT NULL DEFAULT 0 CHECK (term >= 0),
    sequence bigint NOT NULL DEFAULT 0 CHECK (sequence >= 0),
    writer_login name,
    scope text NOT NULL DEFAULT 'synthetic-candidate-only' CHECK (scope='synthetic-candidate-only')
);
CREATE TABLE oci_fence_candidate.fence_events (
    stream_id uuid NOT NULL REFERENCES oci_fence_candidate.streams,
    term bigint NOT NULL CHECK(term>0),
    command_id uuid NOT NULL,
    prior_term bigint NOT NULL,
    head oci_fence_candidate.digest NOT NULL,
    writer_login name,
    controller_login name NOT NULL,
    PRIMARY KEY(stream_id,term),
    UNIQUE(stream_id,command_id)
);
CREATE TABLE oci_fence_candidate.commands (
    stream_id uuid NOT NULL REFERENCES oci_fence_candidate.streams,
    sequence bigint NOT NULL CHECK(sequence>0),
    command_id uuid NOT NULL,
    term bigint NOT NULL CHECK(term>0),
    writer_login name NOT NULL,
    prior_head oci_fence_candidate.digest NOT NULL,
    head oci_fence_candidate.digest NOT NULL,
    payload_hash oci_fence_candidate.digest NOT NULL,
    evidence_hash oci_fence_candidate.digest NOT NULL,
    payload bytea NOT NULL CHECK(octet_length(payload) BETWEEN 1 AND 1048576),
    PRIMARY KEY(stream_id,sequence),
    UNIQUE(stream_id,command_id),
    UNIQUE(stream_id,head),
    FOREIGN KEY(stream_id,term) REFERENCES oci_fence_candidate.fence_events(stream_id,term)
);
-- Receipt history is append-only even for accidental schema-owner DML.
-- Privileged owner/superuser compromise remains outside this trust boundary.
CREATE FUNCTION oci_fence_candidate.immutable_history() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
    RAISE EXCEPTION 'OCI immutable authority history' USING ERRCODE='55000';
END $$;
CREATE TRIGGER fence_events_immutable BEFORE UPDATE OR DELETE ON oci_fence_candidate.fence_events
FOR EACH ROW EXECUTE FUNCTION oci_fence_candidate.immutable_history();
CREATE TRIGGER commands_immutable BEFORE UPDATE OR DELETE ON oci_fence_candidate.commands
FOR EACH ROW EXECUTE FUNCTION oci_fence_candidate.immutable_history();

CREATE FUNCTION oci_fence_candidate.create_stream(p_stream uuid,
    p_checkpoint oci_fence_candidate.digest,p_epoch oci_fence_candidate.digest,
    p_genesis oci_fence_candidate.digest) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
SET synchronous_commit='on' AS $$
BEGIN
    IF NOT pg_has_role(session_user,'oci_fence_controller','MEMBER') OR pg_is_in_recovery()
    THEN RAISE EXCEPTION 'OCI controller authority required' USING ERRCODE='42501'; END IF;
    INSERT INTO oci_fence_candidate.streams(stream_id,checkpoint_hash,epoch_hash,genesis_head,head)
    VALUES(p_stream,p_checkpoint,p_epoch,p_genesis,p_genesis);
    RETURN jsonb_build_object('stream',p_stream,'term',0,'head',p_genesis,'writer',NULL,
        'scope','synthetic-candidate-only','externalAuthorityActivated',false);
END $$;

-- Transfer or revoke authority under the same row lock used by append.
-- No timeout lease, client clock, cached grant or offline promotion path.
CREATE FUNCTION oci_fence_candidate.advance_fence(p_stream uuid,p_expected_term bigint,
    p_expected_head oci_fence_candidate.digest,p_next_writer name,p_command uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
SET synchronous_commit='on' AS $$
DECLARE s oci_fence_candidate.streams%ROWTYPE;
        old oci_fence_candidate.fence_events%ROWTYPE;
BEGIN
    IF NOT pg_has_role(session_user,'oci_fence_controller','MEMBER') OR pg_is_in_recovery()
    THEN RAISE EXCEPTION 'OCI controller authority required' USING ERRCODE='42501'; END IF;
    IF p_command IS NULL OR p_expected_term IS NULL OR p_expected_head IS NULL
    THEN RAISE EXCEPTION 'OCI missing fence precondition' USING ERRCODE='22023'; END IF;
    SELECT * INTO STRICT s FROM oci_fence_candidate.streams WHERE stream_id=p_stream FOR UPDATE;
    SELECT * INTO old FROM oci_fence_candidate.fence_events WHERE stream_id=p_stream AND command_id=p_command;
    IF FOUND THEN
        IF old.prior_term IS DISTINCT FROM p_expected_term OR old.head IS DISTINCT FROM p_expected_head
           OR old.writer_login IS DISTINCT FROM p_next_writer OR old.controller_login IS DISTINCT FROM session_user
        THEN RAISE EXCEPTION 'OCI conflicting fence idempotency key' USING ERRCODE='23505'; END IF;
        RETURN jsonb_build_object('term',old.term,'head',old.head,'writer',old.writer_login,'replayed',true);
    END IF;
    IF s.term<>p_expected_term OR s.head<>p_expected_head
    THEN RAISE EXCEPTION 'OCI stale fence state' USING ERRCODE='40001'; END IF;
    IF p_next_writer IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM pg_roles r WHERE r.rolname=p_next_writer AND r.rolcanlogin
          AND NOT r.rolsuper AND NOT r.rolcreaterole AND NOT r.rolcreatedb AND NOT r.rolreplication
          AND NOT r.rolbypassrls AND pg_has_role(r.oid,'oci_fence_writer','MEMBER')
          AND NOT pg_has_role(r.oid,'oci_fence_controller','MEMBER')
    ) THEN RAISE EXCEPTION 'OCI invalid writer principal' USING ERRCODE='42501'; END IF;
    INSERT INTO oci_fence_candidate.fence_events(stream_id,term,command_id,prior_term,head,writer_login,controller_login)
    VALUES(p_stream,s.term+1,p_command,s.term,s.head,p_next_writer,session_user);
    UPDATE oci_fence_candidate.streams SET term=s.term+1,writer_login=p_next_writer WHERE stream_id=p_stream;
    RETURN jsonb_build_object('term',s.term+1,'head',s.head,'writer',p_next_writer,'replayed',false);
END $$;

-- A command is committed only at this endpoint. Local journals are not
-- authoritative substitutes. Evidence hash is a commitment supplied by the
-- caller: this kernel does NOT verify an OCI constitutional signature proof.
CREATE FUNCTION oci_fence_candidate.append_command(p_stream uuid,p_term bigint,
    p_expected_head oci_fence_candidate.digest,p_command uuid,
    p_payload bytea,p_evidence_hash oci_fence_candidate.digest) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
SET synchronous_commit='on' AS $$
DECLARE s oci_fence_candidate.streams%ROWTYPE;
        old oci_fence_candidate.commands%ROWTYPE;
        ph oci_fence_candidate.digest;
        next_head oci_fence_candidate.digest;
BEGIN
    IF NOT pg_has_role(session_user,'oci_fence_writer','MEMBER') OR pg_is_in_recovery()
    THEN RAISE EXCEPTION 'OCI writer principal required' USING ERRCODE='42501'; END IF;
    IF p_command IS NULL OR p_term IS NULL OR p_expected_head IS NULL OR p_evidence_hash IS NULL
       OR p_payload IS NULL OR octet_length(p_payload) NOT BETWEEN 1 AND 1048576
    THEN RAISE EXCEPTION 'OCI invalid command envelope' USING ERRCODE='22023'; END IF;
    ph=encode(sha256(p_payload),'hex');
    SELECT * INTO STRICT s FROM oci_fence_candidate.streams WHERE stream_id=p_stream FOR UPDATE;
    SELECT * INTO old FROM oci_fence_candidate.commands WHERE stream_id=p_stream AND command_id=p_command;
    IF FOUND THEN
        IF old.writer_login IS DISTINCT FROM session_user OR old.term IS DISTINCT FROM p_term
           OR old.prior_head IS DISTINCT FROM p_expected_head OR old.payload IS DISTINCT FROM p_payload
           OR old.evidence_hash IS DISTINCT FROM p_evidence_hash
        THEN RAISE EXCEPTION 'OCI conflicting command idempotency key' USING ERRCODE='23505'; END IF;
        -- Historical receipt recovery only; does not renew a stale fence.
        RETURN jsonb_build_object('sequence',old.sequence,'term',old.term,'head',old.head,'replayed',true);
    END IF;
    IF s.writer_login IS DISTINCT FROM session_user OR s.term<>p_term OR s.term=0
    THEN RAISE EXCEPTION 'OCI writer fenced' USING ERRCODE='42501'; END IF;
    IF s.head<>p_expected_head THEN RAISE EXCEPTION 'OCI stale predecessor head' USING ERRCODE='40001'; END IF;
    next_head=encode(sha256(convert_to(concat_ws('|','oci-fenced-command-v1',p_stream,
        s.checkpoint_hash,s.epoch_hash,s.sequence+1,s.term,p_command,s.head,ph,p_evidence_hash),'UTF8')),'hex');
    INSERT INTO oci_fence_candidate.commands(stream_id,sequence,command_id,term,writer_login,prior_head,head,payload_hash,evidence_hash,payload)
    VALUES(p_stream,s.sequence+1,p_command,s.term,session_user,s.head,next_head,ph,p_evidence_hash,p_payload);
    UPDATE oci_fence_candidate.streams SET sequence=s.sequence+1,head=next_head WHERE stream_id=p_stream;
    RETURN jsonb_build_object('sequence',s.sequence+1,'term',s.term,'head',next_head,'replayed',false);
END $$;

CREATE FUNCTION oci_fence_candidate.current_state(p_stream uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE s oci_fence_candidate.streams%ROWTYPE;
BEGIN
    IF pg_is_in_recovery() OR NOT (pg_has_role(session_user,'oci_fence_controller','MEMBER')
        OR pg_has_role(session_user,'oci_fence_writer','MEMBER'))
    THEN RAISE EXCEPTION 'OCI authoritative endpoint required' USING ERRCODE='42501'; END IF;
    SELECT * INTO STRICT s FROM oci_fence_candidate.streams WHERE stream_id=p_stream;
    RETURN jsonb_build_object('stream',p_stream,'term',s.term,'sequence',s.sequence,'head',s.head,
        'writer',s.writer_login,'epochHash',s.epoch_hash,'checkpointHash',s.checkpoint_hash,
        'scope',s.scope,'externalAuthorityActivated',false);
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA oci_fence_candidate FROM PUBLIC,oci_fence_controller,oci_fence_writer;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA oci_fence_candidate FROM PUBLIC;
GRANT USAGE ON SCHEMA oci_fence_candidate TO oci_fence_controller,oci_fence_writer;
GRANT EXECUTE ON FUNCTION oci_fence_candidate.create_stream(uuid,oci_fence_candidate.digest,oci_fence_candidate.digest,oci_fence_candidate.digest),
    oci_fence_candidate.advance_fence(uuid,bigint,oci_fence_candidate.digest,name,uuid)
TO oci_fence_controller;
GRANT EXECUTE ON FUNCTION oci_fence_candidate.append_command(uuid,bigint,oci_fence_candidate.digest,uuid,bytea,oci_fence_candidate.digest)
TO oci_fence_writer;
GRANT EXECUTE ON FUNCTION oci_fence_candidate.current_state(uuid) TO oci_fence_controller,oci_fence_writer;
COMMIT;
