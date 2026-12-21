"""OCI integrated offline closeout candidate. No production authority or external acceptance."""
import argparse
import base64
import hashlib
import importlib.util
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from types import SimpleNamespace

spec=importlib.util.spec_from_file_location("oci_quorum_closeout",Path(__file__).resolve().with_name("offline-quorum.py"))
q=importlib.util.module_from_spec(spec);spec.loader.exec_module(q)
core=q.core
journal=q.custody_publication
signatures=q.custody_signatures
CHUNK=4*1024*1024
MAX_SEGMENTS=1024
MAX_TOTAL=CHUNK*MAX_SEGMENTS
MAX_INDEX=8*1024*1024
MAX_FILES=20000
MAX_TIMESTAMP=256*1024
MAX_ROLLOVER_DEPTH=8
MAX_SUCCESSION_DEPTH=8


def pin(raw,expected):
    core.require(core.digest(expected) and core.sha(raw)==expected)
    return raw


def bounded_b64(encoded,limit):
    core.require(type(encoded) is str and len(encoded)<=4*((limit+2)//3))
    raw=base64.b64decode(encoded,validate=True)
    core.require(len(raw)<=limit and base64.b64encode(raw).decode("ascii")==encoded)
    return raw


def publication_entries(args,checkpoint):
    pins=(getattr(args,"epoch_hash",None),getattr(args,"epoch_genesis_hash",None))
    core.require(all(x is None for x in pins) or all(core.digest(x) for x in pins))
    return journal.evidence_snapshot(core,args.publication_store,args.publication_hash,q.checkpoint_pin(checkpoint),
               args.signing_policy_hash,q.history_commitment,epoch_pins=None if pins[0] is None else pins)


def exercise_snapshot(args,checkpoint):
    entries=publication_entries(args,checkpoint)
    conn=journal.connect(core,args.publication_store)
    try:
        conn.execute("PRAGMA query_only=ON");conn.execute("BEGIN")
        journal.read_current(core,conn,args.publication_hash,q.checkpoint_pin(checkpoint),args.signing_policy_hash,q.history_commitment)
        count=q.exercise_register_head(conn,checkpoint,args.exercise_hash)
        rows=conn.execute("SELECT decision_hash,raw,evidence,evidence_hash FROM recovery_exercises ORDER BY sequence").fetchall()
        core.require(count==len(rows)>0)
        conn.commit()
        return entries,rows
    finally:conn.close()


def verify_exercise_entry(checkpoint,raw,evidence,entries):
    decision=q.exercise_decision_fields(raw,checkpoint)
    publication=entries.get(decision["publicationHash"])
    core.require(publication is not None)
    event=core.parse_json(publication[0]);retained=core.parse_json(publication[1])
    core.require(event["custodyHead"]==decision["custodyHash"] and event["signingPolicyHash"]==decision["signingPolicyHash"])
    files=core.parse_json(evidence)
    required={"receipt.json","custody.json","challenge.json","policy.json","public.gpg",
              *["pair-%d.gpg"%i for i in range(3)],*["response-%d.json"%i for i in range(3)],
              "signature-0.sig","signature-1.sig"}
    core.require(type(files) is dict and set(files) in (required,required|{"signature-2.sig"}))
    def read(name,limit):return bounded_b64(files[name],limit)
    custody=pin(read("custody.json",q.MAX_RECORD),decision["custodyHash"])
    core.require(custody==bounded_b64(retained["history/"+decision["custodyHash"]+".json"],q.MAX_RECORD))
    record=q.inspect_record(core.parse_json(custody),checkpoint)
    core.require(record["version"]=="2.0.0")
    manifest=q.inspect_challenge(core.parse_json(pin(read("challenge.json",q.MAX_CHALLENGE),decision["challengeHash"])),checkpoint)
    core.require(all(manifest[key]==decision[key] for key in ("custodyHash","publicationHash","signingPolicyHash","exerciseRef","challengeId"))
                 and manifest["keys"]==record["keys"])
    for pair in manifest["pairs"]:
        i=pair["index"]
        pin(read("pair-%d.gpg"%i,q.MAX_CHALLENGE_CIPHER),pair["outerHash"])
        q.validate_challenge_response(read("response-%d.json"%i,q.MAX_CHALLENGE),manifest,pair)
    receipt=core.parse_json(pin(read("receipt.json",core.MAX_CHECKPOINT),decision["receiptHash"]))
    expected={"version":"1.0.0","status":"synthetic_recovery_challenge_matched",
              "checkpoint":q.checkpoint_pin(checkpoint),"challengeHash":decision["challengeHash"],
              "challengeId":decision["challengeId"],"exerciseRef":decision["exerciseRef"],
              "custodyHash":decision["custodyHash"],"publicationHash":decision["publicationHash"],
              "signingPolicyHash":decision["signingPolicyHash"],"keys":record["keys"],"verifiedPairCount":3,
              "responseHashes":[pair["responseHash"] for pair in manifest["pairs"]],
              "actualArchiveRecovered":False,"independentHumanCustodyVerified":False,
              "trustedTimestampVerified":False,"externalFreshnessVerified":False,
              "institutionalAuthorityVerified":False,"authorityActivated":False}
    core.require(core.json_bytes(receipt)==core.json_bytes(expected))
    policy=read("policy.json",core.MAX_CHECKPOINT);public=read("public.gpg",signatures.MAX_KEYRING)
    core.require(policy==bounded_b64(retained["current/policy.json"],core.MAX_CHECKPOINT)
                 and public==bounded_b64(retained["current/public.gpg"],signatures.MAX_KEYRING))
    with tempfile.TemporaryDirectory(prefix="oci-exercise-replay-") as directory:
        root=Path(directory);core.write_exclusive(root/"policy",policy);core.write_exclusive(root/"public",public)
        signers,keys=signatures.load_policy(core,q.fingerprint,q.checkpoint_pin,
            SimpleNamespace(signing_policy=root/"policy",signing_policy_hash=decision["signingPolicyHash"],
                            signing_public_keys=root/"public"),checkpoint,record["keys"]+record["retiredKeys"])
        identities=signatures.merge_identities(core,signatures.public_identities(core,keys),signatures.recovery_identities(core,record))
        signatures.require_separate_identities(core,identities,signers,record["keys"]+record["retiredKeys"])
        paths=[]
        for name in sorted(files):
            if name.startswith("signature-"):
                path=root/name;core.write_exclusive(path,read(name,signatures.MAX_SIGNATURE));paths.append(path)
        signatures.verify_detached(core,keys,signers,raw,paths)
    return decision


def export_exercises(args,checkpoint):
    entries,rows=exercise_snapshot(args,checkpoint)
    events={digest:(raw,evidence) for digest,raw,evidence in entries}
    args.destination.mkdir(mode=0o700)
    try:
        index=[]
        for i,(digest,raw,evidence,evidence_hash) in enumerate(rows,1):
            verify_exercise_entry(checkpoint,raw,evidence,events)
            folder=args.destination/("%04d"%i);folder.mkdir(mode=0o700)
            core.write_exclusive(folder/"decision.json",raw);core.write_exclusive(folder/"evidence.json",evidence)
            index.append([digest,evidence_hash])
        raw=core.json_bytes({"version":"1.0.0","purpose":"oci-exercise-transport","checkpoint":q.checkpoint_pin(checkpoint),
             "publicationHash":args.publication_hash,"exerciseHash":args.exercise_hash,"entries":index})
        core.write_exclusive(args.destination/"index.json",raw)
    except BaseException:
        shutil.rmtree(args.destination);raise
    return core.sha(raw)


def replay_exercises(args,checkpoint):
    events={digest:(raw,evidence) for digest,raw,evidence in publication_entries(args,checkpoint)}
    raw=pin(core.read_regular(args.transport/"index.json",MAX_INDEX),args.transport_hash)
    index=core.parse_json(raw)
    core.require(core.exact(index,"version purpose checkpoint publicationHash exerciseHash entries")
                 and index["version"]=="1.0.0" and index["purpose"]=="oci-exercise-transport"
                 and index["checkpoint"]==q.checkpoint_pin(checkpoint) and index["publicationHash"]==args.publication_hash
                 and index["exerciseHash"]==args.exercise_hash)
    rows=index["entries"];core.require(type(rows) is list and 0<len(rows)<=1000)
    core.require_directory(args.transport,{"index.json",*["%04d"%i for i in range(1,len(rows)+1)]})
    # Candidate sidecar, deliberately not a mutation of the verified publication journal.
    with tempfile.TemporaryDirectory(prefix=".oci-exercise-",dir=args.destination.parent) as directory:
        store=Path(directory)/"register.sqlite"
        conn=sqlite3.connect(store)
        try:
            for statement in q.EXERCISE_DDL:conn.execute(statement)
            previous=journal.ZERO;total=0
            for i,row in enumerate(rows,1):
                core.require(type(row) is list and len(row)==2 and all(core.digest(x) for x in row))
                folder=args.transport/("%04d"%i);core.require_directory(folder,{"decision.json","evidence.json"})
                decision_raw=pin(core.read_regular(folder/"decision.json",core.MAX_CHECKPOINT),row[0])
                evidence=pin(core.read_regular(folder/"evidence.json",q.MAX_EXERCISE_EVIDENCE),row[1])
                total+=len(evidence);core.require(total<=journal.MAX_EVIDENCE)
                decision=verify_exercise_entry(checkpoint,decision_raw,evidence,events)
                core.require(decision["sequence"]==i and decision["previousDecisionHash"]==previous)
                conn.execute("INSERT INTO recovery_exercises VALUES(?,?,?,?,?,?,?,?)",
                    (i,row[0],decision["challengeHash"],decision["challengeId"],decision["exerciseRef"],decision_raw,evidence,row[1]))
                previous=row[0]
            core.require(previous==args.exercise_hash and q.exercise_register_head(conn,checkpoint,previous)==len(rows))
            conn.commit()
        finally:conn.close()
        os.link(store,args.destination)
    return {"exerciseHash":previous,"count":len(rows),"currentPublicationMatch":decision["publicationHash"]==args.publication_hash,
            "sidecarOnly":True,"authorityActivated":False}


EXERCISE_ADOPTION_DDL=(
    "CREATE TABLE IF NOT EXISTS exercise_adoptions (digest TEXT PRIMARY KEY, raw BLOB NOT NULL, proof BLOB NOT NULL, proof_hash TEXT NOT NULL)",
    "CREATE TRIGGER IF NOT EXISTS exercise_adoptions_no_update BEFORE UPDATE ON exercise_adoptions BEGIN SELECT RAISE(ABORT,'immutable adoption'); END",
    "CREATE TRIGGER IF NOT EXISTS exercise_adoptions_no_delete BEFORE DELETE ON exercise_adoptions BEGIN SELECT RAISE(ABORT,'immutable adoption'); END",
)


def adoption_rows(conn,checkpoint,expected):
    present=conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='recovery_exercises'").fetchone()
    if present is None:
        core.require(expected==journal.ZERO);return []
    count=q.exercise_register_head(conn,checkpoint,expected)
    rows=conn.execute("SELECT sequence,decision_hash,challenge_hash,challenge_id,exercise_ref,raw,evidence,evidence_hash FROM recovery_exercises ORDER BY sequence").fetchall()
    core.require(len(rows)==count)
    return rows


def adopt_exercises(args,checkpoint):
    # New candidate journal only. Independent current pins and a signed
    # adoption instrument are required; never overwrite the original.
    raw=pin(core.read_regular(args.adoption,core.MAX_CHECKPOINT),args.adoption_hash)
    decision=core.parse_json(raw)
    core.require(core.exact(decision,"version purpose checkpoint publicationHash signingPolicyHash epochHash previousExerciseHash exerciseHash transportHash authorityRef scope")
                 and decision["version"]=="1.0.0" and decision["purpose"]=="oci-exercise-register-adoption"
                 and decision["checkpoint"]==q.checkpoint_pin(checkpoint)
                 and decision["publicationHash"]==args.publication_hash
                 and decision["signingPolicyHash"]==args.signing_policy_hash
                 and decision["epochHash"]==args.epoch_hash
                 and decision["previousExerciseHash"]==args.previous_exercise_hash
                 and decision["exerciseHash"]==args.exercise_hash
                 and decision["transportHash"]==args.transport_hash
                 and core.digest(args.previous_exercise_hash)
                 and args.previous_exercise_hash!=args.exercise_hash
                 and core.ref(decision["authorityRef"]) and decision["scope"]=="verified-exercise-register-only")
    core.require(type(args.adoption_signature) is list and 2<=len(args.adoption_signature)<=3)
    with tempfile.TemporaryDirectory(prefix=".oci-exercise-adoption-",dir=args.destination.parent) as directory:
        root=Path(directory);candidate=root/"journal.sqlite";sidecar=root/"register.sqlite"
        source=sqlite3.connect(args.publication_store.resolve().as_uri()+"?mode=ro",uri=True,timeout=10,isolation_level=None)
        try:
            core.require(core.stat.S_ISREG(args.publication_store.lstat().st_mode) and args.publication_store.stat().st_size<=journal.MAX_DB)
            source.execute("PRAGMA query_only=ON");source.execute("BEGIN")
            journal.require_operational(core,source)
            state=journal.read_current(core,source,args.publication_hash,q.checkpoint_pin(checkpoint),args.signing_policy_hash,q.history_commitment)
            core.require(state["record"] is not None and state.get("epoch")==args.epoch_hash)
            retained=adoption_rows(source,checkpoint,args.previous_exercise_hash)
            # The read transaction pins the source snapshot during backup.
            target=sqlite3.connect(candidate)
            try:source.backup(target)
            finally:target.close()
            source.commit()
        finally:source.close()
        os.chmod(candidate,0o600)
        # Reconstruct all imported entries against the copied current
        # publication history, not a caller-supplied sidecar database.
        copied=SimpleNamespace(**{**vars(args),"publication_store":candidate,"destination":sidecar})
        result=replay_exercises(copied,checkpoint)
        core.require(result["currentPublicationMatch"])
        entries={digest:(event,evidence) for digest,event,evidence in publication_entries(copied,checkpoint)}
        event,evidence=entries[args.publication_hash]
        files=core.parse_json(evidence);publication=core.parse_json(event)
        policy=bounded_b64(files["current/policy.json"],core.MAX_CHECKPOINT)
        public=bounded_b64(files["current/public.gpg"],signatures.MAX_KEYRING)
        recovery=set();identities=signatures.public_identities(core,public)
        for name,encoded in files.items():
            if name.startswith("history/"):
                record=q.inspect_record(core.parse_json(bounded_b64(encoded,q.MAX_RECORD)),checkpoint)
                recovery.update(record["keys"]+record["retiredKeys"])
                identities=signatures.merge_identities(core,identities,signatures.recovery_identities(core,record))
        core.write_exclusive(root/"policy",policy);core.write_exclusive(root/"public",public)
        signers,keys=signatures.load_policy(core,q.fingerprint,q.checkpoint_pin,
            SimpleNamespace(signing_policy=root/"policy",signing_policy_hash=args.signing_policy_hash,
                            signing_public_keys=root/"public"),checkpoint,sorted(recovery))
        signatures.require_separate_identities(core,identities,signers,recovery)
        sigs=[core.read_regular(path,signatures.MAX_SIGNATURE) for path in args.adoption_signature]
        sigpaths=[]
        for i,sig in enumerate(sigs):
            path=root/("signature-%d.sig"%i);core.write_exclusive(path,sig);sigpaths.append(path)
        signatures.verify_detached(core,keys,signers,raw,sigpaths)
        proof=core.json_bytes([base64.b64encode(data).decode("ascii") for data in [policy,public,*sigs]])
        conn=journal.connect(core,candidate)
        incoming=sqlite3.connect(sidecar.resolve().as_uri()+"?mode=ro",uri=True)
        try:
            rows=adoption_rows(incoming,checkpoint,args.exercise_hash)
            core.require(len(rows)>len(retained) and rows[:len(retained)]==retained)
            conn.execute("BEGIN IMMEDIATE")
            journal.require_operational(core,conn)
            journal.read_current(core,conn,args.publication_hash,q.checkpoint_pin(checkpoint),args.signing_policy_hash,q.history_commitment)
            core.require(adoption_rows(conn,checkpoint,args.previous_exercise_hash)==retained)
            for statement in q.EXERCISE_DDL:conn.execute(statement)
            for statement in EXERCISE_ADOPTION_DDL:conn.execute(statement)
            for row in rows[len(retained):]:conn.execute("INSERT INTO recovery_exercises VALUES(?,?,?,?,?,?,?,?)",row)
            conn.execute("INSERT INTO exercise_adoptions VALUES(?,?,?,?)",(args.adoption_hash,raw,proof,core.sha(proof)))
            core.require(q.exercise_register_head(conn,checkpoint,args.exercise_hash)==len(rows))
            core.require(conn.execute("PRAGMA page_count").fetchone()[0]*conn.execute("PRAGMA page_size").fetchone()[0]<=journal.MAX_DB)
            conn.commit()
        finally:
            incoming.close();conn.close()
        # Source is never mutated. Exclusive output remains a local
        # candidate; external routing and active authority are separate.
        os.link(candidate,args.destination)
    return {"adoptionHash":args.adoption_hash,"exerciseHash":args.exercise_hash,"count":len(rows),
            "sourceReplaced":False,"localRegisterReconstructed":True,"authorityActivated":False}


def capacity_report(args,checkpoint):
    # Non-mutating snapshot; distinguish physical allocation from retained
    # evidence and sequence limits. No silent pruning or limit override.
    meta=args.publication_store.lstat()
    core.require(core.stat.S_ISREG(meta.st_mode) and 0<meta.st_size<=journal.MAX_DB)
    conn=sqlite3.connect(args.publication_store.resolve().as_uri()+"?mode=ro",uri=True,timeout=10,isolation_level=None)
    try:
        conn.execute("PRAGMA query_only=ON");conn.execute("BEGIN")
        state=journal.read_current(core,conn,args.publication_hash,q.checkpoint_pin(checkpoint),args.signing_policy_hash,q.history_commitment)
        page_size=conn.execute("PRAGMA page_size").fetchone()[0]
        allocated=page_size*conn.execute("PRAGMA page_count").fetchone()[0]
        free=page_size*conn.execute("PRAGMA freelist_count").fetchone()[0]
        evidence=conn.execute("SELECT COALESCE(SUM(length(evidence)),0) FROM publication_evidence").fetchone()[0]
        exercises=conn.execute("SELECT 1 FROM sqlite_master WHERE name='recovery_exercises' AND type='table'").fetchone()
        exercise_bytes=conn.execute("SELECT COALESCE(SUM(length(evidence)),0) FROM recovery_exercises").fetchone()[0] if exercises else 0
        core.require(0<=evidence<=journal.MAX_EVIDENCE and 0<=allocated<=journal.MAX_DB)
        pressure=max(allocated/journal.MAX_DB,evidence/journal.MAX_EVIDENCE,state["sequence"]/journal.MAX_EVENTS)
        conn.commit()
    finally:conn.close()
    return {"publicationHash":args.publication_hash,"epochHash":state.get("epoch"),"sequence":state["sequence"],
            "sequenceRemaining":journal.MAX_EVENTS-state["sequence"],"databaseBytes":allocated,"freePageBytes":free,
            "databaseHeadroomBytes":journal.MAX_DB-allocated,"publicationEvidenceBytes":evidence,
            "publicationEvidenceHeadroomBytes":journal.MAX_EVIDENCE-evidence,"exerciseEvidenceBytes":exercise_bytes,
            "capacityStatus":"rollover_required" if pressure>=0.9 else ("review_required" if pressure>=0.75 else "within_review_threshold"),
            "liveRolloverImplemented":False,"safeToAppendGuaranteed":False}


def verify_archive_exercise(args,checkpoint):
    record=q.read_pinned_record(args.custody_record,args.custody_hash,checkpoint)
    current=journal.inspect_operational(core,args.publication_store,args.publication_hash,q.checkpoint_pin(checkpoint),args.signing_policy_hash,q.history_commitment)
    core.require(current["record"] is not None and current["record"]["custodyHead"]==args.custody_hash)
    catalog=q.inspect_archive(args.archive,record["catalogHash"],checkpoint)
    core.require(catalog["keys"]==record["keys"])
    core.require_directory(args.restorations,{"pair-0","pair-1","pair-2"})
    for i in range(3):core.verify_restored(args.checkpoint,args.restorations/("pair-%d"%i))
    receipt=core.json_bytes({"version":"1.0.0","status":"three_restored_archives_match",
       "checkpoint":q.checkpoint_pin(checkpoint),"publicationHash":args.publication_hash,
       "custodyHash":args.custody_hash,"catalogHash":record["catalogHash"],"exerciseRef":args.exercise_ref,
       "verifiedRestorationCount":3,"decryptionProvenanceVerified":False,"semanticRestorationVerified":False,
       "disconnectedOperationsObserved":False,"independentReview":False,"authorityActivated":False})
    core.require(core.ref(args.exercise_ref));core.write_exclusive(args.destination,receipt)
    return core.sha(receipt)


def safe_relative(path):
    return type(path) is str and 0<len(path)<=240 and all(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}",x) and x not in (".","..") for x in path.split("/"))


def tree_files(root):
    core.require(core.stat.S_ISDIR(root.lstat().st_mode))
    files=[]
    for directory,dirs,names in os.walk(root,followlinks=False):
        folder=Path(directory)
        for name in dirs:core.require(core.stat.S_ISDIR((folder/name).lstat().st_mode))
        for name in names:
            path=folder/name;relative=path.relative_to(root).as_posix()
            core.require(safe_relative(relative) and core.stat.S_ISREG(path.lstat().st_mode))
            files.append((relative,path));core.require(len(files)<=MAX_FILES)
    core.require(bool(files))
    return sorted(files)


def pack_segments(args,checkpoint):
    source=tree_files(args.source)
    core.require(not args.destination.resolve().is_relative_to(args.source.resolve()))
    args.destination.mkdir(mode=0o700)
    index=[];chunks=[];total=0
    try:
        for name,path in source:
            digest=hashlib.sha256();size=0;parts=[]
            with path.open("rb") as stream:
                while True:
                    raw=stream.read(CHUNK)
                    if not raw:break
                    total+=len(raw);size+=len(raw)
                    core.require(total<=MAX_TOTAL and len(chunks)<MAX_SEGMENTS)
                    label="segment-%06d.bin"%len(chunks)
                    core.write_exclusive(args.destination/label,raw)
                    chunks.append([label,len(raw),core.sha(raw)])
                    parts.append(label);digest.update(raw)
            index.append([name,size,digest.hexdigest(),parts])
        manifest=core.json_bytes({"version":"1.0.0","purpose":"oci-segmented-candidate","checkpoint":q.checkpoint_pin(checkpoint),
                       "files":index,"segments":chunks,"totalBytes":total})
        core.require(len(manifest)<=MAX_INDEX)
        core.write_exclusive(args.destination/"index.json",manifest)
    except BaseException:
        shutil.rmtree(args.destination);raise
    return core.sha(manifest)


def segment_index(args,checkpoint):
    raw=pin(core.read_regular(args.transport/"index.json",MAX_INDEX),args.transport_hash)
    index=core.parse_json(raw)
    core.require(core.exact(index,"version purpose checkpoint files segments totalBytes")
                 and index["version"]=="1.0.0" and index["purpose"]=="oci-segmented-candidate"
                 and index["checkpoint"]==q.checkpoint_pin(checkpoint))
    files=index["files"];segments=index["segments"]
    core.require(type(files) is list and 0<len(files)<=MAX_FILES and type(segments) is list and len(segments)<=MAX_SEGMENTS)
    for i,row in enumerate(segments):
        core.require(type(row) is list and len(row)==3 and row[0]=="segment-%06d.bin"%i
                     and type(row[1]) is int and 0<row[1]<=CHUNK and core.digest(row[2]))
    known={row[0]:row for row in segments};names=[];used=[];total=0
    for row in files:
        core.require(type(row) is list and len(row)==4 and safe_relative(row[0])
                     and type(row[1]) is int and 0<=row[1]<=MAX_TOTAL and core.digest(row[2]) and type(row[3]) is list
                     and all(type(x) is str and x in known for x in row[3]))
        core.require(sum(known[x][1] for x in row[3])==row[1])
        names.append(row[0]);used.extend(row[3]);total+=row[1]
    core.require(names==sorted(set(names)) and used==[row[0] for row in segments]
                 and type(index["totalBytes"]) is int and total==index["totalBytes"]<=MAX_TOTAL)
    core.require_directory(args.transport,{"index.json",*known})
    return index,raw,known


def unpack_segments(args,checkpoint):
    index,_,known=segment_index(args,checkpoint)
    # Stage every verified file privately; publish a completion marker last.
    with tempfile.TemporaryDirectory(prefix=".oci-segments-",dir=args.destination.parent) as directory:
        root=Path(directory)
        for name,size,digest,parts in index["files"]:
            path=root/name;path.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
            actual=hashlib.sha256()
            with path.open("xb") as stream:
                for label in parts:
                    _,length,expected=known[label]
                    raw=pin(core.read_regular(args.transport/label,length),expected)
                    core.require(len(raw)==length);stream.write(raw);actual.update(raw)
                stream.flush();os.fsync(stream.fileno())
            core.require(path.stat().st_size==size and actual.hexdigest()==digest)
        # Exclusive destination creation after full byte verification.
        args.destination.mkdir(mode=0o700)
        for name,_ in tree_files(root):
            path=args.destination/name;path.parent.mkdir(mode=0o700,parents=True,exist_ok=True);os.link(root/name,path)
    result={"transportHash":args.transport_hash,"fileCount":len(index["files"]),"totalBytes":index["totalBytes"]}
    # Reserved marker outside the restored directory is not needed for
    # trust: callers must verify the restored inventory against the index.
    return result


def timestamp_verify(args):
    # Exact RFC3161 response and independent TSA CA pin; external trust
    # establishment is mandatory. No caller-selected fake clock.
    evidence=pin(core.read_regular(args.evidence,MAX_INDEX),args.evidence_hash)
    response=pin(core.read_regular(args.timestamp,MAX_TIMESTAMP),args.timestamp_hash)
    trust=pin(core.read_regular(args.tsa_ca,MAX_TIMESTAMP),args.tsa_ca_hash)
    with tempfile.TemporaryDirectory(prefix="oci-timestamp-") as directory:
        root=Path(directory)
        for name,data in (("evidence",evidence),("response.tsr",response),("ca.pem",trust)):core.write_exclusive(root/name,data)
        empty=root/"empty-ca";empty.mkdir(mode=0o700)
        env={**os.environ,"LC_ALL":"C","SSL_CERT_FILE":str(root/"ca.pem"),"SSL_CERT_DIR":str(empty)}
        cmd=["openssl","ts","-verify","-data",str(root/"evidence"),"-in",str(root/"response.tsr"),"-CAfile",str(root/"ca.pem"),"-CApath",str(empty)]
        result=subprocess.run(cmd,capture_output=True,timeout=30,check=False,env=env)
        core.require(result.returncode==0 and b"Verification: OK" in result.stdout)
        result=subprocess.run(["openssl","ts","-reply","-in",str(root/"response.tsr"),"-text"],capture_output=True,timeout=30,env={**os.environ,"LC_ALL":"C"})
        core.require(result.returncode==0 and len(result.stdout)<=MAX_TIMESTAMP
                     and re.search(rb"^Hash Algorithm: sha(256|384|512)$",result.stdout,re.MULTILINE) is not None)
        # OpenSSL provides the authenticated UTC genTime after verification.
        import datetime
        match=re.search(rb"^Time stamp: (.+) GMT$",result.stdout,re.MULTILINE)
        core.require(match is not None)
        value=match[1].decode("ascii")
        value=re.sub(r"\.\d+","",value)
        instant=datetime.datetime.strptime(value,"%b %d %H:%M:%S %Y").replace(tzinfo=datetime.timezone.utc)
        return int(instant.timestamp())


def verify_timestamped_signatures(args,checkpoint):
    # The authenticated timestamp covers the exact detached signature set
    # and policy/keyring, not just an unsigned event digest.
    instant=timestamp_verify(args)
    raw=pin(core.read_regular(args.evidence,MAX_INDEX),args.evidence_hash)
    evidence=core.parse_json(raw)
    data=core.read_regular(args.signed_event,core.MAX_CHECKPOINT)
    policy=core.read_regular(args.signing_policy,core.MAX_CHECKPOINT)
    public=core.read_regular(args.signing_public_keys,signatures.MAX_KEYRING)
    core.require(type(args.signature) is list and 2<=len(args.signature)<=3)
    sigs=[core.read_regular(path,signatures.MAX_SIGNATURE) for path in args.signature]
    core.require(evidence=={"version":"1.0.0","purpose":"oci-timestamped-signature-evidence",
                 "checkpoint":q.checkpoint_pin(checkpoint),"eventHash":core.sha(data),"policyHash":core.sha(policy),
                 "publicKeysHash":core.sha(public),"signatureHashes":[core.sha(sig) for sig in sigs]})
    with tempfile.TemporaryDirectory(prefix="oci-historical-signatures-") as directory:
        root=Path(directory)
        core.write_exclusive(root/"policy",policy);core.write_exclusive(root/"public",public)
        signers,keys=signatures.load_policy(core,q.fingerprint,q.checkpoint_pin,
             SimpleNamespace(signing_policy=root/"policy",signing_policy_hash=core.sha(policy),signing_public_keys=root/"public"),
             checkpoint,[])
        paths=[]
        for i,sig in enumerate(sigs):
            path=root/("signature-%d"%i);core.write_exclusive(path,sig);paths.append(path)
        verified=signatures.verify_detached(core,keys,signers,data,paths,verified_time=instant)
    return {"verifiedTimestampUnix":instant,"verifiedSignatureCount":len(verified),"eventHash":core.sha(data),
            "signatureValidityUnderSuppliedMetadataAtTimestamp":True,"historicalCompromiseStatusProven":False,
            "historicalInstitutionalAuthorityProven":False,"currentValidityProven":False}


EPOCH_PINS=("genesis_policy_hash","left_index_hash","left_publication_hash","left_policy_hash","left_revocation_hash",
            "right_index_hash","right_publication_hash","right_policy_hash","right_revocation_hash",
            "decision_hash","adjudicator_policy_hash","convergence_hash","new_policy_hash",
            "epoch_index_hash","epoch_genesis_hash","epoch_final_publication_hash","epoch_final_policy_hash")
MAX_HEADER=16*1024*1024
MAX_SEALED_SEGMENT=CHUNK+1024*1024


def epoch_package_args(root,checkpoint,package_hash,destination):
    raw=pin(core.read_regular(root/"package.json",core.MAX_CHECKPOINT),package_hash)
    package=core.parse_json(raw)
    core.require(core.exact(package,"version purpose checkpoint pins mandateRef previousRegistryPins")
                 and package["version"]=="1.0.0" and package["purpose"]=="oci-complete-epoch-evidence"
                 and package["checkpoint"]==q.checkpoint_pin(checkpoint) and core.ref(package["mandateRef"]))
    pins=package["pins"];prior=package["previousRegistryPins"]
    core.require(type(pins) is dict and set(pins)==set(EPOCH_PINS) and all(core.digest(x) for x in pins.values())
                 and core.exact(prior,"left right") and all(x is None or core.digest(x) for x in prior.values()))
    core.require_directory(root,{"package.json","left","right","epoch","proofs"})
    proof=root/"proofs";names={"decision.json","policy.json","public.gpg","convergence.json","new-policy.json","new-public.gpg",
                               "left-registry.json","right-registry.json","left-registry-policy.json","right-registry-policy.json",
                               "left-registry-public.gpg","right-registry-public.gpg"}
    args=SimpleNamespace(**pins,mandate_ref=package["mandateRef"],left_transport=root/"left",right_transport=root/"right",
          epoch_transport=root/"epoch",decision=proof/"decision.json",adjudicator_policy=proof/"policy.json",
          adjudicator_public_keys=proof/"public.gpg",convergence=proof/"convergence.json",new_policy=proof/"new-policy.json",
          new_public_keys=proof/"new-public.gpg",destination=destination,
          epoch_local_store=None,epoch_local_publication_hash=None,epoch_local_policy_hash=None)
    def sigs(prefix):
        present=[proof/(prefix+"%d.sig"%i) for i in range(1,4) if (proof/(prefix+"%d.sig"%i)).exists()]
        core.require(len(present) in (2,3) and [x.name for x in present]==[prefix+"%d.sig"%i for i in range(1,len(present)+1)])
        names.update(x.name for x in present)
        return present
    args.adjudicator_signature=sigs("signature-")
    args.convergence_adjudicator_signature=sigs("adjudicator-convergence-signature-")
    args.new_signature=sigs("new-convergence-signature-")
    for side in ("left","right"):
        setattr(args,side+"_revocation_checkpoint",proof/(side+"-registry.json"))
        setattr(args,side+"_revocation_signature",sigs(side+"-registry-signature-"))
        previous=proof/(side+"-registry-previous.json") if prior[side] is not None else None
        if previous is not None:names.add(previous.name)
        setattr(args,side+"_previous_revocation_checkpoint",previous)
        setattr(args,side+"_previous_revocation_hash",prior[side])
    core.require_directory(proof,names)
    # Auxiliary registry policy copies are checked against the verified
    # terminal transport and not silently trusted or ignored.
    for side in ("left","right"):
        transport=getattr(args,side+"_transport")
        index=core.parse_json(core.read_regular(transport/"index.json",256*1024))
        core.require(type(index) is dict and type(index.get("publications")) is list and 0<len(index["publications"])<=journal.MAX_EVENTS)
        terminal=transport/("%04d"%len(index["publications"]))/"current"
        for name,limit in (("policy.json",core.MAX_CHECKPOINT),("public.gpg",signatures.MAX_KEYRING)):
            core.require(core.read_regular(proof/(side+"-registry-"+name),limit)==core.read_regular(terminal/name,limit))
    return args


def verify_epoch_package(root,checkpoint,package_hash,destination,depth=0):
    core.require(type(depth) is int and 0<=depth<=MAX_ROLLOVER_DEPTH)
    raw=pin(core.read_regular(root/"package.json",core.MAX_CHECKPOINT),package_hash)
    package=core.parse_json(raw)
    if type(package) is dict and package.get("purpose")=="oci-rolled-epoch-evidence":
        core.require(depth<MAX_ROLLOVER_DEPTH)
        return verify_rolled_package(root,checkpoint,package,destination,depth)
    args=epoch_package_args(root,checkpoint,package_hash,destination)
    q.adjudicate_fork(args,checkpoint,converge=True,activate=True,replay_epoch=True)
    state=journal.inspect(core,destination/"epoch.sqlite",args.epoch_final_publication_hash,q.checkpoint_pin(checkpoint),
                          args.epoch_final_policy_hash,q.history_commitment)
    core.require(state.get("epoch")==args.convergence_hash)
    return args,state


def current_epoch_policy(args,state,checkpoint,root):
    entries=journal.evidence_snapshot(core,args.destination/"epoch.sqlite",args.epoch_final_publication_hash,
                   q.checkpoint_pin(checkpoint),args.epoch_final_policy_hash,q.history_commitment,
                   epoch_pins=(args.convergence_hash,args.epoch_genesis_hash))
    retained=core.parse_json(entries[-1][2])
    policy=bounded_b64(retained["current/policy.json"],core.MAX_CHECKPOINT)
    public=bounded_b64(retained["current/public.gpg"],signatures.MAX_KEYRING)
    record=q.inspect_record(core.parse_json(bounded_b64(retained["history/"+state["record"]["custodyHead"]+".json"],q.MAX_RECORD)),checkpoint)
    core.write_exclusive(root/"terminal-policy.json",policy);core.write_exclusive(root/"terminal-public.gpg",public)
    signers,keys=signatures.load_policy(core,q.fingerprint,q.checkpoint_pin,
            SimpleNamespace(signing_policy=root/"terminal-policy.json",signing_policy_hash=args.epoch_final_policy_hash,
                            signing_public_keys=root/"terminal-public.gpg"),checkpoint,record["keys"]+record["retiredKeys"])
    return signers,keys


def disclosure_header(args,plain_index):
    grant=pin(core.read_regular(args.grant,core.MAX_CHECKPOINT),args.grant_hash)
    revocation=pin(core.read_regular(args.revocation, q.MAX_REVOCATION_CHECKPOINT),args.revocation_hash)
    core.require(type(args.grant_signature) is list and 2<=len(args.grant_signature)<=3
                 and type(args.revocation_signature) is list and 2<=len(args.revocation_signature)<=3)
    def encode(raw):return base64.b64encode(raw).decode("ascii")
    previous=None
    if args.previous_revocation is not None:
        previous=encode(pin(core.read_regular(args.previous_revocation,q.MAX_REVOCATION_CHECKPOINT),args.previous_revocation_hash))
    return core.json_bytes({"version":"1.0.0","purpose":"oci-epoch-disclosure-header",
              "index":encode(plain_index),"grant":encode(grant),
              "grantSignatures":[encode(core.read_regular(path,signatures.MAX_SIGNATURE)) for path in args.grant_signature],
              "revocation":encode(revocation),"previousRevocation":previous,
              "revocationSignatures":[encode(core.read_regular(path,signatures.MAX_SIGNATURE)) for path in args.revocation_signature]})


def validate_disclosure(args,checkpoint,header,epoch,state,root,recipient_public=None):
    core.require(core.exact(header,"version purpose index grant grantSignatures revocation previousRevocation revocationSignatures")
                 and header["version"]=="1.0.0" and header["purpose"]=="oci-epoch-disclosure-header")
    pin(bounded_b64(header["index"],MAX_INDEX),args.transport_hash)
    raw=pin(bounded_b64(header["grant"],core.MAX_CHECKPOINT),args.grant_hash)
    grant=core.parse_json(raw)
    core.require(core.exact(grant,"version purpose checkpoint epochHash publicationHash signingPolicyHash packageHash transportHash recipientKey recipientRef purposeRef authorityRef scope")
                 and grant["version"]=="1.0.0" and grant["purpose"]=="oci-epoch-disclosure-authorization"
                 and grant["checkpoint"]==q.checkpoint_pin(checkpoint)
                 and grant["epochHash"]==epoch.convergence_hash and grant["publicationHash"]==epoch.epoch_final_publication_hash
                 and grant["signingPolicyHash"]==epoch.epoch_final_policy_hash
                 and grant["packageHash"]==args.package_hash and grant["transportHash"]==args.transport_hash
                 and grant["recipientKey"]==args.recipient_key and q.fingerprint(args.recipient_key)
                 and grant["recipientRef"]==args.recipient_ref and core.ref(args.recipient_ref)
                 and grant["purposeRef"]==args.purpose_ref and core.ref(args.purpose_ref)
                 and core.ref(grant["authorityRef"]) and grant["scope"]=="complete-epoch-evidence")
    signers,public=current_epoch_policy(epoch,state,checkpoint,root)
    identities=state["epochKeys"]["identities"]
    blocked=state["epochKeys"]["retired"]|state["epochKeys"]["active"]
    for keys in state["epochKeys"]["reserved"].values():blocked=blocked|keys
    entries=journal.evidence_snapshot(core,epoch.destination/"epoch.sqlite",epoch.epoch_final_publication_hash,
                  q.checkpoint_pin(checkpoint),epoch.epoch_final_policy_hash,q.history_commitment,
                  epoch_pins=(epoch.convergence_hash,epoch.epoch_genesis_hash))
    for _,_,evidence in entries:
        for name,encoded in core.parse_json(evidence).items():
            if name.startswith("history/"):
                record=q.inspect_record(core.parse_json(bounded_b64(encoded,q.MAX_RECORD)),checkpoint)
                blocked=blocked|set(record["keys"])|set(record["retiredKeys"])
    if recipient_public is not None:
        identities=signatures.merge_identities(core,identities,signatures.public_identities(core,recipient_public))
        signatures.identity_owners(core,identities,[args.recipient_key],require_primary=True)
    signatures.require_separate_identities(core,identities,[args.recipient_key],blocked)
    def verify(prefix,data,encoded):
        core.require(type(encoded) is list and 2<=len(encoded)<=3)
        paths=[]
        for i,value in enumerate(encoded):
            path=root/(prefix+"-%d.sig"%i);core.write_exclusive(path,bounded_b64(value,signatures.MAX_SIGNATURE));paths.append(path)
        signatures.verify_detached(core,public,signers,data,paths)
    verify("grant",raw,header["grantSignatures"])
    revocation=pin(bounded_b64(header["revocation"],q.MAX_REVOCATION_CHECKPOINT),args.revocation_hash)
    snapshot=q.parse_revocation_checkpoint(revocation,checkpoint,epoch.epoch_final_publication_hash,epoch.epoch_final_policy_hash)
    previous=None
    if header["previousRevocation"] is not None:
        previous=root/"previous.json"
        core.write_exclusive(previous,pin(bounded_b64(header["previousRevocation"],q.MAX_REVOCATION_CHECKPOINT),args.previous_revocation_hash))
    q.check_revocation_predecessor(snapshot,previous,args.previous_revocation_hash,checkpoint,
                       epoch.epoch_final_publication_hash,epoch.epoch_final_policy_hash)
    verify("revocation",revocation,header["revocationSignatures"])
    core.require(args.grant_hash in snapshot["grants"] and args.grant_hash not in snapshot["revoked"])
    return grant


def seal_epoch(args,checkpoint):
    index,raw,known=segment_index(args,checkpoint)
    recipient=core.read_regular(args.recipient_public_key,signatures.MAX_KEYRING)
    # All evidence verified from the exact plaintext segments before any
    # ciphertext is published. Private staging is required.
    with tempfile.TemporaryDirectory(prefix=".oci-epoch-seal-",dir=args.destination.parent) as directory:
        root=Path(directory);package=root/"package"
        unpack_segments(SimpleNamespace(transport=args.transport,transport_hash=args.transport_hash,destination=package),checkpoint)
        epoch,state=verify_epoch_package(package,checkpoint,args.package_hash,root/"verified")
        header=disclosure_header(args,raw);core.require(len(header)<=MAX_HEADER)
        validate_disclosure(args,checkpoint,core.parse_json(header),epoch,state,root,recipient)
        home=root/"gpg";home.mkdir(mode=0o700)
        identities=signatures.public_identities(core,recipient)
        core.require({owner for owner,_,_ in identities}=={args.recipient_key})
        path=root/"recipient.gpg";core.write_exclusive(path,recipient)
        imported=subprocess.run(["gpg","--no-options","--homedir",str(home),"--batch","--no-tty","--disable-dirmngr","--import",str(path)],capture_output=True,timeout=30)
        core.require(imported.returncode==0)
        secret=subprocess.run(["gpg","--no-options","--homedir",str(home),"--batch","--with-colons","--list-secret-keys"],capture_output=True,timeout=30)
        core.require(secret.returncode==0 and not any(line.startswith((b"sec:",b"ssb:")) for line in secret.stdout.splitlines()))
        output=root/"sealed";output.mkdir(mode=0o700)
        def seal(name,data,limit):
            # Protected temporary file; no private keys enter this workspace.
            with tempfile.TemporaryFile(mode="w+b",dir=root) as source:
                source.write(data);source.seek(0);cipher=core.run_gpg(source,home,args.recipient_key,True,output_limit=limit)
            core.write_exclusive(output/name,cipher)
            return [name,len(cipher),core.sha(cipher)]
        head=seal("header.gpg",header,MAX_HEADER+1024*1024)
        rows=[]
        for label,length,digest in index["segments"]:
            data=pin(core.read_regular(args.transport/label,length),digest);core.require(len(data)==length)
            rows.append(seal(label+".gpg",data,MAX_SEALED_SEGMENT))
        final=core.json_bytes({"version":"1.0.0","purpose":"oci-sealed-epoch","recipientKey":args.recipient_key,
             "packageHash":args.package_hash,"transportHash":args.transport_hash,"grantHash":args.grant_hash,
             "revocationHash":args.revocation_hash,"header":head,"segments":rows})
        args.destination.mkdir(mode=0o700)
        for path in output.iterdir():os.link(path,args.destination/path.name)
        core.write_exclusive(args.destination/"index.json",final)
    return core.sha(final)


def check_current_disclosure(args,checkpoint,header,epoch,state,root):
    current=args.current_revocation_hash
    core.require(core.digest(current))
    initial=pin(bounded_b64(header["revocation"],q.MAX_REVOCATION_CHECKPOINT),args.revocation_hash)
    prior=q.parse_revocation_checkpoint(initial,checkpoint,epoch.epoch_final_publication_hash,epoch.epoch_final_policy_hash)
    proof=root/"disclosure-proof";proof.mkdir(mode=0o700)
    core.write_exclusive(proof/"header.json",core.json_bytes(header))
    if current==args.revocation_hash:
        core.require(args.revocation_updates is None)
        return proof
    core.require(args.revocation_updates is not None)
    index_raw=core.read_regular(args.revocation_updates/"index.json",core.MAX_CHECKPOINT)
    index=core.parse_json(index_raw)
    core.require(core.exact(index,"version purpose previousHash checkpoints")
                 and index["version"]=="1.0.0" and index["purpose"]=="oci-epoch-revocation-updates"
                 and index["previousHash"]==args.revocation_hash)
    hashes=index["checkpoints"]
    core.require(type(hashes) is list and 0<len(hashes)<=1000 and all(core.digest(x) for x in hashes)
                 and len(set(hashes))==len(hashes) and hashes[-1]==current)
    core.require_directory(args.revocation_updates,{"index.json",*["%04d"%i for i in range(1,len(hashes)+1)]})
    updates=proof/"updates";updates.mkdir(mode=0o700)
    core.write_exclusive(updates/"index.json",index_raw)
    policy_root=root/"update-policy";policy_root.mkdir(mode=0o700)
    signers,public=current_epoch_policy(epoch,state,checkpoint,policy_root)
    previous_raw=initial;previous_hash=args.revocation_hash
    for i,digest in enumerate(hashes,1):
        source=args.revocation_updates/("%04d"%i);target=updates/("%04d"%i);target.mkdir(mode=0o700)
        required={"checkpoint.json","signature-1.sig","signature-2.sig"}
        names={x.name for x in source.iterdir()};core.require(names in (required,required|{"signature-3.sig"}))
        core.require_directory(source,names)
        raw=pin(core.read_regular(source/"checkpoint.json",q.MAX_REVOCATION_CHECKPOINT),digest)
        record=q.parse_revocation_checkpoint(raw,checkpoint,epoch.epoch_final_publication_hash,epoch.epoch_final_policy_hash)
        core.require(record["previousCheckpointHash"]==previous_hash and record["sequence"]==prior["sequence"]+1
                     and set(prior["grants"]).issubset(record["grants"]) and set(prior["revoked"]).issubset(record["revoked"]))
        core.write_exclusive(target/"checkpoint.json",raw)
        paths=[]
        for name in sorted(names-{"checkpoint.json"}):
            path=target/name;core.write_exclusive(path,core.read_regular(source/name,signatures.MAX_SIGNATURE));paths.append(path)
        signatures.verify_detached(core,public,signers,raw,paths)
        previous_raw=raw;previous_hash=digest;prior=record
    core.require(previous_hash==current and args.grant_hash in prior["grants"] and args.grant_hash not in prior["revoked"])
    return proof


def open_epoch(args,checkpoint):
    raw=pin(core.read_regular(args.sealed/"index.json",MAX_INDEX),args.sealed_hash)
    index=core.parse_json(raw)
    core.require(core.exact(index,"version purpose recipientKey packageHash transportHash grantHash revocationHash header segments")
                 and index["version"]=="1.0.0" and index["purpose"]=="oci-sealed-epoch"
                 and all(index[field]==getattr(args,attr) for field,attr in (("recipientKey","recipient_key"),
                       ("packageHash","package_hash"),("transportHash","transport_hash"),("grantHash","grant_hash"),("revocationHash","revocation_hash"))))
    rows=index["segments"];core.require(type(rows) is list and len(rows)<=MAX_SEGMENTS)
    def check(row,name,limit):
        core.require(type(row) is list and len(row)==3 and row[0]==name
                     and type(row[1]) is int and 0<row[1]<=limit and core.digest(row[2]))
    check(index["header"],"header.gpg",MAX_HEADER+1024*1024)
    for i,row in enumerate(rows):check(row,"segment-%06d.bin.gpg"%i,MAX_SEALED_SEGMENT)
    core.require_directory(args.sealed,{"index.json","header.gpg",*[row[0] for row in rows]})
    with tempfile.TemporaryDirectory(prefix=".oci-epoch-open-",dir=args.destination.parent) as directory:
        root=Path(directory);transport=root/"segments";transport.mkdir(mode=0o700)
        def decrypt(row,limit):
            name,length,digest=row;data=pin(core.read_regular(args.sealed/name,length),digest);core.require(len(data)==length)
            return q.with_cipher(data,args.gpg_home,args.recipient_key,False,limit)
        header=core.parse_json(decrypt(index["header"],MAX_HEADER))
        core.require(type(header) is dict and "index" in header)
        core.write_exclusive(transport/"index.json",pin(bounded_b64(header["index"],MAX_INDEX),args.transport_hash))
        for row in rows:
            core.write_exclusive(transport/row[0][:-4],decrypt(row,CHUNK))
        package=root/"package"
        unpack_segments(SimpleNamespace(transport=transport,transport_hash=args.transport_hash,destination=package),checkpoint)
        epoch,state=verify_epoch_package(package,checkpoint,args.package_hash,root/"verified")
        # Obtain public metadata from the actual recipient keyring for known
        # alias comparison, never export private material.
        result=subprocess.run(["gpg","--no-options","--homedir",str(args.gpg_home),"--batch","--no-tty",
                    "--disable-dirmngr","--export",args.recipient_key],capture_output=True,timeout=30)
        core.require(result.returncode==0 and 0<len(result.stdout)<=signatures.MAX_KEYRING)
        validate_disclosure(args,checkpoint,header,epoch,state,root,result.stdout)
        current_pin=getattr(args,"current_revocation_hash",None)
        if current_pin is not None:
            check_current_disclosure(args,checkpoint,header,epoch,state,root)
        args.destination.mkdir(mode=0o700)
        for name in ("package","verified","disclosure-proof") if current_pin is not None else ("package","verified"):
            target=args.destination/name;target.mkdir(mode=0o700)
            for relative,path in tree_files(root/name):
                dst=target/relative;dst.parent.mkdir(mode=0o700,parents=True,exist_ok=True);os.link(path,dst)
        receipt={"status":"verified_epoch_disclosure_candidate","epochHash":epoch.convergence_hash,
                 "grantHash":args.grant_hash,"revocationHash":args.revocation_hash,"sealedHash":args.sealed_hash,
                 "currentRevocationHash":current_pin,"currentPinnedDispositionVerified":current_pin is not None,
                 "externalFreshnessVerified":False,"authorityActivated":False,"legalAuthorityVerified":False}
        core.write_exclusive(args.destination/"disclosure-receipt.json",core.json_bytes(receipt))
        return receipt


ROLLED_PINS=("previous_package_hash","previous_transport_hash","previous_journal_hash",
             "rollover_hash","epoch_index_hash","epoch_genesis_hash","epoch_final_publication_hash","epoch_final_policy_hash")


def verify_rolled_package(root,checkpoint,package,destination,depth):
    """Reconstruct the parent chain from signed inputs, never from receipts."""
    core.require(core.exact(package,"version purpose checkpoint pins")
                 and package["version"]=="1.0.0" and package["purpose"]=="oci-rolled-epoch-evidence"
                 and package["checkpoint"]==q.checkpoint_pin(checkpoint))
    pins=package["pins"]
    core.require(type(pins) is dict and set(pins)==set(ROLLED_PINS) and all(core.digest(x) for x in pins.values()))
    proof=root/"proofs";required={"rollover.json","rollover-signature-1.sig","rollover-signature-2.sig"}
    core.require(core.stat.S_ISDIR(proof.lstat().st_mode))
    names={path.name for path in proof.iterdir()}
    core.require(names in (required,required|{"rollover-signature-3.sig"}))
    core.require_directory(proof,names)
    core.require_directory(root,{"package.json","prior-transport","prior.sqlite","proofs","epoch"})
    args=SimpleNamespace(**pins,previous_transport=root/"prior-transport",previous_journal=root/"prior.sqlite",
                    rollover=proof/"rollover.json",rollover_signature=[proof/name for name in sorted(names-{"rollover.json"})],
                    epoch_transport=root/"epoch",destination=destination)
    rollover_epoch(args,checkpoint,replay=True,depth=depth)
    state=journal.inspect(core,destination/"epoch.sqlite",args.epoch_final_publication_hash,q.checkpoint_pin(checkpoint),
                          args.epoch_final_policy_hash,q.history_commitment)
    core.require(state.get("epoch")==args.rollover_hash)
    args.convergence_hash=args.rollover_hash
    return args,state


def rollover_epoch(args,checkpoint,replay=False,depth=0):
    """Signed bounded storage-generation rollover of a replayable epoch.

    Full recursive constitutional replay is mandatory; the archived database
    is exact retained evidence, not proof of authority by itself.
    """
    core.require(type(depth) is int and 0<=depth<MAX_ROLLOVER_DEPTH)
    raw=pin(core.read_regular(args.rollover,core.MAX_CHECKPOINT),args.rollover_hash)
    event=core.parse_json(raw)
    core.require(core.exact(event,"version purpose checkpoint previousEpochHash previousPublicationHash previousGenesisHash previousPackageHash previousTransportHash previousJournalHash newSigningPolicyHash custodyHead historyHash resolutionHash retiredSigningKeys retiredRecoveryKeys keyIdentities mandatesDisposition releaseDisposition exerciseDisposition authorityRef")
                 and event["version"]=="2.0.0" and event["purpose"]=="oci-storage-generation-rollover"
                 and event["checkpoint"]==q.checkpoint_pin(checkpoint)
                 and event["previousPackageHash"]==args.previous_package_hash
                 and event["previousTransportHash"]==args.previous_transport_hash
                 and event["previousJournalHash"]==args.previous_journal_hash
                 and event["mandatesDisposition"]==event["releaseDisposition"]==event["exerciseDisposition"]=="invalidate-all-prior"
                 and core.ref(event["authorityRef"]))
    core.require(type(args.rollover_signature) is list and 2<=len(args.rollover_signature)<=3)
    # Quiescent trusted source. Never use a live WAL or hot rollback journal
    # as a complete snapshot. Preserve source bytes, including side registers.
    for suffix in ("-wal","-shm","-journal"):
        core.require(not Path(str(args.previous_journal)+suffix).exists())
    source=pin(core.read_regular(args.previous_journal,journal.MAX_DB),args.previous_journal_hash)
    with tempfile.TemporaryDirectory(prefix=".oci-rollover-",dir=args.destination.parent) as directory:
        root=Path(directory);package=root/"prior-package";archive=root/"prior.sqlite"
        core.write_exclusive(archive,source)
        unpack_segments(SimpleNamespace(transport=args.previous_transport,transport_hash=args.previous_transport_hash,
                                       destination=package),checkpoint)
        previous,state=verify_epoch_package(package,checkpoint,args.previous_package_hash,root/"prior-verified",depth=depth+1)
        core.require(event["previousEpochHash"]==previous.convergence_hash
                     and event["previousPublicationHash"]==previous.epoch_final_publication_hash
                     and event["previousGenesisHash"]==previous.epoch_genesis_hash
                     and event["newSigningPolicyHash"]==previous.epoch_final_policy_hash
                     and all(event[field]==state["record"][field] for field in ("custodyHead","historyHash","resolutionHash")))
        archived=journal.evidence_snapshot(core,archive,previous.epoch_final_publication_hash,q.checkpoint_pin(checkpoint),
                   previous.epoch_final_policy_hash,q.history_commitment,
                   epoch_pins=(previous.convergence_hash,previous.epoch_genesis_hash))
        verified=journal.evidence_snapshot(core,previous.destination/"epoch.sqlite",previous.epoch_final_publication_hash,
                   q.checkpoint_pin(checkpoint),previous.epoch_final_policy_hash,q.history_commitment,
                   epoch_pins=(previous.convergence_hash,previous.epoch_genesis_hash))
        core.require(len(archived)==len(verified)
                     and all(a[:2]==b[:2] and core.parse_json(a[2])==core.parse_json(b[2]) for a,b in zip(archived,verified)))
        # Seed the next epoch from the independently replayed retirement
        # accumulator, not from a claimed state or SQLite receipt.
        keys=state["epochKeys"];retired=set(keys["retired"])
        for reserved in keys["reserved"].values():retired.update(reserved)
        old=core.parse_json(core.read_regular(previous.destination/"convergence.json",core.MAX_CHECKPOINT))
        recovery_retired=set(old["retiredRecoveryKeys"])
        recovery_all=set()
        for _,_,evidence in verified:
            for name,encoded in core.parse_json(evidence).items():
                if name.startswith("history/"):
                    record=q.inspect_record(core.parse_json(bounded_b64(encoded,q.MAX_RECORD)),checkpoint)
                    recovery_retired.update(record["retiredKeys"])
                    recovery_all.update(record["keys"]+record["retiredKeys"])
        recovery_retired.update(set(old["retiredRecoveryKeys"]))
        retired.update(recovery_retired)
        identities=keys["identities"]
        core.require(recovery_all.issubset({finger for _,finger,_ in identities})
                     and event["retiredRecoveryKeys"]==sorted(recovery_retired)
                     and event["retiredSigningKeys"]==sorted(retired-recovery_retired)
                     and event["keyIdentities"]==[list(row) for row in identities])
        signers,public=current_epoch_policy(previous,state,checkpoint,root)
        core.require(set(signers)==keys["active"] and not set(signers).intersection(retired))
        sigpaths=[]
        for i,path in enumerate(args.rollover_signature,1):
            target=root/("rollover-signature-%d.sig"%i)
            core.write_exclusive(target,core.read_regular(path,signatures.MAX_SIGNATURE));sigpaths.append(target)
        signatures.verify_detached(core,public,signers,raw,sigpaths)
        core.write_exclusive(root/"convergence.json",raw)
        genesis_args=SimpleNamespace(convergence_hash=args.rollover_hash,new_policy_hash=event["newSigningPolicyHash"],
                     epoch_genesis_hash=args.epoch_genesis_hash,epoch_genesis=getattr(args,"epoch_genesis",None))
        if replay:
            genesis_args=SimpleNamespace(**{**vars(genesis_args),"epoch_transport":args.epoch_transport,
                    "epoch_index_hash":args.epoch_index_hash,"epoch_final_publication_hash":args.epoch_final_publication_hash,
                    "epoch_final_policy_hash":args.epoch_final_policy_hash,"epoch_local_store":None,
                    "epoch_local_publication_hash":None,"epoch_local_policy_hash":None})
            result=q.replay_epoch_candidate(genesis_args,checkpoint,root)
        else:
            result=q.build_epoch_candidate(genesis_args,checkpoint,root)
        # The preserved original package and exact journal remain separate
        # historical evidence. The new journal inherits no auxiliary state.
        # Preserve all required inputs for independent subsequent replay.
        core.require(core.sha(core.read_regular(archive,journal.MAX_DB))==args.previous_journal_hash)
        args.destination.mkdir(mode=0o700)
        for name in ("prior-package","prior-verified"):
            target=args.destination/name;target.mkdir(mode=0o700)
            for relative,path in tree_files(root/name):
                dst=target/relative;dst.parent.mkdir(mode=0o700,parents=True,exist_ok=True);os.link(path,dst)
        for name in ("prior.sqlite","epoch.sqlite","convergence.json","terminal-policy.json","terminal-public.gpg",
                     *[path.name for path in sigpaths]):
            os.link(root/name,args.destination/name)
        receipt={"status":"storage_generation_rollover_candidate","previousEpochHash":previous.convergence_hash,
                 "previousJournalHash":args.previous_journal_hash,"previousPublicationHash":previous.epoch_final_publication_hash,
                 "epochHash":args.rollover_hash,"genesisHash":args.epoch_genesis_hash,
                 "newJournalHash":result["journalHash"],"newPublicationHash":result.get("finalPublicationHash",args.epoch_genesis_hash),
                 "priorPublicationCount":state["sequence"],"retirementCarriedForward":True,
                 "priorGrantsImported":False,"priorMandatesImported":False,"priorExercisesImported":False,
                 "priorAuxiliaryRegistersArchivedNotIndependentlyReverified":True,
                 "sourceReplaced":False,"authorityActivated":False,
                 "boundedRepeatRolloverSupported":True,"externalGenerationAdoptionVerified":False}
        core.write_exclusive(args.destination/"receipt.json",core.json_bytes(receipt))
    return receipt


def switch_fields(raw,checkpoint):
    event=core.parse_json(raw)
    core.require(core.exact(event,"version purpose checkpoint previousEpochHash previousGenesisHash previousPublicationHash previousPolicyHash previousJournalHash successorEpochHash successorGenesisHash successorPublicationHash successorPolicyHash successorJournalHash successorPackageHash successorFile authorityRef")
                 and event["version"]=="1.0.0" and event["purpose"]=="oci-local-generation-switch"
                 and event["checkpoint"]==q.checkpoint_pin(checkpoint)
                 and all(core.digest(value) for key,value in event.items() if key.endswith("Hash"))
                 and event["previousEpochHash"]!=event["successorEpochHash"]
                 and event["successorPublicationHash"]==event["successorGenesisHash"]
                 and type(event["successorFile"]) is str and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.sqlite",event["successorFile"]) is not None
                 and core.ref(event["authorityRef"]))
    return event


def generation_proof(core,raw,checkpoint,policy,public,sigs,root):
    event=switch_fields(raw,checkpoint)
    core.require(type(sigs) is list and 2<=len(sigs)<=3)
    core.write_exclusive(root/"policy",policy);core.write_exclusive(root/"public",public)
    signers,keys=signatures.load_policy(core,q.fingerprint,q.checkpoint_pin,
        SimpleNamespace(signing_policy=root/"policy",signing_policy_hash=event["previousPolicyHash"],
                        signing_public_keys=root/"public"),checkpoint,[])
    paths=[]
    for i,sig in enumerate(sigs):
        path=root/("signature-%d.sig"%i);core.write_exclusive(path,sig);paths.append(path)
    signatures.verify_detached(core,keys,signers,raw,paths)
    return core.json_bytes([base64.b64encode(data).decode("ascii") for data in [policy,public,*sigs]])


def switch_generation(args,checkpoint):
    raw=pin(core.read_regular(args.switch,core.MAX_CHECKPOINT),args.switch_hash)
    event=switch_fields(raw,checkpoint)
    old=args.previous_journal;new=args.successor_journal
    core.require(old.resolve().parent==new.resolve().parent and old.resolve()!=new.resolve()
                 and new.name==event["successorFile"] and event["successorPackageHash"]==args.package_hash)
    core.require(type(args.switch_signature) is list and 2<=len(args.switch_signature)<=3)
    for path in (old,new):
        core.require(core.stat.S_ISREG(path.lstat().st_mode))
        for suffix in ("-wal","-shm","-journal"):core.require(not Path(str(path)+suffix).exists())
    pin(core.read_regular(old,journal.MAX_DB),event["previousJournalHash"])
    pin(core.read_regular(new,journal.MAX_DB),event["successorJournalHash"])
    # Full independent package replay proves that the successor is exactly
    # the signed storage rollover from this predecessor, not a competing fork.
    with tempfile.TemporaryDirectory(prefix=".oci-generation-switch-",dir=old.parent) as directory:
        root=Path(directory)
        successor,state=verify_epoch_package(args.package,checkpoint,args.package_hash,root/"verified")
        charter=core.parse_json(core.read_regular(successor.destination/"convergence.json",core.MAX_CHECKPOINT))
        core.require(charter["purpose"]=="oci-storage-generation-rollover"
                     and charter["previousEpochHash"]==event["previousEpochHash"]
                     and charter["previousGenesisHash"]==event["previousGenesisHash"]
                     and charter["previousPublicationHash"]==event["previousPublicationHash"]
                     and charter["previousJournalHash"]==event["previousJournalHash"]
                     and successor.convergence_hash==event["successorEpochHash"]
                     and successor.epoch_genesis_hash==event["successorGenesisHash"]
                     and successor.epoch_final_publication_hash==event["successorPublicationHash"]
                     and successor.epoch_final_policy_hash==event["successorPolicyHash"]==event["previousPolicyHash"]
                     and state["sequence"]==1)
        def entries(path,side):
            return journal.evidence_snapshot(core,path,event[side+"PublicationHash"],q.checkpoint_pin(checkpoint),
                         event[side+"PolicyHash"],q.history_commitment,
                         epoch_pins=(event[side+"EpochHash"],event[side+"GenesisHash"]))
        expected=entries(successor.destination/"epoch.sqlite","successor")
        actual=entries(new,"successor")
        core.require(len(actual)==len(expected)==1
                     and actual[0][:2]==expected[0][:2] and core.parse_json(actual[0][2])==core.parse_json(expected[0][2]))
        old_entries=entries(old,"previous")
        retained=core.parse_json(old_entries[-1][2])
        policy=bounded_b64(retained["current/policy.json"],core.MAX_CHECKPOINT)
        public=bounded_b64(retained["current/public.gpg"],signatures.MAX_KEYRING)
        sigs=[core.read_regular(path,signatures.MAX_SIGNATURE) for path in args.switch_signature]
        proof=generation_proof(core,raw,checkpoint,policy,public,sigs,root)
        # Serialize against ordinary journal writers. The old hash must still
        # match the archived rollover snapshot after acquiring both locks.
        # The sole durable routing mutation is in the old journal itself.
        old_conn=journal.connect(core,old);new_conn=journal.connect(core,new)
        try:
            core.require(old_conn.execute("PRAGMA journal_mode").fetchone()[0]=="delete"
                         and new_conn.execute("PRAGMA journal_mode").fetchone()[0]=="delete")
            old_conn.execute("BEGIN IMMEDIATE");new_conn.execute("BEGIN IMMEDIATE")
            journal.require_operational(core,old_conn);journal.require_operational(core,new_conn)
            pin(core.read_regular(old,journal.MAX_DB),event["previousJournalHash"])
            pin(core.read_regular(new,journal.MAX_DB),event["successorJournalHash"])
            old_state=journal.read_current(core,old_conn,event["previousPublicationHash"],q.checkpoint_pin(checkpoint),
                            event["previousPolicyHash"],q.history_commitment)
            new_state=journal.read_current(core,new_conn,event["successorPublicationHash"],q.checkpoint_pin(checkpoint),
                            event["successorPolicyHash"],q.history_commitment)
            core.require(old_state.get("epoch")==event["previousEpochHash"] and new_state.get("epoch")==event["successorEpochHash"]
                         and new_state["sequence"]==1)
            tables={row[0] for row in new_conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            core.require(tables=={"publications","publication_evidence","authority_epoch"})
            for statement in journal.GENERATION_DDL:old_conn.execute(statement)
            old_conn.execute("INSERT INTO generation_successor VALUES(1,?,?,?,?)",
                             (args.switch_hash,raw,proof,core.sha(proof)))
            # Defense in depth against old direct SQL inserts into existing
            # operational tables. Supported APIs also check the fence even
            # when an auxiliary table was absent at the time of retirement.
            old_tables={row[0] for row in old_conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            for name in sorted(old_tables.intersection({"publications","publication_evidence","release_decisions","recovery_exercises","exercise_adoptions"})):
                old_conn.execute("CREATE TRIGGER generation_fence_"+name+" BEFORE INSERT ON "+name+
                                 " BEGIN SELECT RAISE(ABORT,'retired generation'); END")
            core.require(old_conn.execute("PRAGMA page_count").fetchone()[0]*old_conn.execute("PRAGMA page_size").fetchone()[0]<=journal.MAX_DB)
            old_conn.commit();new_conn.rollback()
        finally:
            new_conn.close();old_conn.close()
    return {"switchHash":args.switch_hash,"activeEpochHash":event["successorEpochHash"],
            "activeJournal":new.name,"previousGenerationFenced":True,"localSwitchRecorded":True,
            "externalAuthorityActivated":False,"distributedExclusivityVerified":False}


def resolve_generation(args,checkpoint,route_rows=None):
    # The independently retained root and terminal pins are required.
    # Every traversed switch is authenticated by its predecessor policy.
    path=args.root_journal;epoch=args.root_epoch_hash;genesis=args.root_genesis_hash
    seen=set();switches=[]
    for _ in range(MAX_ROLLOVER_DEPTH+1):
        core.require(path.name not in seen);seen.add(path.name)
        conn=journal.connect(core,path)
        try:
            conn.execute("PRAGMA query_only=ON");conn.execute("BEGIN")
            boundary=journal.epoch_boundary(core,conn,q.checkpoint_pin(checkpoint))
            core.require(boundary is not None and boundary["hash"]==epoch and boundary["genesis"]==genesis)
            item=journal.generation_successor(core,conn)
            if item is None:
                state=journal.read_current(core,conn,args.publication_hash,q.checkpoint_pin(checkpoint),args.signing_policy_hash,q.history_commitment)
                core.require(epoch==args.epoch_hash and genesis==args.epoch_genesis_hash
                             and state.get("epoch")==epoch and state["sequence"]>0
                             and (switches[-1] if switches else journal.ZERO)==args.switch_hash)
                return {"activeJournal":path.name,"epochHash":epoch,"publicationHash":args.publication_hash,
                        "switches":switches,"distributedExclusivityVerified":False}
            digest,raw,proof=item;event=switch_fields(raw,checkpoint)
            core.require(event["previousEpochHash"]==epoch and event["previousGenesisHash"]==genesis)
            state=journal.read_current(core,conn,event["previousPublicationHash"],q.checkpoint_pin(checkpoint),
                                      event["previousPolicyHash"],q.history_commitment)
            row=conn.execute("SELECT evidence,evidence_hash FROM publication_evidence WHERE digest=?",
                             (event["previousPublicationHash"],)).fetchone()
            core.require(row is not None and core.sha(row[0])==row[1])
            files=core.parse_json(row[0]);encoded=core.parse_json(proof)
            core.require(type(encoded) is list and len(encoded) in (4,5))
            policy=bounded_b64(encoded[0],core.MAX_CHECKPOINT);public=bounded_b64(encoded[1],signatures.MAX_KEYRING)
            core.require(policy==bounded_b64(files["current/policy.json"],core.MAX_CHECKPOINT)
                         and public==bounded_b64(files["current/public.gpg"],signatures.MAX_KEYRING))
            with tempfile.TemporaryDirectory(prefix="oci-generation-proof-") as directory:
                generation_proof(core,raw,checkpoint,policy,public,[bounded_b64(x,signatures.MAX_SIGNATURE) for x in encoded[2:]],Path(directory))
            next_path=path.parent/event["successorFile"]
            next_epoch=event["successorEpochHash"];next_genesis=event["successorGenesisHash"]
            # Verify the successor's boundary explicitly binds this old
            # generation; subsequent journal growth is allowed.
            next_conn=journal.connect(core,next_path)
            try:
                next_conn.execute("PRAGMA query_only=ON");next_conn.execute("BEGIN")
                next_boundary=journal.epoch_boundary(core,next_conn,q.checkpoint_pin(checkpoint))
                core.require(next_boundary is not None and next_boundary["hash"]==next_epoch and next_boundary["genesis"]==next_genesis)
                charter=next_boundary["charter"]
                core.require(charter["purpose"]=="oci-storage-generation-rollover"
                             and charter["previousEpochHash"]==epoch and charter["previousGenesisHash"]==genesis
                             and charter["previousPublicationHash"]==event["previousPublicationHash"]
                             and charter["previousJournalHash"]==event["previousJournalHash"])
            finally:next_conn.close()
            if route_rows is not None:
                route_rows.append([digest,base64.b64encode(raw).decode("ascii"),base64.b64encode(proof).decode("ascii")])
            switches.append(digest);path=next_path;epoch=next_epoch;genesis=next_genesis
        finally:conn.close()
    raise ValueError("generation traversal limit")


def audit_historical_exercises(args,checkpoint):
    # Historical reads are permitted after retirement. Revalidate each
    # accepted exercise against the exact publication at its recorded event.
    entries,rows=exercise_snapshot(args,checkpoint)
    events={digest:(raw,evidence) for digest,raw,evidence in entries}
    for digest,raw,evidence,evidence_hash in rows:
        core.require(core.sha(raw)==digest and core.sha(evidence)==evidence_hash)
        verify_exercise_entry(checkpoint,raw,evidence,events)
    return {"exerciseHash":args.exercise_hash,"verifiedHistoricalExerciseCount":len(rows),
            "historicalSignatureVerificationUsesCurrentKeyMetadata":True,
            "currentQualificationAsserted":False,"releaseRegistryRequalified":False,"adoptionProofsRequalified":False}


def route_descriptor(args,checkpoint,rows):
    core.require(core.digest(args.package_hash))
    return {"version":"1.0.0","purpose":"oci-portable-generation-route",
            "checkpoint":q.checkpoint_pin(checkpoint),"packageHash":args.package_hash,
            "rootEpochHash":args.root_epoch_hash,"rootGenesisHash":args.root_genesis_hash,
            "terminalEpochHash":args.epoch_hash,"terminalGenesisHash":args.epoch_genesis_hash,
            "terminalPublicationHash":args.publication_hash,"terminalPolicyHash":args.signing_policy_hash,
            "terminalSwitchHash":args.switch_hash,"switches":rows}


def retained_event(store,publication):
    conn=journal.connect(core,store)
    try:
        conn.execute("PRAGMA query_only=ON");conn.execute("BEGIN")
        row=conn.execute("SELECT p.raw,e.evidence,e.evidence_hash FROM publications p JOIN publication_evidence e ON p.digest=e.digest WHERE p.digest=?",
                         (publication,)).fetchone()
        core.require(row is not None and core.sha(row[0])==publication and core.sha(row[1])==row[2])
        conn.commit()
        return row[:2]
    finally:conn.close()


def verify_event_proof(raw,proof,checkpoint,publication,evidence,policy_hash):
    """Recheck signatures against the exact historical publication policy."""
    event=core.parse_json(publication);files=core.parse_json(evidence)
    core.require(event["signingPolicyHash"]==policy_hash)
    encoded=core.parse_json(proof)
    core.require(type(encoded) is list and len(encoded) in (4,5))
    policy=bounded_b64(encoded[0],core.MAX_CHECKPOINT);public=bounded_b64(encoded[1],signatures.MAX_KEYRING)
    core.require(policy==bounded_b64(files["current/policy.json"],core.MAX_CHECKPOINT)
                 and public==bounded_b64(files["current/public.gpg"],signatures.MAX_KEYRING))
    recovery=set();identities=signatures.public_identities(core,public)
    for name,value in files.items():
        if name.startswith("history/"):
            record=q.inspect_record(core.parse_json(bounded_b64(value,q.MAX_RECORD)),checkpoint)
            recovery.update(record["keys"]+record["retiredKeys"])
            identities=signatures.merge_identities(core,identities,signatures.recovery_identities(core,record))
    with tempfile.TemporaryDirectory(prefix="oci-historical-proof-") as directory:
        root=Path(directory);core.write_exclusive(root/"policy",policy);core.write_exclusive(root/"public",public)
        signers,keys=signatures.load_policy(core,q.fingerprint,q.checkpoint_pin,
            SimpleNamespace(signing_policy=root/"policy",signing_policy_hash=policy_hash,signing_public_keys=root/"public"),
            checkpoint,sorted(recovery))
        signatures.require_separate_identities(core,identities,signers,recovery)
        paths=[]
        for i,value in enumerate(encoded[2:]):
            path=root/("signature-%d.sig"%i);core.write_exclusive(path,bounded_b64(value,signatures.MAX_SIGNATURE));paths.append(path)
        signatures.verify_detached(core,keys,signers,raw,paths)
    return set(signers),recovery,identities


def verify_route_bytes(args,checkpoint,raw,history_out=None):
    core.require(len(raw)<=MAX_INDEX)
    index=core.parse_json(raw)
    core.require(type(index) is dict and index==route_descriptor(args,checkpoint,index.get("switches")))
    rows=index["switches"]
    core.require(type(rows) is list and len(rows)<=MAX_ROLLOVER_DEPTH)
    core.require(all(core.digest(value) for key,value in index.items() if key.endswith("Hash")))
    with tempfile.TemporaryDirectory(prefix=".oci-route-replay-",dir=args.destination.parent) as directory:
        root=Path(directory)
        terminal,state=verify_epoch_package(args.package,checkpoint,args.package_hash,root/"verified")
        core.require(terminal.convergence_hash==args.epoch_hash and terminal.epoch_genesis_hash==args.epoch_genesis_hash
                     and terminal.epoch_final_publication_hash==args.publication_hash
                     and terminal.epoch_final_policy_hash==args.signing_policy_hash and state["sequence"]>0)
        chain=[];folder=terminal.destination
        while True:
            charter_raw=core.read_regular(folder/"convergence.json",core.MAX_CHECKPOINT)
            charter=core.parse_json(charter_raw);epoch=core.sha(charter_raw)
            conn=journal.connect(core,folder/"epoch.sqlite")
            try:
                conn.execute("PRAGMA query_only=ON");conn.execute("BEGIN")
                boundary=journal.epoch_boundary(core,conn,q.checkpoint_pin(checkpoint))
                core.require(boundary is not None and boundary["hash"]==epoch)
                genesis=boundary["genesis"]
            finally:conn.close()
            if charter["purpose"]=="oci-post-fork-convergence":
                core.require(epoch==args.root_epoch_hash and genesis==args.root_genesis_hash)
                break
            core.require(charter["purpose"]=="oci-storage-generation-rollover" and len(chain)<MAX_ROLLOVER_DEPTH)
            chain.append((folder,charter,epoch,genesis))
            folder=folder/"prior-verified"
        chain.reverse()
        core.require(len(chain)==len(rows))
        digests=[];names=set();history=[]
        def add_history(folder,epoch,anchor,policy):
            snapshot=journal.checkpoint_history(core,folder/"epoch.sqlite",anchor,q.checkpoint_pin(checkpoint),
                                               policy,q.history_commitment)
            core.require(snapshot["hashes"])
            history.append(["epoch",epoch])
            history.extend(["publication",digest] for digest in snapshot["hashes"])
        for row,(child,charter,epoch,genesis) in zip(rows,chain):
            core.require(type(row) is list and len(row)==3 and core.digest(row[0]))
            digest,event_raw,proof=row[0],bounded_b64(row[1],core.MAX_CHECKPOINT),bounded_b64(row[2],1024*1024)
            pin(event_raw,digest);event=switch_fields(event_raw,checkpoint)
            core.require(event["previousEpochHash"]==charter["previousEpochHash"]
                         and event["previousGenesisHash"]==charter["previousGenesisHash"]
                         and event["previousPublicationHash"]==charter["previousPublicationHash"]
                         and event["previousJournalHash"]==charter["previousJournalHash"]
                         and event["successorEpochHash"]==epoch and event["successorGenesisHash"]==genesis
                         and event["successorPolicyHash"]==event["previousPolicyHash"]==charter["newSigningPolicyHash"]
                         and event["successorFile"] not in names)
            names.add(event["successorFile"])
            pin(core.read_regular(child/"prior.sqlite",journal.MAX_DB),event["previousJournalHash"])
            publication,evidence=retained_event(child/"prior-verified"/"epoch.sqlite",event["previousPublicationHash"])
            verify_event_proof(event_raw,proof,checkpoint,publication,evidence,event["previousPolicyHash"])
            # The successor genesis has been cryptographically replayed.
            # The exact historical successor SQLite bytes and original
            # switch-time package may differ from the current package.
            if history_out is not None:
                add_history(child/"prior-verified",event["previousEpochHash"],event["previousPublicationHash"],event["previousPolicyHash"])
                history.append(["switch",digest])
            digests.append(digest)
        core.require((digests[-1] if digests else journal.ZERO)==args.switch_hash and len(set(digests))==len(digests))
        if history_out is not None:
            add_history(terminal.destination,args.epoch_hash,args.publication_hash,args.signing_policy_hash)
            publication,evidence=retained_event(terminal.destination/"epoch.sqlite",args.publication_hash)
            history_out.update(history=history,publication=publication,evidence=evidence,
                               epochKeys=state["epochKeys"])
    return {"routeHash":core.sha(raw),"rootEpochHash":args.root_epoch_hash,"terminalEpochHash":args.epoch_hash,
            "terminalPublicationHash":args.publication_hash,"verifiedSwitchCount":len(rows),
            "predecessorArchiveHashesVerified":True,"successorConstitutionalReplayVerified":True,
            "historicalSuccessorDatabaseBytesVerified":False,"originalSwitchTimePackageBytesVerified":False,
            "localRoutingActivated":False,"distributedExclusivityVerified":False}


def export_generation_route(args,checkpoint):
    rows=[]
    resolve_generation(args,checkpoint,route_rows=rows)
    raw=core.json_bytes(route_descriptor(args,checkpoint,rows))
    result=verify_route_bytes(args,checkpoint,raw)
    core.write_exclusive(args.destination,raw)
    return result


def verify_generation_route(args,checkpoint):
    raw=pin(core.read_regular(args.route,MAX_INDEX),args.route_hash)
    result=verify_route_bytes(args,checkpoint,raw)
    core.write_exclusive(args.destination,core.json_bytes(result))
    return result


def historical_release_commitment(entries,checkpoint,anchor):
    hashes=[];manifest=[]
    for i,(digest,raw,evidence) in enumerate(entries,1):
        hashes.append(digest)
        files=core.parse_json(evidence)
        core.require(bounded_b64(files["publication.json"],core.MAX_CHECKPOINT)==raw)
        for name,encoded in files.items():
            data=bounded_b64(encoded,q.evidence_paths(name))
            manifest.append(["%04d/"%i+name,len(data),core.sha(data)])
        if digest==anchor:break
    core.require(hashes and hashes[-1]==anchor)
    index=core.json_bytes({"version":"1.0.0","purpose":"oci-publication-transport",
                      "checkpoint":q.checkpoint_pin(checkpoint),"publications":hashes})
    manifest.append(["index.json",len(index),core.sha(index)])
    return core.sha(core.json_bytes(["oci-release-transport-v1",sorted(manifest)]))


def auxiliary_snapshot(args,checkpoint):
    entries=publication_entries(args,checkpoint)
    conn=journal.connect(core,args.publication_store)
    try:
        conn.execute("PRAGMA query_only=ON");conn.execute("BEGIN")
        state=journal.read_current(core,conn,args.publication_hash,q.checkpoint_pin(checkpoint),args.signing_policy_hash,q.history_commitment)
        core.require(state.get("epoch")==args.epoch_hash)
        names={row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        releases=conn.execute("SELECT grant_hash,action,decision_hash,raw,proof,proof_hash FROM release_decisions ORDER BY grant_hash,action").fetchall() if "release_decisions" in names else []
        adoptions=conn.execute("SELECT digest,raw,proof,proof_hash FROM exercise_adoptions ORDER BY digest").fetchall() if "exercise_adoptions" in names else []
        exercises=conn.execute("SELECT sequence,decision_hash,challenge_hash,challenge_id,exercise_ref,raw,evidence,evidence_hash FROM recovery_exercises ORDER BY sequence").fetchall() if "recovery_exercises" in names else []
        core.require(len(releases)<=2000 and len(adoptions)<=1000 and len(exercises)<=1000)
        inventory={"version":"1.0.0","purpose":"oci-auxiliary-inventory",
                    "checkpoint":q.checkpoint_pin(checkpoint),"publicationHash":args.publication_hash,
                    "epochHash":args.epoch_hash,"signingPolicyHash":args.signing_policy_hash,
                    "tables":sorted(names.intersection({"release_decisions","exercise_adoptions","recovery_exercises"})),
                    "releases":[[grant,action,digest,proof_hash] for grant,action,digest,_,_,proof_hash in releases],
                    "adoptions":[[digest,proof_hash] for digest,_,_,proof_hash in adoptions],
                    "exercises":[[seq,digest,challenge,challenge_id,ref,evidence_hash] for seq,digest,challenge,challenge_id,ref,_,_,evidence_hash in exercises]}
        conn.commit()
        return entries,releases,adoptions,exercises,inventory
    finally:conn.close()


def prepare_auxiliary_inventory(args,checkpoint):
    *_,inventory=auxiliary_snapshot(args,checkpoint)
    raw=core.json_bytes(inventory);core.require(len(raw)<=MAX_INDEX)
    core.write_exclusive(args.destination,raw)
    return {"inventoryHash":core.sha(raw),"independentInventoryPinRequired":True,"auditPerformed":False}


def audit_auxiliary_registers(args,checkpoint):
    entries,releases,adoptions,exercises,inventory=auxiliary_snapshot(args,checkpoint)
    pin(core.json_bytes(inventory),args.inventory_hash)
    events={digest:(raw,evidence) for digest,raw,evidence in entries}
    order={digest:i for i,(digest,_,_) in enumerate(entries)}
    grants={};revocations={}
    for grant,action,digest,raw,proof,proof_hash in releases:
        pin(raw,digest);pin(proof,proof_hash);core.require(core.digest(grant))
        decision=core.parse_json(raw);revoking=action=="revoke"
        fields="version purpose checkpoint signingPolicyHash publicationHash authorityRef"
        fields+=" grantHash revocationEvidenceRef" if revoking else " transportHash recipientRef recipientKey purposeRef scope releaseId"
        core.require(action in ("grant","revoke") and core.exact(decision,fields) and decision["version"]=="1.0.0"
                     and decision["checkpoint"]==q.checkpoint_pin(checkpoint)
                     and decision["purpose"]==("oci-release-revocation" if revoking else "oci-release-authorization")
                     and core.ref(decision["authorityRef"]) and decision["publicationHash"] in events)
        publication,evidence=events[decision["publicationHash"]]
        signers,recovery,identities=verify_event_proof(raw,proof,checkpoint,publication,evidence,decision["signingPolicyHash"])
        if revoking:
            core.require(decision["grantHash"]==grant and grant not in revocations and core.ref(decision["revocationEvidenceRef"]))
            revocations[grant]=decision
        else:
            core.require(args.epoch_hash is None and digest==grant and grant not in grants
                         and decision["scope"]=="complete-publication-history"
                         and all(core.ref(decision[name]) for name in ("recipientRef","purposeRef","releaseId"))
                         and q.fingerprint(decision["recipientKey"])
                         and decision["transportHash"]==historical_release_commitment(entries,checkpoint,decision["publicationHash"]))
            signatures.require_separate_identities(core,identities,[decision["recipientKey"]],signers|recovery)
            grants[grant]=decision
    for grant,revocation in revocations.items():
        core.require(grant in grants and all(revocation[field]==grants[grant][field] for field in ("publicationHash","signingPolicyHash")))
    previous=journal.ZERO;positions={previous:0};exercise_rows=[];seen=set();last_pub=-1
    for i,row in enumerate(exercises,1):
        seq,digest,challenge,challenge_id,ref,raw,evidence,evidence_hash=row
        pin(raw,digest);pin(evidence,evidence_hash)
        decision=verify_exercise_entry(checkpoint,raw,evidence,events)
        core.require(seq==i==decision["sequence"] and decision["previousDecisionHash"]==previous
                     and (challenge,challenge_id,ref)==(decision["challengeHash"],decision["challengeId"],decision["exerciseRef"])
                     and order[decision["publicationHash"]]>=last_pub)
        for kind,value in (("challenge",challenge),("session",challenge_id),("ref",ref)):
            core.require((kind,value) not in seen);seen.add((kind,value))
        last_pub=order[decision["publicationHash"]]
        previous=digest;positions[digest]=i;exercise_rows.append([digest,evidence_hash])
    intervals=[]
    for digest,raw,proof,proof_hash in adoptions:
        pin(raw,digest);pin(proof,proof_hash)
        event=core.parse_json(raw)
        core.require(core.exact(event,"version purpose checkpoint publicationHash signingPolicyHash epochHash previousExerciseHash exerciseHash transportHash authorityRef scope")
                     and event["version"]=="1.0.0" and event["purpose"]=="oci-exercise-register-adoption"
                     and event["checkpoint"]==q.checkpoint_pin(checkpoint) and event["epochHash"]==args.epoch_hash
                     and event["scope"]=="verified-exercise-register-only" and core.ref(event["authorityRef"])
                     and event["publicationHash"] in events and event["previousExerciseHash"] in positions
                     and event["exerciseHash"] in positions)
        start=positions[event["previousExerciseHash"]];end=positions[event["exerciseHash"]]
        core.require(0<=start<end<=len(exercises))
        terminal=q.exercise_decision_fields(exercises[end-1][5],checkpoint)
        core.require(terminal["publicationHash"]==event["publicationHash"] and terminal["signingPolicyHash"]==event["signingPolicyHash"])
        index=core.json_bytes({"version":"1.0.0","purpose":"oci-exercise-transport",
                   "checkpoint":q.checkpoint_pin(checkpoint),"publicationHash":event["publicationHash"],
                   "exerciseHash":event["exerciseHash"],"entries":exercise_rows[:end]})
        core.require(core.sha(index)==event["transportHash"])
        verify_event_proof(raw,proof,checkpoint,*events[event["publicationHash"]],event["signingPolicyHash"])
        intervals.append((start,end))
    intervals.sort()
    core.require(all(left[1]<=right[0] for left,right in zip(intervals,intervals[1:])))
    result={"inventoryHash":args.inventory_hash,"verifiedReleaseGrantCount":len(grants),
            "verifiedReleaseRevocationCount":len(revocations),"verifiedExerciseCount":len(exercises),
            "verifiedAdoptionCount":len(adoptions),"retainedExerciseHead":previous,
            "retainedRegistryEvidenceVerified":True,"currentQualificationAsserted":False,
            "globalRegistryCompletenessVerified":False,"historicalCompromiseStatusProven":False,
            "authorityActivated":False}
    core.write_exclusive(args.destination,core.json_bytes(result))
    return result


WITNESS_DDL=(
    "CREATE TABLE observations (sequence INTEGER PRIMARY KEY CHECK(sequence BETWEEN 1 AND 1000), digest TEXT NOT NULL UNIQUE, raw BLOB NOT NULL, history BLOB NOT NULL, proof BLOB NOT NULL, proof_hash TEXT NOT NULL)",
    "CREATE TRIGGER observations_no_update BEFORE UPDATE ON observations BEGIN SELECT RAISE(ABORT,'immutable observation'); END",
    "CREATE TRIGGER observations_no_delete BEFORE DELETE ON observations BEGIN SELECT RAISE(ABORT,'immutable observation'); END",
)
CONFLICT_DDL=(
    "CREATE TABLE witness_conflict (singleton INTEGER PRIMARY KEY CHECK(singleton=1), digest TEXT NOT NULL UNIQUE, raw BLOB NOT NULL, history BLOB NOT NULL, proof BLOB NOT NULL, proof_hash TEXT NOT NULL)",
    "CREATE TRIGGER conflict_no_update BEFORE UPDATE ON witness_conflict BEGIN SELECT RAISE(ABORT,'immutable conflict'); END",
    "CREATE TRIGGER conflict_no_delete BEFORE DELETE ON witness_conflict BEGIN SELECT RAISE(ABORT,'immutable conflict'); END",
)
SUCCESSION_DDL=(
    "CREATE TABLE witness_succession (singleton INTEGER PRIMARY KEY CHECK(singleton=1), digest TEXT NOT NULL, raw BLOB NOT NULL, proof BLOB NOT NULL, proof_hash TEXT NOT NULL)",
    "CREATE TRIGGER succession_no_update BEFORE UPDATE ON witness_succession BEGIN SELECT RAISE(ABORT,'immutable succession'); END",
    "CREATE TRIGGER succession_no_delete BEFORE DELETE ON witness_succession BEGIN SELECT RAISE(ABORT,'immutable succession'); END",
)
MAX_WITNESS_HISTORY=2*1024*1024


def init_replica_witness(args,checkpoint):
    fd=os.open(args.witness,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600);os.close(fd)
    conn=sqlite3.connect(args.witness)
    try:
        conn.execute("PRAGMA journal_mode=DELETE");conn.execute("PRAGMA synchronous=FULL")
        for statement in (*WITNESS_DDL,*CONFLICT_DDL):conn.execute(statement)
        conn.commit()
    finally:conn.close()
    return {"witnessHead":journal.ZERO,"observationCount":0,"writeAuthorityGranted":False}


def replica_fields(raw,checkpoint):
    event=core.parse_json(raw)
    core.require(core.exact(event,"version purpose checkpoint sequence previousWitnessHash packageHash routeHash rootEpochHash rootGenesisHash epochHash epochGenesisHash publicationHash signingPolicyHash switchHash historyHash replicaRef replicaKey replicaPublicHash scope authorityRef")
                 and event["version"]=="1.0.0" and event["purpose"]=="oci-replica-observation"
                 and event["checkpoint"]==q.checkpoint_pin(checkpoint)
                 and type(event["sequence"]) is int and 1<=event["sequence"]<=1000
                 and all(core.digest(value) for key,value in event.items() if key.endswith("Hash"))
                 and q.fingerprint(event["replicaKey"]) and core.ref(event["replicaRef"]) and core.ref(event["authorityRef"])
                 and event["scope"]=="verified-read-only-replica")
    return event


def validate_witness_history(history,event):
    core.require(type(history) is list and 2<=len(history)<=(MAX_ROLLOVER_DEPTH+1)*(journal.MAX_EVENTS+2)
                 and all(type(row) is list and len(row)==2 and row[0] in ("epoch","publication","switch") and core.digest(row[1]) for row in history))
    core.require(history[0]==["epoch",event["rootEpochHash"]] and history[1]==["publication",event["rootGenesisHash"]]
                 and history[-1]==["publication",event["publicationHash"]])
    epochs=[row[1] for row in history if row[0]=="epoch"];switches=[row[1] for row in history if row[0]=="switch"]
    core.require(epochs[-1]==event["epochHash"] and len(epochs)==len(switches)+1
                 and (switches[-1] if switches else journal.ZERO)==event["switchHash"])
    last_epoch=max(i for i,row in enumerate(history) if row[0]=="epoch")
    core.require(history[last_epoch+1]==["publication",event["epochGenesisHash"]])
    core.require(core.sha(core.json_bytes(history))==event["historyHash"])


def witness_relation(old,new):
    common=0
    for x,y in zip(old,new):
        if x!=y:break
        common+=1
    status=("identical" if common==len(old)==len(new) else
            "forward_extension" if common==len(old) else
            "stale_prefix" if common==len(new) else "divergent")
    return {"status":status,"commonEntryCount":common,"retainedSuffixCount":len(old)-common,"candidateSuffixCount":len(new)-common}


def succession_fields(raw,checkpoint):
    event=core.parse_json(raw)
    fields="version purpose checkpoint adjudicationHash predecessorWitnessHash predecessorConflictHash predecessorTransportHash adjudicatorPolicyHash selectedObservationHash selectedHistoryHash selectedRouteHash selectedPackageHash selectedPublicationHash selectedPolicyHash genesisObservationHash retiredReplicaKeys retiredReplicaIdentities authorityRef scope"
    recursive=event.get("version")=="2.0.0"
    if recursive:fields+=" generation predecessorSuccessionHash inheritedExcludedKeys inheritedExcludedIdentities"
    core.require(core.exact(event,fields)
                 and event["version"] in ("1.0.0","2.0.0") and event["purpose"]=="oci-post-adjudication-witness-succession"
                 and event["checkpoint"]==q.checkpoint_pin(checkpoint)
                 and all(core.digest(value) for key,value in event.items() if key.endswith("Hash"))
                 and core.ref(event["authorityRef"]) and event["scope"]=="fresh-read-only-witness")
    keys=event["retiredReplicaKeys"];rows=event["retiredReplicaIdentities"]
    core.require(type(keys) is list and 0<len(keys)<=1000 and all(q.fingerprint(key) for key in keys)
                 and keys==sorted(set(keys)) and type(rows) is list and 0<len(rows)<=12000)
    for row in rows:
        core.require(type(row) is list and len(row)==3 and all(q.fingerprint(value) for value in row))
    identities=signatures.merge_identities(core,rows)
    core.require(rows==[list(row) for row in identities] and {owner for owner,_,_ in identities}==set(keys))
    if recursive:
        inherited=event["inheritedExcludedKeys"];inherited_rows=event["inheritedExcludedIdentities"]
        core.require(type(event["generation"]) is int and 2<=event["generation"]<=MAX_SUCCESSION_DEPTH
                     and event["predecessorSuccessionHash"]!=journal.ZERO
                     and type(inherited) is list and 0<len(inherited)<=8000
                     and all(q.fingerprint(key) for key in inherited) and inherited==sorted(set(inherited))
                     and type(inherited_rows) is list and 0<len(inherited_rows)<=12000)
        for row in inherited_rows:
            core.require(type(row) is list and len(row)==3 and all(q.fingerprint(value) for value in row))
        merged=signatures.merge_identities(core,inherited_rows)
        core.require(inherited_rows==[list(row) for row in merged]
                     and {owner for owner,_,_ in merged}==set(inherited)
                     and not set(keys).intersection(inherited))
        signatures.require_separate_identities(core,signatures.merge_identities(core,identities,merged),keys,inherited)
    return event


def succession_depth(args):
    seen=set();depth=0
    while args is not None:
        core.require(id(args) not in seen and depth<MAX_SUCCESSION_DEPTH)
        seen.add(id(args));depth+=1
        args=getattr(args,"predecessor",None)
    return depth


def witness_succession(conn,checkpoint,expected):
    core.require(core.digest(expected))
    if conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='witness_succession'").fetchone() is None:
        core.require(expected==journal.ZERO)
        return None
    rows=conn.execute("SELECT singleton,digest,raw,proof,proof_hash FROM witness_succession").fetchall()
    core.require(len(rows)==1 and expected!=journal.ZERO)
    singleton,digest,raw,proof,proof_hash=rows[0]
    core.require(singleton==1 and digest==expected and core.sha(raw)==digest
                 and 0<len(raw)<=core.MAX_CHECKPOINT and 0<len(proof)<=1024*1024 and core.sha(proof)==proof_hash)
    boundary=succession_fields(raw,checkpoint)
    # The boundary hash pins the decision, not the mutable stored proof.
    # Re-authenticate the exact policy and detached panel signatures before
    # using the panel's identity family as a persistent exclusion.
    encoded=core.parse_json(proof)
    core.require(type(encoded) is list and 4<=len(encoded)<=5)
    policy=pin(bounded_b64(encoded[0],core.MAX_CHECKPOINT),boundary["adjudicatorPolicyHash"])
    public=bounded_b64(encoded[1],signatures.MAX_KEYRING)
    excluded=sorted(set(boundary["retiredReplicaKeys"])|set(boundary.get("inheritedExcludedKeys",[])))
    with tempfile.TemporaryDirectory(prefix="oci-successor-panel-") as directory:
        root=Path(directory)
        core.write_exclusive(root/"policy.json",policy)
        core.write_exclusive(root/"public.gpg",public)
        signers,keys=signatures.load_policy(core,q.fingerprint,q.checkpoint_pin,
            SimpleNamespace(signing_policy=root/"policy.json",signing_policy_hash=boundary["adjudicatorPolicyHash"],
                            signing_public_keys=root/"public.gpg"),checkpoint,excluded)
        panel_ids=signatures.public_identities(core,keys)
        identities=signatures.merge_identities(core,boundary["retiredReplicaIdentities"],
                                               boundary.get("inheritedExcludedIdentities",[]),panel_ids)
        signatures.require_separate_identities(core,identities,signers,excluded)
        paths=[]
        for i,value in enumerate(encoded[2:]):
            path=root/("signature-%d.sig"%i)
            core.write_exclusive(path,bounded_b64(value,signatures.MAX_SIGNATURE))
            paths.append(path)
        signatures.verify_detached(core,keys,signers,raw,paths)
    return {**boundary,"_panelIdentities":panel_ids,"_panelKeys":sorted(signers)}


def succession_observation(boundary,event,digest,proof,sequence):
    if boundary is None:return
    encoded=core.parse_json(proof)
    core.require(type(encoded) is list and len(encoded)==3)
    public=pin(bounded_b64(encoded[1],signatures.MAX_KEYRING),event["replicaPublicHash"])
    identities=signatures.merge_identities(core,boundary["retiredReplicaIdentities"],boundary["_panelIdentities"],
                                          boundary.get("inheritedExcludedIdentities",[]),signatures.public_identities(core,public))
    blocked=set(boundary["retiredReplicaKeys"])|set(boundary["_panelKeys"])|set(boundary.get("inheritedExcludedKeys",[]))
    blocked.update(owner for owner,_,_ in boundary["_panelIdentities"])
    signatures.require_separate_identities(core,identities,[event["replicaKey"]],blocked)
    if sequence==1:
        core.require(digest==boundary["genesisObservationHash"]
                     and all(event[key]==boundary[field] for key,field in (
                         ("historyHash","selectedHistoryHash"),("routeHash","selectedRouteHash"),
                         ("packageHash","selectedPackageHash"),("publicationHash","selectedPublicationHash"),
                         ("signingPolicyHash","selectedPolicyHash"))))


def read_witness(conn,checkpoint,expected,expected_succession=journal.ZERO):
    core.require(core.digest(expected))
    boundary=witness_succession(conn,checkpoint,expected_succession)
    head=journal.ZERO;sequence=0;history=[];root=None;replicas={};owners={}
    for i,digest,raw,stored,proof,proof_hash in conn.execute("SELECT sequence,digest,raw,history,proof,proof_hash FROM observations ORDER BY sequence"):
        core.require(i==sequence+1 and i<=1000 and core.sha(raw)==digest and core.sha(proof)==proof_hash
                     and 0<len(stored)<=MAX_WITNESS_HISTORY and 0<len(proof)<=2*1024*1024)
        event=replica_fields(raw,checkpoint);candidate=core.parse_json(stored)
        validate_witness_history(candidate,event)
        succession_observation(boundary,event,digest,proof,i)
        pair=(event["rootEpochHash"],event["rootGenesisHash"])
        core.require(event["sequence"]==i and event["previousWitnessHash"]==head
                     and (root is None or root==pair)
                     and witness_relation(history,candidate)["status"] in ("identical","forward_extension"))
        ref,key=event["replicaRef"],event["replicaKey"]
        core.require(replicas.get(ref,key)==key and owners.get(key,ref)==ref)
        replicas[ref]=key;owners[key]=ref
        head=digest;sequence=i;history=candidate;root=pair
    core.require(head==expected)
    return head,sequence,history,root,replicas,owners


def read_witness_conflict(conn,checkpoint,head,sequence,history,root,replicas,owners):
    present=conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='witness_conflict'").fetchone()
    if present is None:return None
    rows=conn.execute("SELECT singleton,digest,raw,history,proof,proof_hash FROM witness_conflict").fetchall()
    core.require(len(rows)<=1)
    if not rows:return None
    singleton,digest,raw,stored,proof,proof_hash=rows[0]
    core.require(singleton==1 and core.sha(raw)==digest and core.sha(proof)==proof_hash
                 and 0<len(stored)<=MAX_WITNESS_HISTORY and 0<len(proof)<=2*1024*1024)
    event=replica_fields(raw,checkpoint);candidate=core.parse_json(stored)
    validate_witness_history(candidate,event)
    core.require(event["sequence"]==sequence+1 and event["previousWitnessHash"]==head
                 and root==(event["rootEpochHash"],event["rootGenesisHash"])
                 and witness_relation(history,candidate)["status"]=="divergent"
                 and replicas.get(event["replicaRef"],event["replicaKey"])==event["replicaKey"]
                 and owners.get(event["replicaKey"],event["replicaRef"])==event["replicaRef"])
    return (digest,raw,stored,proof,proof_hash)


def verify_observation_inputs(args,checkpoint):
    raw=pin(core.read_regular(args.observation,core.MAX_CHECKPOINT),args.observation_hash)
    event=replica_fields(raw,checkpoint)
    fields={"packageHash":"package_hash","routeHash":"route_hash","rootEpochHash":"root_epoch_hash","rootGenesisHash":"root_genesis_hash",
            "epochHash":"epoch_hash","epochGenesisHash":"epoch_genesis_hash","publicationHash":"publication_hash",
            "signingPolicyHash":"signing_policy_hash","switchHash":"switch_hash","previousWitnessHash":"expected_witness_hash"}
    core.require(all(event[key]==getattr(args,attr) for key,attr in fields.items()))
    route=pin(core.read_regular(args.route,MAX_INDEX),args.route_hash)
    verified={}
    # Reconstruct every publication and signed switch before considering a
    # witness append. Do not infer history from a replica-supplied digest.
    verify_route_bytes(SimpleNamespace(**{**vars(args),"destination":args.witness}),checkpoint,route,history_out=verified)
    history=verified["history"];validate_witness_history(history,event)
    public=pin(core.read_regular(args.replica_public,signatures.MAX_KEYRING),event["replicaPublicHash"])
    proof=core.read_regular(args.governance_proof,1024*1024)
    signers,recovery,identities=verify_event_proof(raw,proof,checkpoint,verified["publication"],verified["evidence"],event["signingPolicyHash"])
    identities=signatures.merge_identities(core,identities,verified["epochKeys"]["identities"],signatures.public_identities(core,public))
    blocked=signers|recovery|verified["epochKeys"]["retired"]
    for reserved in verified["epochKeys"]["reserved"].values():blocked.update(reserved)
    signatures.require_separate_identities(core,identities,[event["replicaKey"]],blocked)
    sig=core.read_regular(args.replica_signature,signatures.MAX_SIGNATURE)
    with tempfile.TemporaryDirectory(prefix="oci-replica-possession-") as directory:
        path=Path(directory)/"signature";core.write_exclusive(path,sig)
        signatures.verify_replica_signature(core,public,event["replicaKey"],raw,path)
    evidence=core.json_bytes([base64.b64encode(data).decode("ascii") for data in (proof,public,sig)])
    stored=core.json_bytes(history)
    core.require(len(stored)<=MAX_WITNESS_HISTORY and len(evidence)<=2*1024*1024)
    return event,history,raw,stored,evidence


def replica_observation(args,checkpoint,commit=True,quarantine=False):
    core.require(not quarantine or commit)
    event,history,raw,stored,evidence=verify_observation_inputs(args,checkpoint)
    conn=journal.connect(core,args.witness)
    try:
        if not commit:conn.execute("PRAGMA query_only=ON")
        conn.execute("BEGIN IMMEDIATE" if commit else "BEGIN")
        succession_hash=getattr(args,"expected_succession_hash",journal.ZERO)
        head,seq,old,root,replicas,owners=read_witness(conn,checkpoint,args.expected_witness_hash,succession_hash)
        boundary=witness_succession(conn,checkpoint,succession_hash)
        succession_observation(boundary,event,args.observation_hash,evidence,seq+1)
        conflict=read_witness_conflict(conn,checkpoint,head,seq,old,root,replicas,owners)
        core.require(event["sequence"]==seq+1 and (root is None or root==(event["rootEpochHash"],event["rootGenesisHash"])))
        relation=witness_relation(old,history)
        ref,key=event["replicaRef"],event["replicaKey"]
        core.require(replicas.get(ref,key)==key and owners.get(key,ref)==ref)
        if commit:
            core.require(conflict is None)
            if quarantine:
                core.require(relation["status"]=="divergent")
                if conn.execute("SELECT 1 FROM sqlite_master WHERE name='witness_conflict' AND type='table'").fetchone() is None:
                    for statement in CONFLICT_DDL:conn.execute(statement)
                conn.execute("INSERT INTO witness_conflict VALUES(1,?,?,?,?,?)",(args.observation_hash,raw,stored,evidence,core.sha(evidence)))
            else:
                core.require(relation["status"] in ("identical","forward_extension"))
                conn.execute("INSERT INTO observations VALUES(?,?,?,?,?,?)",(seq+1,args.observation_hash,raw,stored,evidence,core.sha(evidence)))
            core.require(conn.execute("PRAGMA page_count").fetchone()[0]*conn.execute("PRAGMA page_size").fetchone()[0]<=journal.MAX_DB)
        conn.commit()
    finally:conn.close()
    accepted=commit and not quarantine
    return {**relation,"observationHash":args.observation_hash,"witnessHead":args.observation_hash if accepted else head,
            "replicaRef":ref,"replicaPossessionVerified":True,"governanceQuorumVerified":True,
            "observationRecorded":accepted,"readOnlyAdmission":accepted,"writeAuthorityGranted":False,
            "conflictRecorded":quarantine,"witnessQuarantined":quarantine or conflict is not None,
            "conflictHash":args.observation_hash if quarantine else (conflict[0] if conflict is not None else journal.ZERO),
            "distributedExclusivityVerified":False,"externalFreshnessVerified":False}


def witness_snapshot(args,checkpoint):
    conn=journal.connect(core,args.witness)
    try:
        conn.execute("PRAGMA query_only=ON");conn.execute("BEGIN")
        # The original portable witness format does not carry succession
        # proof. Refuse exporting a successor as an ordinary witness.
        state=read_witness(conn,checkpoint,args.expected_witness_hash)
        conflict=read_witness_conflict(conn,checkpoint,*state)
        core.require((conflict[0] if conflict is not None else journal.ZERO)==args.expected_conflict_hash)
        rows=conn.execute("SELECT digest,raw,history,proof,proof_hash FROM observations ORDER BY sequence").fetchall()
        core.require(len(rows)==state[1] and len(rows)>0)
        conn.commit()
        return rows,conflict
    finally:conn.close()


def witness_row_descriptor(row):
    digest,raw,stored,proof,proof_hash=row
    pin(raw,digest);pin(proof,proof_hash)
    core.require(len(stored)<=MAX_WITNESS_HISTORY)
    return [digest,core.sha(stored),proof_hash]


def witness_transport_index(args,checkpoint,rows,conflict):
    return {"version":"1.0.0","purpose":"oci-witness-transport","checkpoint":q.checkpoint_pin(checkpoint),
            "witnessHash":args.expected_witness_hash,"conflictHash":args.expected_conflict_hash,
            "observations":[witness_row_descriptor(row) for row in rows],
            "conflict":witness_row_descriptor(conflict) if conflict is not None else None}


def replay_witness_row(args,checkpoint,row,store,expected,root,quarantine=False,succession_hash=journal.ZERO):
    digest,raw,stored,proof,proof_hash=row
    witness_row_descriptor(row);event=replica_fields(raw,checkpoint)
    encoded=core.parse_json(proof)
    core.require(type(encoded) is list and len(encoded)==3)
    root.mkdir(mode=0o700)
    paths={}
    for name,data in (("observation",raw),("governance_proof",bounded_b64(encoded[0],1024*1024)),
                      ("replica_public",bounded_b64(encoded[1],signatures.MAX_KEYRING)),
                      ("replica_signature",bounded_b64(encoded[2],signatures.MAX_SIGNATURE))):
        path=root/name;core.write_exclusive(path,data);paths[name]=path
    package=args.evidence_vault/"packages"/event["packageHash"]
    route=args.evidence_vault/"routes"/(event["routeHash"]+".json")
    core.require(core.stat.S_ISDIR(package.lstat().st_mode))
    candidate=SimpleNamespace(**paths,witness=store,package=package,route=route,
        package_hash=event["packageHash"],route_hash=event["routeHash"],
        root_epoch_hash=event["rootEpochHash"],root_genesis_hash=event["rootGenesisHash"],
        epoch_hash=event["epochHash"],epoch_genesis_hash=event["epochGenesisHash"],
        publication_hash=event["publicationHash"],signing_policy_hash=event["signingPolicyHash"],
        switch_hash=event["switchHash"],observation_hash=digest,expected_witness_hash=expected,
        expected_succession_hash=succession_hash)
    result=replica_observation(candidate,checkpoint,quarantine=quarantine)
    # No hidden reserialization or replacement of retained evidence.
    conn=journal.connect(core,store)
    try:
        table="witness_conflict" if quarantine else "observations"
        actual=conn.execute("SELECT digest,raw,history,proof,proof_hash FROM "+table+" WHERE digest=?",(digest,)).fetchone()
        core.require(actual==row)
    finally:conn.close()
    return result["witnessHead"]


def reconstruct_witness(args,checkpoint,rows,conflict,root):
    core.require(0<len(rows)<=1000 and sum(len(row[1])+len(row[2])+len(row[3]) for row in rows)<=journal.MAX_DB)
    store=root/"witness.sqlite";init_replica_witness(SimpleNamespace(witness=store),checkpoint)
    expected=journal.ZERO
    for i,row in enumerate(rows,1):
        expected=replay_witness_row(args,checkpoint,row,store,expected,root/("row-%04d"%i))
    core.require(expected==args.expected_witness_hash)
    if conflict is not None:
        core.require(conflict[0]==args.expected_conflict_hash)
        core.require(replay_witness_row(args,checkpoint,conflict,store,expected,root/"conflict",quarantine=True)==expected)
    else:core.require(args.expected_conflict_hash==journal.ZERO)
    return store


def export_replica_witness(args,checkpoint):
    rows,conflict=witness_snapshot(args,checkpoint)
    index=witness_transport_index(args,checkpoint,rows,conflict)
    raw=core.json_bytes(index);core.require(len(raw)<=MAX_INDEX)
    # Reverify every historical observation, not just the hash chain, before export.
    with tempfile.TemporaryDirectory(prefix=".oci-witness-export-",dir=args.destination.parent) as directory:
        reconstruct_witness(args,checkpoint,rows,conflict,Path(directory))
        args.destination.mkdir(mode=0o700)
        try:
            for name,row in [(("%04d"%i),row) for i,row in enumerate(rows,1)]+([("conflict",conflict)] if conflict is not None else []):
                folder=args.destination/name;folder.mkdir(mode=0o700)
                for file,data in zip(("observation.json","history.json","proof.json"),row[1:4]):
                    core.write_exclusive(folder/file,data)
            core.write_exclusive(args.destination/"index.json",raw)
        except BaseException:
            shutil.rmtree(args.destination);raise
    return {"transportHash":core.sha(raw),"witnessHead":args.expected_witness_hash,
            "conflictHash":args.expected_conflict_hash,"verifiedObservationCount":len(rows),
            "witnessQuarantined":conflict is not None,"writeAuthorityGranted":False}


def replay_replica_witness(args,checkpoint):
    raw=pin(core.read_regular(args.transport/"index.json",MAX_INDEX),args.transport_hash)
    index=core.parse_json(raw)
    core.require(core.exact(index,"version purpose checkpoint witnessHash conflictHash observations conflict")
                 and index["version"]=="1.0.0" and index["purpose"]=="oci-witness-transport"
                 and index["checkpoint"]==q.checkpoint_pin(checkpoint)
                 and index["witnessHash"]==args.expected_witness_hash and index["conflictHash"]==args.expected_conflict_hash)
    descriptors=index["observations"];core.require(type(descriptors) is list and 0<len(descriptors)<=1000)
    core.require((index["conflict"] is None)==(args.expected_conflict_hash==journal.ZERO))
    core.require_directory(args.transport,{"index.json",*["%04d"%i for i in range(1,len(descriptors)+1)],
                                          *([] if index["conflict"] is None else ["conflict"])})
    def read(name,descriptor):
        core.require(type(descriptor) is list and len(descriptor)==3 and all(core.digest(x) for x in descriptor))
        folder=args.transport/name;core.require_directory(folder,{"observation.json","history.json","proof.json"})
        data=[pin(core.read_regular(folder/file,limit),digest) for file,limit,digest in zip(
               ("observation.json","history.json","proof.json"),(core.MAX_CHECKPOINT,MAX_WITNESS_HISTORY,2*1024*1024),descriptor)]
        return (descriptor[0],*data,descriptor[2])
    rows=[];total=0
    for i,descriptor in enumerate(descriptors,1):
        row=read("%04d"%i,descriptor);total+=sum(len(x) for x in row[1:4]);core.require(total<=journal.MAX_DB);rows.append(row)
    conflict=read("conflict",index["conflict"]) if index["conflict"] is not None else None
    core.require(witness_transport_index(args,checkpoint,rows,conflict)==index)
    with tempfile.TemporaryDirectory(prefix=".oci-witness-replay-",dir=args.destination.parent) as directory:
        store=reconstruct_witness(args,checkpoint,rows,conflict,Path(directory))
        os.link(store,args.destination)
    return {"witnessHead":args.expected_witness_hash,"conflictHash":args.expected_conflict_hash,
            "verifiedObservationCount":len(rows),"witnessQuarantined":conflict is not None,
            "historicalProofsReverified":True,"writeAuthorityGranted":False,"externalFreshnessVerified":False}


def adjudication_branch(args,checkpoint,row,root,details=None):
    digest,raw,stored,proof,proof_hash=row
    witness_row_descriptor(row)
    event=replica_fields(raw,checkpoint)
    encoded=core.parse_json(proof)
    core.require(type(encoded) is list and len(encoded)==3)
    package=args.evidence_vault/"packages"/event["packageHash"]
    route=args.evidence_vault/"routes"/(event["routeHash"]+".json")
    core.require(core.stat.S_ISDIR(package.lstat().st_mode))
    pins=SimpleNamespace(package=package,package_hash=event["packageHash"],
        root_epoch_hash=event["rootEpochHash"],root_genesis_hash=event["rootGenesisHash"],
        epoch_hash=event["epochHash"],epoch_genesis_hash=event["epochGenesisHash"],
        publication_hash=event["publicationHash"],signing_policy_hash=event["signingPolicyHash"],
        switch_hash=event["switchHash"],destination=root/"replayed")
    verified={}
    verify_route_bytes(pins,checkpoint,pin(core.read_regular(route,MAX_INDEX),event["routeHash"]),history_out=verified)
    core.require(core.json_bytes(verified["history"])==stored)
    validate_witness_history(verified["history"],event)
    signers,recovery,identities=verify_event_proof(raw,bounded_b64(encoded[0],1024*1024),checkpoint,
                      verified["publication"],verified["evidence"],event["signingPolicyHash"])
    keys=verified["epochKeys"]
    public=pin(bounded_b64(encoded[1],signatures.MAX_KEYRING),event["replicaPublicHash"])
    identities=signatures.merge_identities(core,identities,keys["identities"],signatures.public_identities(core,public))
    blocked=signers|recovery|keys["retired"]|keys["active"]
    for reserved in keys["reserved"].values():blocked.update(reserved)
    signatures.require_separate_identities(core,identities,[event["replicaKey"]],blocked)
    with tempfile.TemporaryDirectory(prefix="oci-adjudication-replica-") as directory:
        path=Path(directory)/"signature";core.write_exclusive(path,bounded_b64(encoded[2],signatures.MAX_SIGNATURE))
        signatures.verify_replica_signature(core,public,event["replicaKey"],raw,path)
    # The independent panel must be fresh even relative to unused public
    # identities present in a constitutional keyring. Unknown declared
    # fingerprints remain explicitly blocked, not silently ignored.
    blocked.update(owner for owner,_,_ in identities)
    blocked.add(event["replicaKey"])
    descriptor={"observationHash":digest,"packageHash":event["packageHash"],"routeHash":event["routeHash"],
                "historyHash":event["historyHash"],"epochHash":event["epochHash"],
                "publicationHash":event["publicationHash"],"signingPolicyHash":event["signingPolicyHash"],
                "switchHash":event["switchHash"]}
    if details is not None:details.update(verified)
    return descriptor,verified["history"],identities,blocked


def adjudication_facts(args,checkpoint,rows,conflict,root):
    core.require(conflict is not None and conflict[0]==args.expected_conflict_hash
                 and rows[-1][0]==args.expected_witness_hash)
    left=adjudication_branch(args,checkpoint,rows[-1],root)
    right=adjudication_branch(args,checkpoint,conflict,root)
    comparison=witness_relation(left[1],right[1])
    core.require(comparison["status"]=="divergent" and comparison["commonEntryCount"]>=2)
    common=left[1][:comparison["commonEntryCount"]]
    # A routing dispute can have identical constitutional publication
    # history but competing signed switch evidence. Do not equate this
    # narrower classification with an operational conflict resolution.
    constitution=lambda history:[row for row in history if row[0]!="switch"]
    classification="routing-only" if constitution(left[1])==constitution(right[1]) else "constitutional-divergence"
    blocked=left[3]|right[3];identities=signatures.merge_identities(core,left[2],right[2])
    replicas=set()
    for row in [*rows,conflict]:
        event=replica_fields(row[1],checkpoint)
        encoded=core.parse_json(row[3])
        core.require(type(encoded) is list and len(encoded)==3)
        public=pin(bounded_b64(encoded[1],signatures.MAX_KEYRING),event["replicaPublicHash"])
        identities=signatures.merge_identities(core,identities,signatures.public_identities(core,public))
        replicas.add(event["replicaKey"])
    blocked.update(replicas);blocked.update(owner for owner,_,_ in identities)
    return {"classification":classification,"commonEntryCount":len(common),
            "commonHistoryHash":core.sha(core.json_bytes(common)),
            "branches":[left[0],right[0]],"priorReplicaKeys":sorted(replicas)},identities,blocked


def successor_exclusions(store,checkpoint,succession_hash):
    """Authenticate the predecessor boundary before deriving inherited exclusions."""
    core.require(succession_hash!=journal.ZERO)
    conn=journal.connect(core,store)
    try:
        conn.execute("PRAGMA query_only=ON");conn.execute("BEGIN")
        boundary=witness_succession(conn,checkpoint,succession_hash)
        core.require(boundary is not None)
        identities=signatures.merge_identities(core,boundary["retiredReplicaIdentities"],boundary["_panelIdentities"],
                                               boundary.get("inheritedExcludedIdentities",[]))
        blocked=set(boundary["retiredReplicaKeys"])|set(boundary["_panelKeys"])|set(boundary.get("inheritedExcludedKeys",[]))
        blocked.update(owner for owner,_,_ in identities)
        conn.commit()
        return identities,blocked
    finally:conn.close()


def adjudicate_successor_conflict(args,checkpoint):
    """Second-generation historical disposition, never a new admission or writer."""
    core.require(args.succession_hash!=journal.ZERO and args.successor_conflict_hash!=journal.ZERO)
    next_args=SimpleNamespace(**{**vars(args),
        "expected_witness_hash":args.successor_head_hash,"expected_conflict_hash":args.successor_conflict_hash,
        "transport_hash":args.successor_transport_hash,"decision":args.next_decision,
        "decision_hash":args.next_decision_hash,"adjudicator_policy":args.next_adjudicator_policy,
        "adjudicator_policy_hash":args.next_adjudicator_policy_hash,
        "adjudicator_public_keys":args.next_adjudicator_public_keys,
        "adjudicator_signature":args.next_adjudicator_signature,"mandate_ref":args.next_mandate_ref})
    return adjudicate_replica_conflict(next_args,checkpoint,successor_parent=args)


def adjudicate_replica_conflict(args,checkpoint,successor_parent=None):
    # No mutations to the witness, its quarantine, or either authority
    # journal. The independently retained mandate and panel pin must be
    # authenticated outside the disputed histories.
    core.require(core.digest(args.adjudicator_policy_hash) and core.ref(args.mandate_ref)
                 and args.expected_conflict_hash!=journal.ZERO)
    raw=pin(core.read_regular(args.decision,core.MAX_CHECKPOINT),args.decision_hash)
    decision=core.parse_json(raw)
    fields="version purpose checkpoint witnessHash conflictHash witnessTransportHash adjudicatorPolicyHash mandateRef incidentRef authorityRef classification commonEntryCount commonHistoryHash branches selectedObservationHash priorReplicaKeys replicaDisposition scope"
    if successor_parent is not None:fields+=" predecessorSuccessionHash inheritedExcludedKeys"
    core.require(core.exact(decision,fields)
                 and decision["version"]==("2.0.0" if successor_parent is not None else "1.0.0")
                 and decision["purpose"]==("oci-successor-conflict-adjudication" if successor_parent is not None else "oci-replica-conflict-adjudication")
                 and decision["checkpoint"]==q.checkpoint_pin(checkpoint)
                 and decision["witnessHash"]==args.expected_witness_hash and decision["conflictHash"]==args.expected_conflict_hash
                 and decision["witnessTransportHash"]==args.transport_hash
                 and decision["adjudicatorPolicyHash"]==args.adjudicator_policy_hash
                 and decision["mandateRef"]==args.mandate_ref
                 and core.ref(decision["incidentRef"]) and core.ref(decision["authorityRef"])
                 and type(decision["commonEntryCount"]) is int
                 and decision["replicaDisposition"]=="invalidate-all-prior-admissions"
                 and decision["scope"]=="historical-selection-only")
    with tempfile.TemporaryDirectory(prefix=".oci-conflict-adjudication-",dir=args.destination.parent) as directory:
        root=Path(directory);store=root/"quarantined.sqlite"
        # Reconstruct the entire quarantined witness from independently
        # pinned transport plus the original content-addressed vault.
        if successor_parent is None:
            replay_replica_witness(SimpleNamespace(**{**vars(args),"destination":store}),checkpoint)
            snapshot=SimpleNamespace(**{**vars(args),"witness":store})
            rows,conflict=witness_snapshot(snapshot,checkpoint)
            inherited_ids=();inherited_blocked=set()
        else:
            # Replay the entire first adjudication, boundary, genesis and
            # successor observations. A signed receipt alone is insufficient.
            core.require(decision["predecessorSuccessionHash"]==successor_parent.succession_hash)
            replay_successor_witness(SimpleNamespace(**{**vars(successor_parent),"destination":store}),checkpoint)
            rows,conflict,_=successor_snapshot(successor_parent,checkpoint,store)
            inherited_ids,inherited_blocked=successor_exclusions(store,checkpoint,successor_parent.succession_hash)
            core.require(decision["inheritedExcludedKeys"]==sorted(inherited_blocked))
        facts,identities,blocked=adjudication_facts(args,checkpoint,rows,conflict,root)
        identities=signatures.merge_identities(core,identities,inherited_ids)
        blocked.update(inherited_blocked)
        core.require(all(decision[field]==value for field,value in facts.items())
                     and decision["selectedObservationHash"] in (args.expected_witness_hash,args.expected_conflict_hash))
        policy=pin(core.read_regular(args.adjudicator_policy,core.MAX_CHECKPOINT),args.adjudicator_policy_hash)
        public=core.read_regular(args.adjudicator_public_keys,signatures.MAX_KEYRING)
        core.require(type(args.adjudicator_signature) is list and 2<=len(args.adjudicator_signature)<=3)
        sigs=[core.read_regular(path,signatures.MAX_SIGNATURE) for path in args.adjudicator_signature]
        core.write_exclusive(root/"policy.json",policy);core.write_exclusive(root/"public.gpg",public)
        signers,keys=signatures.load_policy(core,q.fingerprint,q.checkpoint_pin,
            SimpleNamespace(signing_policy=root/"policy.json",signing_policy_hash=args.adjudicator_policy_hash,
                            signing_public_keys=root/"public.gpg"),checkpoint,sorted(blocked))
        identities=signatures.merge_identities(core,identities,signatures.public_identities(core,keys))
        signatures.require_separate_identities(core,identities,signers,blocked)
        paths=[]
        for i,sig in enumerate(sigs,1):
            path=root/("signature-%d.sig"%i);core.write_exclusive(path,sig);paths.append(path)
        signatures.verify_detached(core,keys,signers,raw,paths)
        core.write_exclusive(root/"decision.json",raw)
        selected=next(item for item in facts["branches"] if item["observationHash"]==decision["selectedObservationHash"])
        receipt={"status":"independently_signed_replica_conflict_disposition",
                 "decisionHash":args.decision_hash,"witnessHash":args.expected_witness_hash,
                 "conflictHash":args.expected_conflict_hash,"witnessTransportHash":args.transport_hash,
                 "classification":facts["classification"],"commonHistoryHash":facts["commonHistoryHash"],
                 "selectedObservationHash":selected["observationHash"],"selectedRouteHash":selected["routeHash"],
                 "priorReplicaKeys":facts["priorReplicaKeys"],
                 "oldWitnessRemainsQuarantined":True,"priorAdmissionsImported":False,
                 "historicalDispositionVerified":True,"newConstitutionalConvergenceRequired":facts["classification"]=="constitutional-divergence",
                 "newReplicaAdmissionRequired":True,"newAuthorityActivated":False,"writeAuthorityGranted":False,
                 "distributedExclusivityVerified":False,"externalMandateAuthorityVerified":False}
        if successor_parent is not None:
            receipt.update(predecessorSuccessionHash=successor_parent.succession_hash,
                           inheritedExcludedKeys=sorted(inherited_blocked),
                           successorGeneration=succession_depth(successor_parent),fullPredecessorReplayVerified=True,
                           furtherSuccessionSupported=False)
        # Preserve both histories in the reconstructed immutable quarantine.
        # Complete route/package vault and exact transport remain mandatory
        # independent inputs for re-verification, not a trusted receipt.
        args.destination.mkdir(mode=0o700)
        for name in ("quarantined.sqlite","policy.json","public.gpg","decision.json",*[path.name for path in paths]):
            os.link(root/name,args.destination/name)
        core.write_exclusive(args.destination/"receipt.json",core.json_bytes(receipt))
        return receipt


def constitutional_registry(args,checkpoint,side,descriptor,details,root):
    raw=pin(core.read_regular(getattr(args,side+"_registry"),q.MAX_REVOCATION_CHECKPOINT),
            getattr(args,side+"_registry_hash"))
    anchor=descriptor["publicationHash"];policy_hash=descriptor["signingPolicyHash"]
    snapshot=q.parse_revocation_checkpoint(raw,checkpoint,anchor,policy_hash)
    # First independently pinned registry checkpoint only. Do not claim a
    # later checkpoint is a complete chain without its historical proof.
    q.check_revocation_predecessor(snapshot,None,None,checkpoint,anchor,policy_hash)
    proof=core.read_regular(getattr(args,side+"_registry_proof"),1024*1024)
    verify_event_proof(raw,proof,checkpoint,details["publication"],details["evidence"],policy_hash)
    core.write_exclusive(root/(side+"-registry.json"),raw)
    core.write_exclusive(root/(side+"-registry-proof.json"),proof)
    return {"observationHash":descriptor["observationHash"],"registryHash":core.sha(raw)},set(snapshot["grants"])


def attach_constitutional_predecessor(args,checkpoint):
    chain=getattr(args,"predecessor_chain",None);chain_hash=getattr(args,"predecessor_chain_pin",None)
    core.require((chain is None)==(chain_hash is None))
    if chain is None:return args
    core.require(getattr(args,"predecessor",None) is None)
    parent=load_recursive_chain(SimpleNamespace(chain=chain,chain_hash=chain_hash,
        destination=args.destination,evidence_vault=args.evidence_vault),checkpoint,"replay")
    core.require(args.transport_hash==parent.successor_transport_hash
                 and args.expected_witness_hash==parent.successor_head_hash
                 and args.expected_conflict_hash==parent.successor_conflict_hash
                 and args.transport.resolve()==parent.successor_transport.resolve())
    return SimpleNamespace(**{**vars(args),"predecessor":parent,"predecessor_chain":None,"predecessor_chain_pin":None})


def constitutional_reconvergence(args,checkpoint):
    """Signed reconvergence charter candidate; never create or activate a writer."""
    args=attach_constitutional_predecessor(args,checkpoint)
    raw=pin(core.read_regular(args.charter,core.MAX_CHECKPOINT),args.charter_hash)
    event=core.parse_json(raw)
    core.require(core.exact(event,"version purpose checkpoint adjudicationHash witnessTransportHash commonHistoryHash branches selectedObservationHash selectedPublicationHash selectedCustodyHead selectedHistoryHash selectedResolutionHash registryCheckpoints invalidatedGrantHashes excludedPriorKeys excludedPriorIdentities incomingPolicyHash mandatesDisposition releasesDisposition exercisesDisposition replicasDisposition obligationsReviewRef authorityRef scope")
                 and event["version"]=="1.0.0" and event["purpose"]=="oci-witness-constitutional-reconvergence"
                 and event["checkpoint"]==q.checkpoint_pin(checkpoint)
                 and event["adjudicationHash"]==args.decision_hash and event["witnessTransportHash"]==args.transport_hash
                 and event["incomingPolicyHash"]==args.incoming_policy_hash
                 and all(event[name]=="invalidate-all-prior" for name in ("mandatesDisposition","releasesDisposition","exercisesDisposition","replicasDisposition"))
                 and core.ref(event["obligationsReviewRef"]) and core.ref(event["authorityRef"])
                 and event["scope"]=="new-constitution-candidate-only")
    parent=getattr(args,"predecessor",None)
    with tempfile.TemporaryDirectory(prefix=".oci-constitutional-reconvergence-",dir=args.destination.parent) as directory:
        root=Path(directory);dossier=root/"adjudication";store=dossier/"quarantined.sqlite"
        result=adjudicate_replica_conflict(SimpleNamespace(**{**vars(args),"destination":dossier}),checkpoint,successor_parent=parent)
        core.require(result["classification"]=="constitutional-divergence")
        decision=core.parse_json(pin(core.read_regular(dossier/"decision.json",core.MAX_CHECKPOINT),args.decision_hash))
        if parent is None:
            rows,conflict=witness_snapshot(SimpleNamespace(**{**vars(args),"witness":store}),checkpoint)
            inherited=();excluded=set()
        else:
            rows,conflict,_=successor_snapshot(parent,checkpoint,store)
            inherited,excluded=successor_exclusions(store,checkpoint,parent.succession_hash)
        facts,identities,blocked=adjudication_facts(args,checkpoint,rows,conflict,root)
        identities=signatures.merge_identities(core,identities,inherited);blocked.update(excluded)
        core.require(event["commonHistoryHash"]==facts["commonHistoryHash"] and event["branches"]==facts["branches"]
                     and event["selectedObservationHash"]==decision["selectedObservationHash"])
        panel,panel_public=signatures.load_policy(core,q.fingerprint,q.checkpoint_pin,
            SimpleNamespace(signing_policy=dossier/"policy.json",signing_policy_hash=args.adjudicator_policy_hash,
                            signing_public_keys=dossier/"public.gpg"),checkpoint,sorted(blocked))
        identities=signatures.merge_identities(core,identities,signatures.public_identities(core,panel_public))
        blocked.update(panel);blocked.update(owner for owner,_,_ in identities)
        core.require(event["excludedPriorKeys"]==sorted(blocked)
                     and event["excludedPriorIdentities"]==[list(row) for row in identities])
        registries=[];grants=set();selected=None
        for side,row in (("left",rows[-1]),("right",conflict)):
            details={};descriptor,_,_,_=adjudication_branch(args,checkpoint,row,root,details)
            registry,known=constitutional_registry(args,checkpoint,side,descriptor,details,root)
            registries.append(registry);grants.update(known)
            if descriptor["observationHash"]==event["selectedObservationHash"]:
                selected=core.parse_json(details["publication"])
                core.require(event["selectedPublicationHash"]==descriptor["publicationHash"])
        core.require(selected is not None and event["registryCheckpoints"]==registries
                     and event["invalidatedGrantHashes"]==sorted(grants)
                     and all(event[target]==selected[source] for target,source in (
                         ("selectedCustodyHead","custodyHead"),("selectedHistoryHash","historyHash"),
                         ("selectedResolutionHash","resolutionHash"))))
        policy=pin(core.read_regular(args.incoming_policy,core.MAX_CHECKPOINT),args.incoming_policy_hash)
        public=core.read_regular(args.incoming_public_keys,signatures.MAX_KEYRING)
        core.write_exclusive(root/"incoming-policy.json",policy);core.write_exclusive(root/"incoming-public.gpg",public)
        incoming,keys=signatures.load_policy(core,q.fingerprint,q.checkpoint_pin,
            SimpleNamespace(signing_policy=root/"incoming-policy.json",signing_policy_hash=args.incoming_policy_hash,
                            signing_public_keys=root/"incoming-public.gpg"),checkpoint,sorted(blocked))
        all_ids=signatures.merge_identities(core,identities,signatures.public_identities(core,keys))
        signatures.require_separate_identities(core,all_ids,incoming,blocked)
        for name,declared,keyring,paths in (("panel",panel,panel_public,args.charter_panel_signature),
                                            ("incoming",incoming,keys,args.charter_incoming_signature)):
            core.require(type(paths) is list and 2<=len(paths)<=3)
            copied=[]
            for i,path in enumerate(paths,1):
                copy=root/("%s-charter-%d.sig"%(name,i));core.write_exclusive(copy,core.read_regular(path,signatures.MAX_SIGNATURE));copied.append(copy)
            signatures.verify_detached(core,keyring,declared,raw,copied)
        core.write_exclusive(root/"charter.json",raw)
        receipt={"status":"signed_constitutional_reconvergence_candidate","charterHash":args.charter_hash,
                 "adjudicationHash":args.decision_hash,"selectedPublicationHash":event["selectedPublicationHash"],
                 "incomingPolicyHash":args.incoming_policy_hash,"verifiedRegistryCount":2,
                 "knownGrantInvalidationCount":len(grants),"priorAuthorityExclusionCount":len(blocked),
                 "bothHistoriesPreserved":True,"priorWitnessRemainsQuarantined":True,
                 "registryExternalFreshnessVerified":False,"obligationsResolved":False,
                 "custodyRemediationVerified":False,"newEpochCreated":False,"writeAuthorityGranted":False,
                 "externalAuthorityActivated":False}
        args.destination.mkdir(mode=0o700)
        try:
            for name,path in tree_files(root):
                target=args.destination/name;target.parent.mkdir(mode=0o700,parents=True,exist_ok=True);os.link(path,target)
            core.write_exclusive(args.destination/"receipt.json",core.json_bytes(receipt))
        except BaseException:
            shutil.rmtree(args.destination);raise
        return receipt


def create_reconverged_epoch(args,checkpoint):
    """Reconstruct a separately signed, fenced genesis with fresh recovery custody."""
    args=attach_constitutional_predecessor(args,checkpoint)
    raw=pin(core.read_regular(args.epoch_boundary,core.MAX_CHECKPOINT),args.epoch_boundary_hash)
    boundary=core.parse_json(raw)
    core.require(core.exact(boundary,"version purpose checkpoint reconvergenceHash newSigningPolicyHash custodyHead historyHash resolutionHash retiredSigningKeys retiredRecoveryKeys keyIdentities mandatesDisposition releaseDisposition exerciseDisposition replicaDisposition authorityRef scope")
                 and boundary["version"]=="2.0.0" and boundary["purpose"]==journal.STAGED_EPOCH_PURPOSE
                 and boundary["checkpoint"]==q.checkpoint_pin(checkpoint)
                 and boundary["reconvergenceHash"]==args.charter_hash
                 and boundary["newSigningPolicyHash"]==args.incoming_policy_hash
                 and all(boundary[name]=="invalidate-all-prior" for name in (
                     "mandatesDisposition","releaseDisposition","exerciseDisposition","replicaDisposition"))
                 and boundary["scope"]=="staged-genesis-only" and core.ref(boundary["authorityRef"]))
    with tempfile.TemporaryDirectory(prefix=".oci-reconverged-genesis-",dir=args.destination.parent) as directory:
        root=Path(directory);dossier=root/"reconvergence"
        constitutional_reconvergence(SimpleNamespace(**{**vars(args),"destination":dossier}),checkpoint)
        charter=core.parse_json(pin(core.read_regular(dossier/"charter.json",core.MAX_CHECKPOINT),args.charter_hash))
        store=dossier/"adjudication"/"quarantined.sqlite";parent=getattr(args,"predecessor",None)
        if parent is None:rows,conflict=witness_snapshot(SimpleNamespace(**{**vars(args),"witness":store}),checkpoint)
        else:rows,conflict,_=successor_snapshot(parent,checkpoint,store)
        selected=next(row for row in (rows[-1],conflict) if row[0]==charter["selectedObservationHash"])
        details={};adjudication_branch(args,checkpoint,selected,root,details)
        prior=core.parse_json(details["publication"]);evidence=core.parse_json(details["evidence"])
        old_head=prior["custodyHead"];old_inventory={name[8:-5]:bounded_b64(value,q.MAX_RECORD)
            for name,value in evidence.items() if name.startswith("history/")}
        core.require(old_head==charter["selectedCustodyHead"] and old_head in old_inventory)
        old_record=q.inspect_record(core.parse_json(old_inventory[old_head]),checkpoint)
        # Snapshot the supplied transport before verification. The selected
        # historical inventory must be retained byte-for-byte, with exactly
        # one fully rotated recovery record and a new catalog commitment.
        q.transport_preflight(args.epoch_genesis)
        genesis=root/"genesis";genesis.mkdir(mode=0o700)
        for name,path in tree_files(args.epoch_genesis):
            target=genesis/name;target.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
            core.write_exclusive(target,core.read_regular(path,q.evidence_paths(name)))
        publication_raw=pin(core.read_regular(genesis/"publication.json",core.MAX_CHECKPOINT),args.epoch_genesis_hash)
        publication=core.parse_json(publication_raw)
        core.require(publication.get("sequence")==1 and publication.get("previousPublicationHash")==journal.ZERO
                     and publication.get("version")=="2.0.0"
                     and publication.get("authorityRef")==journal.EPOCH_MARKER+args.epoch_boundary_hash
                     and publication.get("signingPolicyHash")==args.incoming_policy_hash
                     and all(publication.get(field)==boundary[field] for field in ("custodyHead","historyHash","resolutionHash")))
        new_head=boundary["custodyHead"];core.require(core.digest(new_head) and new_head not in old_inventory)
        core.require_directory(genesis/"history",{name+".json" for name in (*old_inventory,new_head)})
        for name,data in old_inventory.items():
            core.require(core.read_regular(genesis/"history"/(name+".json"),q.MAX_RECORD)==data)
        new_record=q.inspect_record(core.parse_json(pin(core.read_regular(genesis/"history"/(new_head+".json"),q.MAX_RECORD),new_head)),checkpoint)
        core.require(new_record["version"]=="2.0.0" and new_record["change"]=="full_rotation")
        q.validate_transition(old_record,new_record,old_head)
        blocked=set(charter["excludedPriorKeys"])
        panel,public=signatures.load_policy(core,q.fingerprint,q.checkpoint_pin,
            SimpleNamespace(signing_policy=dossier/"adjudication"/"policy.json",signing_policy_hash=args.adjudicator_policy_hash,
                            signing_public_keys=dossier/"adjudication"/"public.gpg"),checkpoint,[])
        incoming,incoming_public=signatures.load_policy(core,q.fingerprint,q.checkpoint_pin,
            SimpleNamespace(signing_policy=dossier/"incoming-policy.json",signing_policy_hash=args.incoming_policy_hash,
                            signing_public_keys=dossier/"incoming-public.gpg"),checkpoint,sorted(blocked))
        identities=signatures.merge_identities(core,charter["excludedPriorIdentities"],
            signatures.public_identities(core,incoming_public),signatures.recovery_identities(core,new_record))
        core.require(blocked.issubset({finger for _,finger,_ in identities})
                     and boundary["retiredSigningKeys"]==sorted(blocked)
                     and boundary["retiredRecoveryKeys"]==new_record["retiredKeys"]
                     and boundary["keyIdentities"]==[list(row) for row in identities])
        signatures.require_separate_identities(core,identities,new_record["keys"],blocked|set(incoming))
        for name,declared,keyring,paths in (("panel",panel,public,args.epoch_panel_signature),
                                            ("incoming",incoming,incoming_public,args.epoch_incoming_signature)):
            core.require(type(paths) is list and 2<=len(paths)<=3)
            copied=[]
            for i,path in enumerate(paths,1):
                copy=root/("%s-epoch-%d.sig"%(name,i));core.write_exclusive(copy,core.read_regular(path,signatures.MAX_SIGNATURE));copied.append(copy)
            signatures.verify_detached(core,keyring,declared,raw,copied)
        core.write_exclusive(root/"epoch-boundary.json",raw)
        candidate=root/"epoch.sqlite";journal.initialize_epoch(core,candidate,raw,args.epoch_boundary_hash,args.epoch_genesis_hash)
        q.transport_event(genesis,args.epoch_genesis_hash,checkpoint,candidate,journal.ZERO)
        state=journal.inspect(core,candidate,args.epoch_genesis_hash,q.checkpoint_pin(checkpoint),
                              args.incoming_policy_hash,q.history_commitment)
        core.require(state["sequence"]==1 and state["epoch"]==args.epoch_boundary_hash and state["standing"] is None
                     and blocked.issubset(state["epochKeys"]["retired"]) and not state["epochKeys"]["reserved"])
        conn=journal.connect(core,candidate)
        try:
            conn.execute("PRAGMA query_only=ON");conn.execute("BEGIN")
            # Staged journal must refuse every operational access path.
            try:journal.require_operational(core,conn)
            except ValueError:pass
            else:raise ValueError("staged genesis not fenced")
        finally:conn.close()
        receipt={"status":"fenced_reconverged_epoch_genesis_candidate","reconvergenceHash":args.charter_hash,
                 "epochHash":args.epoch_boundary_hash,"genesisHash":args.epoch_genesis_hash,
                 "retiredPriorIdentityCount":len(blocked),"selectedHistoryPreserved":True,
                 "freshRecoveryIdentityRotationVerified":True,"localGenesisFenceVerified":True,
                 "priorGrantsImported":False,"priorMandatesImported":False,"priorReplicasImported":False,
                 "recoveryExerciseVerified":False,"catalogCiphertextVerified":False,"obligationsResolved":False,
                 "distributedExclusivityVerified":False,"writeAuthorityGranted":False,"externalAuthorityActivated":False}
        args.destination.mkdir(mode=0o700)
        try:
            for name,path in tree_files(root):
                target=args.destination/name;target.parent.mkdir(mode=0o700,parents=True,exist_ok=True);os.link(path,target)
            core.write_exclusive(args.destination/"receipt.json",core.json_bytes(receipt))
        except BaseException:
            shutil.rmtree(args.destination);raise
        return receipt


def reconverged_recovery_exercise(args,checkpoint,review=False):
    """Local offline exercise only; no operational access or private-key export."""
    args=attach_constitutional_predecessor(args,checkpoint)
    core.require(core.ref(args.exercise_ref) and core.digest(args.exercise_id) and args.exercise_id!=journal.ZERO)
    core.require(type(args.recovery_home) is list and len(args.recovery_home)==3)
    homes=[path.resolve(strict=True) for path in args.recovery_home]
    core.require(len(set(homes))==3 and all(core.stat.S_ISDIR(path.lstat().st_mode) for path in args.recovery_home))
    with tempfile.TemporaryDirectory(prefix=".oci-reconverged-recovery-",dir=args.destination.parent) as directory:
        root=Path(directory);dossier=root/"epoch"
        create_reconverged_epoch(SimpleNamespace(**{**vars(args),"destination":dossier}),checkpoint)
        boundary=core.parse_json(pin(core.read_regular(dossier/"epoch-boundary.json",core.MAX_CHECKPOINT),args.epoch_boundary_hash))
        custody_hash=boundary["custodyHead"]
        record=q.read_pinned_record(dossier/"genesis"/"history"/(custody_hash+".json"),custody_hash,checkpoint)
        core.require(record["version"]=="2.0.0" and record["change"]=="full_rotation")
        state=journal.inspect(core,dossier/"epoch.sqlite",args.epoch_genesis_hash,q.checkpoint_pin(checkpoint),
                              args.incoming_policy_hash,q.history_commitment)
        core.require(state["sequence"]==1 and state["record"]["custodyHead"]==custody_hash)
        # Snapshot only the public catalog and encrypted pair files. Never
        # copy a custodian home or retain recovered plaintext in the dossier.
        archive=root/"archive";archive.mkdir(mode=0o700)
        core.require_directory(args.archive,{"catalog.json","pair-0.gpg","pair-1.gpg","pair-2.gpg"})
        catalog_raw=pin(core.read_regular(args.archive/"catalog.json",q.MAX_CATALOG),record["catalogHash"])
        catalog=core.parse_json(catalog_raw);pairs=q.inspect_catalog(catalog,checkpoint)
        core.require(catalog["keys"]==record["keys"])
        for pair in pairs:
            cipher=pin(core.read_regular(args.archive/pair["path"],q.MAX_OUTER),pair["outerHash"])
            core.write_exclusive(archive/pair["path"],cipher)
        core.write_exclusive(archive/"catalog.json",catalog_raw)
        q.inspect_archive(archive,record["catalogHash"],checkpoint)
        # Homes are supplied in catalog-key order. GnuPG must report the
        # exact recipient fingerprint, successful MDC and decryption on
        # both layers. Separate directories do not prove separate humans.
        by_key=dict(zip(record["keys"],homes));results=[];bundle_hash=None
        for pair in pairs:
            cipher=pin(core.read_regular(archive/pair["path"],q.MAX_OUTER),pair["outerHash"])
            inner=q.with_cipher(cipher,by_key[pair["outer"]],pair["outer"],False,core.MAX_CIPHERTEXT)
            pin(inner,pair["innerHash"])
            raw=q.with_cipher(inner,by_key[pair["inner"]],pair["inner"],False,core.MAX_BUNDLE)
            manifest,decoded,manifest_hash,total=core.verify(core.parse_json(raw),checkpoint)
            actual=core.sha(raw)
            if bundle_hash is None:bundle_hash=actual
            core.require(bundle_hash==actual and manifest_hash==checkpoint["manifestHash"])
            results.append({"index":pair["index"],"inner":pair["inner"],"outer":pair["outer"],
                            "outerHash":pair["outerHash"],"innerHash":pair["innerHash"],
                            "bundleHash":actual,"manifestHash":manifest_hash,
                            "verifiedEntryCount":len(decoded),"verifiedPayloadBytes":total})
            del raw,decoded,manifest,inner,cipher
        exercise={"version":"1.0.0","purpose":"oci-reconverged-recovery-exercise","checkpoint":q.checkpoint_pin(checkpoint),
                  "reconvergenceHash":args.charter_hash,"epochHash":args.epoch_boundary_hash,
                  "genesisHash":args.epoch_genesis_hash,"custodyHash":custody_hash,
                  "catalogHash":record["catalogHash"],"exerciseId":args.exercise_id,"exerciseRef":args.exercise_ref,
                  "pairs":results,"scope":"local-three-pair-archive-verification-only"}
        exercise_raw=core.json_bytes(exercise);core.write_exclusive(root/"exercise.json",exercise_raw)
        if review:
            # Reperform every decryption; a previously signed assertion is
            # not a substitute for recovery or the separately pinned report.
            pinned=pin(core.read_regular(args.exercise_report,core.MAX_CHECKPOINT),args.exercise_report_hash)
            core.require(pinned==exercise_raw)
            reconvergence=dossier/"reconvergence"
            for role,policy,public,policy_hash,paths in (
                ("panel",reconvergence/"adjudication"/"policy.json",reconvergence/"adjudication"/"public.gpg",
                 args.adjudicator_policy_hash,args.exercise_panel_signature),
                ("incoming",reconvergence/"incoming-policy.json",reconvergence/"incoming-public.gpg",
                 args.incoming_policy_hash,args.exercise_incoming_signature)):
                signers,keys=signatures.load_policy(core,q.fingerprint,q.checkpoint_pin,
                    SimpleNamespace(signing_policy=policy,signing_policy_hash=policy_hash,signing_public_keys=public),
                    checkpoint,record["keys"])
                core.require(type(paths) is list and 2<=len(paths)<=3)
                copied=[]
                for i,path in enumerate(paths,1):
                    target=root/("%s-exercise-%d.sig"%(role,i))
                    core.write_exclusive(target,core.read_regular(path,signatures.MAX_SIGNATURE));copied.append(target)
                signatures.verify_detached(core,keys,signers,exercise_raw,copied)
        receipt={"status":"reviewed_local_recovery_exercise" if review else "local_recovery_exercise_candidate",
                 "exerciseHash":core.sha(exercise_raw),"epochHash":args.epoch_boundary_hash,
                 "genesisHash":args.epoch_genesis_hash,"verifiedPairCount":len(results),
                 "archiveCiphertextVerified":True,"actualDecryptionVerified":True,
                 "restoredPayloadManifestVerified":True,"dualQuorumReviewVerified":review,
                 "independentHumanCustodyVerified":False,"externalFreshnessVerified":False,
                 "disconnectedOperatingCapabilityVerified":False,"semanticRestorationVerified":False,
                 "plaintextRetainedInDossier":False,"writeAuthorityGranted":False,"externalAuthorityActivated":False}
        args.destination.mkdir(mode=0o700)
        try:
            for name,path in tree_files(root):
                target=args.destination/name;target.parent.mkdir(mode=0o700,parents=True,exist_ok=True);os.link(path,target)
            core.write_exclusive(args.destination/"receipt.json",core.json_bytes(receipt))
        except BaseException:
            shutil.rmtree(args.destination);raise
        return receipt


RECOVERY_PACKAGE_HASH_FIELDS=("expected_witness_hash","expected_conflict_hash","transport_hash","decision_hash",
    "adjudicator_policy_hash","charter_hash","incoming_policy_hash","left_registry_hash","right_registry_hash",
    "epoch_boundary_hash","epoch_genesis_hash","exercise_report_hash","exercise_id")
RECOVERY_PACKAGE_REFS=("mandate_ref","exercise_ref")
RECOVERY_PACKAGE_PROOFS={"decision":"decision.json","adjudicator_policy":"adjudicator-policy.json",
    "adjudicator_public_keys":"adjudicator-public.gpg","charter":"charter.json","incoming_policy":"incoming-policy.json",
    "incoming_public_keys":"incoming-public.gpg","left_registry":"left-registry.json","left_registry_proof":"left-registry-proof.json",
    "right_registry":"right-registry.json","right_registry_proof":"right-registry-proof.json",
    "epoch_boundary":"epoch-boundary.json","exercise_report":"exercise.json"}
RECOVERY_PACKAGE_SIGNATURES=("adjudicator_signature","charter_panel_signature","charter_incoming_signature",
    "epoch_panel_signature","epoch_incoming_signature","exercise_panel_signature","exercise_incoming_signature")


PORTABLE_CHAIN_PATHS=("decision","adjudicator_policy","adjudicator_public_keys","succession",
    "genesis_observation","genesis_governance_proof","genesis_replica_public","genesis_replica_signature")
PORTABLE_CHAIN_HASHES=("decision_hash","adjudicator_policy_hash","succession_hash","genesis_observation_hash",
    "successor_head_hash","successor_conflict_hash","successor_transport_hash")
PORTABLE_CHAIN_SIGNATURES=("adjudicator_signature","succession_signature")


def portable_predecessor_manifest(parent,checkpoint):
    depth=succession_depth(parent);core.require(depth>0)
    nodes=[];node=parent
    while node is not None:
        nodes.append(node);node=getattr(node,"predecessor",None)
    nodes.reverse();stages=[]
    for i,node in enumerate(nodes,1):
        base="predecessors/stage-%04d/"%i
        stage={name:base+name for name in PORTABLE_CHAIN_PATHS}
        stage.update({name:getattr(node,name) for name in PORTABLE_CHAIN_HASHES})
        stage["mandate_ref"]=node.mandate_ref
        for name in PORTABLE_CHAIN_SIGNATURES:
            paths=getattr(node,name);core.require(type(paths) is list and 2<=len(paths)<=3)
            stage[name]=[base+"%s-%d.sig"%(name,j) for j in range(1,len(paths)+1)]
        stage["successor_transport"]="witness" if i==depth else base+"transport"
        core.require(stage["successor_conflict_hash"]!=journal.ZERO)
        stages.append(stage)
    first=nodes[0]
    return {"version":"1.0.0","purpose":"oci-recursive-witness-chain","checkpoint":q.checkpoint_pin(checkpoint),
            "transport":"predecessors/root-witness","transport_hash":first.transport_hash,
            "expected_witness_hash":first.expected_witness_hash,"expected_conflict_hash":first.expected_conflict_hash,
            "stages":stages},nodes


def recovery_package_pins(args,checkpoint=None):
    pins={name:getattr(args,name) for name in (*RECOVERY_PACKAGE_HASH_FIELDS,*RECOVERY_PACKAGE_REFS)}
    core.require(all(core.digest(pins[name]) and pins[name]!=journal.ZERO for name in RECOVERY_PACKAGE_HASH_FIELDS)
                 and all(core.ref(pins[name]) for name in RECOVERY_PACKAGE_REFS))
    parent=getattr(args,"predecessor",None)
    chain_hash=getattr(args,"predecessor_chain_hash",None)
    if parent is not None:
        core.require(checkpoint is not None)
        manifest,_=portable_predecessor_manifest(parent,checkpoint)
        calculated=core.sha(core.json_bytes(manifest))
        core.require(chain_hash is None or chain_hash==calculated)
        chain_hash=calculated
        core.require(args.expected_witness_hash==parent.successor_head_hash and
                     args.expected_conflict_hash==parent.successor_conflict_hash and
                     args.transport_hash==parent.successor_transport_hash)
    if chain_hash is not None:
        core.require(core.digest(chain_hash) and chain_hash!=journal.ZERO)
        pins["predecessor_chain_hash"]=chain_hash
    return pins


def recovery_package_copy(source,target):
    raw=core.read_regular(source,q.MAX_OUTER)
    target.parent.mkdir(mode=0o700,parents=True,exist_ok=True);core.write_exclusive(target,raw)
    return len(raw),core.sha(raw)


def recovery_package_tree(source,target):
    total=0
    for name,path in tree_files(source):
        size,_=recovery_package_copy(path,target/name);total+=size
        core.require(total<=MAX_TOTAL)


def portable_transport_refs(transport,checkpoint,transport_hash,witness_hash,conflict_hash,node=None):
    index=core.parse_json(pin(core.read_regular(transport/"index.json",MAX_INDEX),transport_hash))
    fields="version purpose checkpoint witnessHash conflictHash observations conflict"
    parent=getattr(node,"predecessor",None)
    if node is not None:fields+=" successionHash successionProofHash adjudicationHash predecessorTransportHash"
    if parent is not None:fields+=" generation predecessorSuccessionHash"
    core.require(core.exact(index,fields)
                 and index["version"]==("2.0.0" if parent is not None else "1.0.0")
                 and index["purpose"]==("oci-successor-witness-transport" if node is not None else "oci-witness-transport")
                 and index["checkpoint"]==q.checkpoint_pin(checkpoint)
                 and index["witnessHash"]==witness_hash and index["conflictHash"]==conflict_hash)
    if node is not None:
        core.require(index["successionHash"]==node.succession_hash and index["adjudicationHash"]==node.decision_hash
                     and index["predecessorTransportHash"]==node.transport_hash and core.digest(index["successionProofHash"]))
    if parent is not None:
        core.require(index["generation"]==succession_depth(node) and index["predecessorSuccessionHash"]==parent.succession_hash)
    rows=index["observations"];core.require(type(rows) is list and 0<len(rows)<=1000 and index["conflict"] is not None)
    names=["%04d"%i for i in range(1,len(rows)+1)]+["conflict"]
    core.require_directory(transport,{"index.json",*names})
    packages=set();routes=set()
    for name,desc in zip(names,[*rows,index["conflict"]]):
        core.require(type(desc) is list and len(desc)==3 and all(core.digest(x) for x in desc))
        folder=transport/name;core.require_directory(folder,{"observation.json","history.json","proof.json"})
        event=replica_fields(pin(core.read_regular(folder/"observation.json",core.MAX_CHECKPOINT),desc[0]),checkpoint)
        packages.add(event["packageHash"]);routes.add(event["routeHash"]+".json")
    return packages,routes


def portable_package_predecessor(root,pins,checkpoint):
    if "predecessor_chain_hash" not in pins:return None
    parent=load_recursive_chain(SimpleNamespace(chain=root/"chain.json",chain_hash=pins["predecessor_chain_hash"],
        destination=root/"unused",evidence_vault=root/"vault"),checkpoint,"replay")
    expected,nodes=portable_predecessor_manifest(parent,checkpoint)
    raw=pin(core.read_regular(root/"chain.json",MAX_INDEX),pins["predecessor_chain_hash"])
    core.require(raw==core.json_bytes(expected)
                 and parent.successor_transport==root.resolve()/"witness"
                 and parent.successor_transport_hash==pins["transport_hash"]
                 and parent.successor_head_hash==pins["expected_witness_hash"]
                 and parent.successor_conflict_hash==pins["expected_conflict_hash"])
    core.require_directory(root/"predecessors",{"root-witness",*["stage-%04d"%i for i in range(1,len(nodes)+1)]})
    for i,stage in enumerate(expected["stages"],1):
        names={Path(stage[name]).name for name in PORTABLE_CHAIN_PATHS}
        names.update(Path(path).name for name in PORTABLE_CHAIN_SIGNATURES for path in stage[name])
        if i<len(nodes):names.add("transport")
        core.require_directory(root/"predecessors"/("stage-%04d"%i),names)
    return parent


def recovery_package_vault_refs(root,checkpoint,pins):
    parent=portable_package_predecessor(root,pins,checkpoint)
    if parent is None:
        return portable_transport_refs(root/"witness",checkpoint,pins["transport_hash"],
                                       pins["expected_witness_hash"],pins["expected_conflict_hash"])
    _,nodes=portable_predecessor_manifest(parent,checkpoint)
    first=nodes[0]
    packages,routes=portable_transport_refs(first.transport,checkpoint,first.transport_hash,
        first.expected_witness_hash,first.expected_conflict_hash)
    for node in nodes:
        p,r=portable_transport_refs(node.successor_transport,checkpoint,node.successor_transport_hash,
                                    node.successor_head_hash,node.successor_conflict_hash,node)
        packages.update(p);routes.update(r)
    return packages,routes


def recovery_package_args(root,pins,checkpoint,homes,destination):
    names={"witness","vault","genesis","archive","proofs","package.json"}
    if "predecessor_chain_hash" in pins:names.update(("chain.json","predecessors"))
    core.require_directory(root,names)
    packages,routes=recovery_package_vault_refs(root,checkpoint,pins)
    core.require_directory(root/"vault",{"packages","routes"})
    core.require_directory(root/"vault"/"packages",packages)
    core.require_directory(root/"vault"/"routes",routes)
    proof=root/"proofs";names=set(RECOVERY_PACKAGE_PROOFS.values())
    args=SimpleNamespace(**pins,transport=root/"witness",evidence_vault=root/"vault",
        epoch_genesis=root/"genesis",archive=root/"archive",recovery_home=homes,destination=destination,
        predecessor=portable_package_predecessor(root,pins,checkpoint))
    for field,name in RECOVERY_PACKAGE_PROOFS.items():setattr(args,field,proof/name)
    for field in RECOVERY_PACKAGE_SIGNATURES:
        paths=[proof/("%s-%d.sig"%(field,i)) for i in range(1,4) if (proof/("%s-%d.sig"%(field,i))).exists()]
        core.require(len(paths) in (2,3) and [p.name for p in paths]==["%s-%d.sig"%(field,i) for i in range(1,len(paths)+1)])
        names.update(p.name for p in paths);setattr(args,field,paths)
    core.require_directory(proof,names)
    return args


def recovery_package_inventory(root):
    rows=[];total=0
    for name,path in tree_files(root):
        if name=="package.json":continue
        raw=core.read_regular(path,q.MAX_OUTER);total+=len(raw)
        core.require(total<=MAX_TOTAL and len(rows)<MAX_FILES)
        rows.append([name,len(raw),core.sha(raw)])
    return rows


def export_reconverged_recovery(args,checkpoint):
    """Portable proof package with exact root or recursive predecessor evidence."""
    args=attach_constitutional_predecessor(args,checkpoint)
    parent=getattr(args,"predecessor",None)
    pins=recovery_package_pins(args,checkpoint)
    with tempfile.TemporaryDirectory(prefix=".oci-recovery-export-",dir=args.destination.parent) as directory:
        root=Path(directory);package=root/"package";package.mkdir(mode=0o700)
        recovery_package_tree(args.transport,package/"witness")
        if parent is not None:
            manifest,nodes=portable_predecessor_manifest(parent,checkpoint)
            recovery_package_tree(nodes[0].transport,package/manifest["transport"])
            for i,(node,stage) in enumerate(zip(nodes,manifest["stages"]),1):
                for name in PORTABLE_CHAIN_PATHS:recovery_package_copy(getattr(node,name),package/stage[name])
                for name in PORTABLE_CHAIN_SIGNATURES:
                    for source,target in zip(getattr(node,name),stage[name]):recovery_package_copy(source,package/target)
                if i<len(nodes):recovery_package_tree(node.successor_transport,package/stage["successor_transport"])
            core.write_exclusive(package/"chain.json",pin(core.json_bytes(manifest),pins["predecessor_chain_hash"]))
        packages,routes=recovery_package_vault_refs(package,checkpoint,pins)
        for name in sorted(packages):
            recovery_package_tree(args.evidence_vault/"packages"/name,package/"vault"/"packages"/name)
        for name in sorted(routes):
            recovery_package_copy(args.evidence_vault/"routes"/name,package/"vault"/"routes"/name)
        recovery_package_tree(args.epoch_genesis,package/"genesis")
        core.require_directory(args.archive,{"catalog.json","pair-0.gpg","pair-1.gpg","pair-2.gpg"})
        recovery_package_tree(args.archive,package/"archive")
        for field,name in RECOVERY_PACKAGE_PROOFS.items():
            recovery_package_copy(getattr(args,field),package/"proofs"/name)
        for field in RECOVERY_PACKAGE_SIGNATURES:
            paths=getattr(args,field);core.require(type(paths) is list and 2<=len(paths)<=3)
            for i,path in enumerate(paths,1):recovery_package_copy(path,package/"proofs"/("%s-%d.sig"%(field,i)))
        index={"version":"2.0.0" if parent is not None else "1.0.0","purpose":"oci-portable-reconverged-recovery","checkpoint":q.checkpoint_pin(checkpoint),
               "pins":pins,"files":recovery_package_inventory(package)}
        raw=core.json_bytes(index);core.require(len(raw)<=MAX_INDEX)
        core.write_exclusive(package/"package.json",raw)
        # Verify the exact staged package, not the mutable source files.
        inputs=recovery_package_args(package,pins,checkpoint,args.recovery_home,root/"verified")
        result=reconverged_recovery_exercise(inputs,checkpoint,review=True)
        core.require(result["dualQuorumReviewVerified"] and result["exerciseHash"]==pins["exercise_report_hash"])
        args.destination.mkdir(mode=0o700)
        try:
            for name,path in tree_files(package):
                target=args.destination/name;target.parent.mkdir(mode=0o700,parents=True,exist_ok=True);os.link(path,target)
        except BaseException:shutil.rmtree(args.destination);raise
    return {"packageHash":core.sha(raw),"pinsHash":core.sha(core.json_bytes(pins)),
            "fileCount":len(index["files"]),"rootAdjudicationOnly":parent is None,
            "predecessorGenerationCount":succession_depth(parent) if parent is not None else 0,"exerciseReperformed":True,
            "senderJournalIncluded":False,"privateKeyHomesIncluded":False,"plaintextArchiveIncluded":False,
            "writeAuthorityGranted":False,"externalAuthorityActivated":False}


def replay_reconverged_recovery(args,checkpoint):
    # Both the package and its complete independent trust-anchor set must
    # be supplied separately. A manifest hash alone is not an authority pin.
    pins=core.parse_json(pin(core.read_regular(args.expected_pins,core.MAX_CHECKPOINT),args.expected_pins_hash))
    fields=(*RECOVERY_PACKAGE_HASH_FIELDS,*RECOVERY_PACKAGE_REFS)
    if type(pins) is dict and "predecessor_chain_hash" in pins:fields+=("predecessor_chain_hash",)
    core.require(core.exact(pins," ".join(fields)))
    core.require(pins==recovery_package_pins(SimpleNamespace(**pins)))
    raw=pin(core.read_regular(args.recovery_package/"package.json",MAX_INDEX),args.recovery_package_hash)
    index=core.parse_json(raw)
    core.require(core.exact(index,"version purpose checkpoint pins files")
                 and index["version"]==("2.0.0" if "predecessor_chain_hash" in pins else "1.0.0")
                 and index["purpose"]=="oci-portable-reconverged-recovery"
                 and index["checkpoint"]==q.checkpoint_pin(checkpoint) and index["pins"]==pins)
    rows=index["files"];core.require(type(rows) is list and 0<len(rows)<MAX_FILES)
    names=[];total=0
    for row in rows:
        core.require(type(row) is list and len(row)==3 and safe_relative(row[0]) and row[0]!="package.json"
                     and type(row[1]) is int and 0<len(row[1])<=q.MAX_OUTER and core.digest(row[2]))
        names.append(row[0]);total+=row[1];core.require(total<=MAX_TOTAL)
    core.require(names==sorted(set(names)) and [name for name,_ in tree_files(args.recovery_package)]==sorted(["package.json",*names]))
    with tempfile.TemporaryDirectory(prefix=".oci-recovery-import-",dir=args.destination.parent) as directory:
        root=Path(directory);package=root/"package";package.mkdir(mode=0o700)
        for name,size,digest in rows:
            actual_size,actual_digest=recovery_package_copy(args.recovery_package/name,package/name)
            core.require(actual_size==size and actual_digest==digest)
        core.write_exclusive(package/"package.json",raw)
        inputs=recovery_package_args(package,pins,checkpoint,args.recovery_home,args.destination)
        result=reconverged_recovery_exercise(inputs,checkpoint,review=True)
    return {**result,"packageHash":args.recovery_package_hash,"independentPinsVerified":True,
            "senderJournalTrusted":False,"portableRecoveryReplayVerified":True,
            "rootAdjudicationOnly":inputs.predecessor is None,
            "predecessorGenerationCount":succession_depth(inputs.predecessor) if inputs.predecessor is not None else 0,
            "externalFreshnessVerified":False}


def create_successor_witness(args,checkpoint):
    """First post-adjudication routing-only witness succession.

    No external activation or write authority. Re-running with all original
    independent pins reconstructs the exact signed genesis in a new store.
    """
    raw=pin(core.read_regular(args.succession,core.MAX_CHECKPOINT),args.succession_hash)
    boundary=succession_fields(raw,checkpoint)
    parent=getattr(args,"predecessor",None);depth=succession_depth(args)
    core.require(boundary["version"]==("1.0.0" if parent is None else "2.0.0"))
    if parent is not None:
        core.require(boundary["generation"]==depth and boundary["predecessorSuccessionHash"]==parent.succession_hash
                     and args.expected_witness_hash==parent.successor_head_hash
                     and args.expected_conflict_hash==parent.successor_conflict_hash
                     and args.transport_hash==parent.successor_transport_hash)
    core.require(boundary["adjudicationHash"]==args.decision_hash
                 and boundary["predecessorWitnessHash"]==args.expected_witness_hash
                 and boundary["predecessorConflictHash"]==args.expected_conflict_hash
                 and boundary["predecessorTransportHash"]==args.transport_hash
                 and boundary["adjudicatorPolicyHash"]==args.adjudicator_policy_hash
                 and boundary["genesisObservationHash"]==args.genesis_observation_hash)
    with tempfile.TemporaryDirectory(prefix=".oci-witness-succession-",dir=args.destination.parent) as directory:
        root=Path(directory);adjudication=root/"adjudication"
        # Do not accept a preexisting receipt as an adjudication proof.
        result=adjudicate_replica_conflict(SimpleNamespace(**{**vars(args),"destination":adjudication}),checkpoint,successor_parent=parent)
        core.require(result["classification"]=="routing-only")
        decision=core.parse_json(pin(core.read_regular(adjudication/"decision.json",core.MAX_CHECKPOINT),args.decision_hash))
        selected=next(branch for branch in decision["branches"] if branch["observationHash"]==decision["selectedObservationHash"])
        core.require(boundary["selectedObservationHash"]==selected["observationHash"]
                     and all(boundary[field]==selected[key] for field,key in (
                         ("selectedHistoryHash","historyHash"),("selectedRouteHash","routeHash"),
                         ("selectedPackageHash","packageHash"),("selectedPublicationHash","publicationHash"),
                         ("selectedPolicyHash","signingPolicyHash"))))
        store=adjudication/"quarantined.sqlite"
        if parent is None:
            snapshot=SimpleNamespace(**{**vars(args),"witness":store})
            rows,conflict=witness_snapshot(snapshot,checkpoint)
            inherited_ids=();inherited_blocked=set()
        else:
            rows,conflict,_=successor_snapshot(parent,checkpoint,store)
            inherited_ids,inherited_blocked=successor_exclusions(store,checkpoint,parent.succession_hash)
            core.require(boundary["inheritedExcludedKeys"]==sorted(inherited_blocked)
                         and boundary["inheritedExcludedIdentities"]==[list(row) for row in inherited_ids])
        retired=set();identities=()
        for row in [*rows,conflict]:
            event=replica_fields(row[1],checkpoint);encoded=core.parse_json(row[3])
            core.require(type(encoded) is list and len(encoded)==3)
            public=pin(bounded_b64(encoded[1],signatures.MAX_KEYRING),event["replicaPublicHash"])
            retired.add(event["replicaKey"])
            identities=signatures.merge_identities(core,identities,signatures.public_identities(core,public))
        core.require(boundary["retiredReplicaKeys"]==sorted(retired)==decision["priorReplicaKeys"]
                     and boundary["retiredReplicaIdentities"]==[list(row) for row in identities])
        # Same independently authenticated panel signs the exact successor
        # boundary. The selected governance quorum signs genesis separately.
        policy=core.read_regular(adjudication/"policy.json",core.MAX_CHECKPOINT)
        public=core.read_regular(adjudication/"public.gpg",signatures.MAX_KEYRING)
        core.require(type(args.succession_signature) is list and 2<=len(args.succession_signature)<=3)
        signers,keys=signatures.load_policy(core,q.fingerprint,q.checkpoint_pin,
            SimpleNamespace(signing_policy=adjudication/"policy.json",signing_policy_hash=args.adjudicator_policy_hash,
                            signing_public_keys=adjudication/"public.gpg"),checkpoint,sorted(retired|inherited_blocked))
        sigs=[core.read_regular(path,signatures.MAX_SIGNATURE) for path in args.succession_signature]
        paths=[]
        for i,sig in enumerate(sigs,1):
            path=root/("succession-signature-%d.sig"%i);core.write_exclusive(path,sig);paths.append(path)
        signatures.verify_detached(core,keys,signers,raw,paths)
        proof=core.json_bytes([base64.b64encode(data).decode("ascii") for data in (policy,public,*sigs)])
        core.require(len(proof)<=1024*1024)
        genesis=replica_fields(pin(core.read_regular(args.genesis_observation,core.MAX_CHECKPOINT),args.genesis_observation_hash),checkpoint)
        core.require(genesis["sequence"]==1 and genesis["previousWitnessHash"]==journal.ZERO)
        # Also forbid the independent panel from becoming a newly admitted
        # replica in the very transition it authorizes.
        replica_public=pin(core.read_regular(args.genesis_replica_public,signatures.MAX_KEYRING),genesis["replicaPublicHash"])
        all_ids=signatures.merge_identities(core,identities,inherited_ids,signatures.public_identities(core,keys),
                                           signatures.public_identities(core,replica_public))
        signatures.require_separate_identities(core,all_ids,[genesis["replicaKey"]],set(signers)|retired|inherited_blocked)
        candidate=root/"successor.sqlite";init_replica_witness(SimpleNamespace(witness=candidate),checkpoint)
        conn=journal.connect(core,candidate)
        try:
            conn.execute("BEGIN IMMEDIATE")
            for statement in SUCCESSION_DDL:conn.execute(statement)
            conn.execute("INSERT INTO witness_succession VALUES(1,?,?,?,?)",(args.succession_hash,raw,proof,core.sha(proof)))
            conn.commit()
        finally:conn.close()
        inputs=SimpleNamespace(witness=candidate,observation=args.genesis_observation,
            observation_hash=args.genesis_observation_hash,governance_proof=args.genesis_governance_proof,
            replica_public=args.genesis_replica_public,replica_signature=args.genesis_replica_signature,
            package=args.evidence_vault/"packages"/genesis["packageHash"],
            route=args.evidence_vault/"routes"/(genesis["routeHash"]+".json"),
            package_hash=genesis["packageHash"],route_hash=genesis["routeHash"],
            root_epoch_hash=genesis["rootEpochHash"],root_genesis_hash=genesis["rootGenesisHash"],
            epoch_hash=genesis["epochHash"],epoch_genesis_hash=genesis["epochGenesisHash"],
            publication_hash=genesis["publicationHash"],signing_policy_hash=genesis["signingPolicyHash"],
            switch_hash=genesis["switchHash"],expected_witness_hash=journal.ZERO,
            expected_succession_hash=args.succession_hash)
        accepted=replica_observation(inputs,checkpoint)
        core.require(accepted["readOnlyAdmission"] and accepted["witnessHead"]==args.genesis_observation_hash)
        # Keep exact proof of adjudication and fresh witness together. The
        # original transport and vault are still required for independent
        # recreation; ordinary witness export cannot silently omit boundary.
        core.write_exclusive(root/"succession.json",raw)
        args.destination.mkdir(mode=0o700)
        archived=args.destination/"adjudication";archived.mkdir(mode=0o700)
        for name,path in tree_files(adjudication):
            target=archived/name;target.parent.mkdir(mode=0o700,parents=True,exist_ok=True);os.link(path,target)
        for name in ("successor.sqlite","succession.json",*[path.name for path in paths]):
            os.link(root/name,args.destination/name)
        receipt={"status":"post_adjudication_read_only_witness_candidate",
                 "successionHash":args.succession_hash,"adjudicationHash":args.decision_hash,
                 "predecessorWitnessHash":args.expected_witness_hash,"predecessorConflictHash":args.expected_conflict_hash,
                 "witnessHead":args.genesis_observation_hash,"selectedRouteHash":boundary["selectedRouteHash"],
                 "retiredReplicaKeys":boundary["retiredReplicaKeys"],"oldWitnessRemainsQuarantined":True,
                 "priorAdmissionsImported":False,"freshReplicaAdmissionVerified":True,
                 "successorGenesisReconstructable":True,"generalSuccessorTransportSupported":True,
                 "successorGeneration":depth,"inheritedExcludedKeys":sorted(inherited_blocked),
                 "substantiveConvergenceSupported":False,"writeAuthorityGranted":False,
                 "distributedExclusivityVerified":False,"externalAuthorityActivated":False}
        core.write_exclusive(args.destination/"receipt.json",core.json_bytes(receipt))
        return receipt


def successor_snapshot(args,checkpoint,store):
    """Pinned successor snapshot; never accept ordinary witness semantics."""
    core.require(core.digest(args.succession_hash) and args.succession_hash!=journal.ZERO
                 and core.digest(args.successor_head_hash) and core.digest(args.successor_conflict_hash))
    conn=journal.connect(core,store)
    try:
        conn.execute("PRAGMA query_only=ON");conn.execute("BEGIN")
        state=read_witness(conn,checkpoint,args.successor_head_hash,args.succession_hash)
        boundary=witness_succession(conn,checkpoint,args.succession_hash)
        conflict=read_witness_conflict(conn,checkpoint,*state)
        core.require((conflict[0] if conflict is not None else journal.ZERO)==args.successor_conflict_hash)
        if conflict is not None:
            succession_observation(boundary,replica_fields(conflict[1],checkpoint),conflict[0],conflict[3],state[1]+1)
        rows=conn.execute("SELECT digest,raw,history,proof,proof_hash FROM observations ORDER BY sequence").fetchall()
        proof=conn.execute("SELECT digest,raw,proof,proof_hash FROM witness_succession WHERE singleton=1").fetchone()
        core.require(len(rows)==state[1] and len(rows)>0 and proof is not None)
        conn.commit()
        return rows,conflict,proof
    finally:conn.close()


def successor_transport_index(args,checkpoint,rows,conflict,proof_hash):
    core.require(core.digest(proof_hash))
    parent=getattr(args,"predecessor",None)
    index={"version":"1.0.0" if parent is None else "2.0.0","purpose":"oci-successor-witness-transport",
            "checkpoint":q.checkpoint_pin(checkpoint),"successionHash":args.succession_hash,
            "successionProofHash":proof_hash,"adjudicationHash":args.decision_hash,
            "predecessorTransportHash":args.transport_hash,"witnessHash":args.successor_head_hash,
            "conflictHash":args.successor_conflict_hash,
            "observations":[witness_row_descriptor(row) for row in rows],
            "conflict":witness_row_descriptor(conflict) if conflict is not None else None}
    if parent is not None:index.update(generation=succession_depth(args),predecessorSuccessionHash=parent.succession_hash)
    return index


def reconstruct_successor_history(args,checkpoint,rows,conflict,proof_hash,root):
    core.require(0<len(rows)<=1000 and sum(sum(len(x) for x in row[1:4]) for row in rows)<=journal.MAX_DB)
    # Independently reconstruct the original succession; never trust an
    # archived successor database, or merely the hash of its boundary.
    dossier=root/"genesis"
    result=create_successor_witness(SimpleNamespace(**{**vars(args),"destination":dossier}),checkpoint)
    store=dossier/"successor.sqlite"
    genesis_args=SimpleNamespace(**{**vars(args),"successor_head_hash":args.genesis_observation_hash,
                                    "successor_conflict_hash":journal.ZERO})
    original,none,boundary=successor_snapshot(genesis_args,checkpoint,store)
    core.require(none is None and len(original)==1 and original[0]==rows[0]
                 and result["successionHash"]==args.succession_hash and boundary[3]==proof_hash)
    expected=args.genesis_observation_hash
    for i,row in enumerate(rows[1:],2):
        expected=replay_witness_row(args,checkpoint,row,store,expected,root/("row-%04d"%i),
                                    succession_hash=args.succession_hash)
    core.require(expected==args.successor_head_hash)
    if conflict is not None:
        core.require(conflict[0]==args.successor_conflict_hash)
        core.require(replay_witness_row(args,checkpoint,conflict,store,expected,root/"conflict",
                                        quarantine=True,succession_hash=args.succession_hash)==expected)
    else:core.require(args.successor_conflict_hash==journal.ZERO)
    retained,actual_conflict,actual_boundary=successor_snapshot(args,checkpoint,store)
    core.require(retained==rows and actual_conflict==conflict and actual_boundary==boundary)
    return store


def export_successor_witness(args,checkpoint):
    rows,conflict,boundary=successor_snapshot(args,checkpoint,args.successor_witness)
    raw=core.json_bytes(successor_transport_index(args,checkpoint,rows,conflict,boundary[3]))
    core.require(len(raw)<=MAX_INDEX)
    with tempfile.TemporaryDirectory(prefix=".oci-successor-export-",dir=args.destination.parent) as directory:
        reconstruct_successor_history(args,checkpoint,rows,conflict,boundary[3],Path(directory))
        args.destination.mkdir(mode=0o700)
        try:
            for name,row in [("%04d"%i,row) for i,row in enumerate(rows,1)]+([("conflict",conflict)] if conflict is not None else []):
                folder=args.destination/name;folder.mkdir(mode=0o700)
                for file,data in zip(("observation.json","history.json","proof.json"),row[1:4]):
                    core.write_exclusive(folder/file,data)
            core.write_exclusive(args.destination/"index.json",raw)
        except BaseException:
            shutil.rmtree(args.destination);raise
    return {"transportHash":core.sha(raw),"successionHash":args.succession_hash,
            "witnessHead":args.successor_head_hash,"conflictHash":args.successor_conflict_hash,
            "verifiedObservationCount":len(rows),"witnessQuarantined":conflict is not None,
            "historicalProofsReverified":True,"writeAuthorityGranted":False}


def replay_successor_witness(args,checkpoint):
    raw=pin(core.read_regular(args.successor_transport/"index.json",MAX_INDEX),args.successor_transport_hash)
    index=core.parse_json(raw)
    parent=getattr(args,"predecessor",None)
    fields="version purpose checkpoint successionHash successionProofHash adjudicationHash predecessorTransportHash witnessHash conflictHash observations conflict"
    if parent is not None:fields+=" generation predecessorSuccessionHash"
    core.require(core.exact(index,fields)
                 and index["version"]==("1.0.0" if parent is None else "2.0.0") and index["purpose"]=="oci-successor-witness-transport"
                 and index["checkpoint"]==q.checkpoint_pin(checkpoint)
                 and index["successionHash"]==args.succession_hash and index["adjudicationHash"]==args.decision_hash
                 and index["predecessorTransportHash"]==args.transport_hash
                 and index["witnessHash"]==args.successor_head_hash and index["conflictHash"]==args.successor_conflict_hash
                 and core.digest(index["successionProofHash"]))
    if parent is not None:
        core.require(type(index["generation"]) is int and index["generation"]==succession_depth(args)
                     and index["predecessorSuccessionHash"]==parent.succession_hash)
    descriptors=index["observations"];core.require(type(descriptors) is list and 0<len(descriptors)<=1000)
    core.require((index["conflict"] is None)==(args.successor_conflict_hash==journal.ZERO))
    core.require_directory(args.successor_transport,{"index.json",*["%04d"%i for i in range(1,len(descriptors)+1)],
                                              *([] if index["conflict"] is None else ["conflict"])})
    def read(name,descriptor):
        core.require(type(descriptor) is list and len(descriptor)==3 and all(core.digest(x) for x in descriptor))
        folder=args.successor_transport/name;core.require_directory(folder,{"observation.json","history.json","proof.json"})
        data=[pin(core.read_regular(folder/file,limit),digest) for file,limit,digest in zip(
               ("observation.json","history.json","proof.json"),(core.MAX_CHECKPOINT,MAX_WITNESS_HISTORY,2*1024*1024),descriptor)]
        return (descriptor[0],*data,descriptor[2])
    rows=[];total=0
    for i,descriptor in enumerate(descriptors,1):
        row=read("%04d"%i,descriptor);total+=sum(len(x) for x in row[1:4]);core.require(total<=journal.MAX_DB);rows.append(row)
    conflict=read("conflict",index["conflict"]) if index["conflict"] is not None else None
    core.require(successor_transport_index(args,checkpoint,rows,conflict,index["successionProofHash"])==index)
    with tempfile.TemporaryDirectory(prefix=".oci-successor-replay-",dir=args.destination.parent) as directory:
        store=reconstruct_successor_history(args,checkpoint,rows,conflict,index["successionProofHash"],Path(directory))
        os.link(store,args.destination)
    return {"successionHash":args.succession_hash,"witnessHead":args.successor_head_hash,
            "conflictHash":args.successor_conflict_hash,"verifiedObservationCount":len(rows),
            "witnessQuarantined":conflict is not None,"historicalProofsReverified":True,
            "writeAuthorityGranted":False,"externalFreshnessVerified":False}


def load_recursive_chain(args,checkpoint,mode):
    """Explicit independently pinned local manifest; no implicit predecessor discovery."""
    core.require(mode in ("create","export","replay"))
    raw=pin(core.read_regular(args.chain,MAX_INDEX),args.chain_hash)
    manifest=core.parse_json(raw)
    core.require(core.exact(manifest,"version purpose checkpoint transport transport_hash expected_witness_hash expected_conflict_hash stages")
                 and manifest["version"]=="1.0.0" and manifest["purpose"]=="oci-recursive-witness-chain"
                 and manifest["checkpoint"]==q.checkpoint_pin(checkpoint))
    base=args.chain.parent.resolve(strict=True)
    def path(value):
        core.require(type(value) is str and 0<len(value)<=4096)
        relative=Path(value)
        core.require(not relative.is_absolute() and relative.parts and ".." not in relative.parts)
        target=base/relative
        core.require(target.resolve(strict=True)==target)
        return target
    root_pins={name:manifest[name] for name in ("transport_hash","expected_witness_hash","expected_conflict_hash")}
    core.require(all(core.digest(value) and value!=journal.ZERO for value in root_pins.values()))
    root_pins["transport"]=path(manifest["transport"])
    stages=manifest["stages"]
    core.require(type(stages) is list and 1<=len(stages)<=MAX_SUCCESSION_DEPTH)
    path_fields="decision adjudicator_policy adjudicator_public_keys succession genesis_observation genesis_governance_proof genesis_replica_public genesis_replica_signature".split()
    hash_fields="decision_hash adjudicator_policy_hash succession_hash genesis_observation_hash".split()
    signature_fields="adjudicator_signature succession_signature".split()
    parent=None;seen=set()
    for i,stage in enumerate(stages):
        terminal=i==len(stages)-1
        have_transport=not terminal or mode=="replay"
        have_head=have_transport or mode=="export"
        fields=path_fields+hash_fields+signature_fields+["mandate_ref"]
        if have_head:fields+=["successor_head_hash","successor_conflict_hash"]
        if have_transport:fields+=["successor_transport","successor_transport_hash"]
        core.require(core.exact(stage," ".join(fields)) and core.ref(stage["mandate_ref"]))
        values={name:path(stage[name]) for name in path_fields}
        for name in hash_fields:
            core.require(core.digest(stage[name]) and stage[name]!=journal.ZERO)
            values[name]=stage[name]
        core.require(values["succession_hash"] not in seen);seen.add(values["succession_hash"])
        for name in signature_fields:
            core.require(type(stage[name]) is list and 2<=len(stage[name])<=3)
            values[name]=[path(value) for value in stage[name]]
        if have_head:
            for name in ("successor_head_hash","successor_conflict_hash"):
                core.require(core.digest(stage[name]));values[name]=stage[name]
            core.require(values["successor_head_hash"]!=journal.ZERO)
            if not terminal:core.require(values["successor_conflict_hash"]!=journal.ZERO)
        if have_transport:
            core.require(core.digest(stage["successor_transport_hash"]) and stage["successor_transport_hash"]!=journal.ZERO)
            values.update(successor_transport=path(stage["successor_transport"]),
                          successor_transport_hash=stage["successor_transport_hash"])
        previous=root_pins if parent is None else {
            "transport":parent.successor_transport,"transport_hash":parent.successor_transport_hash,
            "expected_witness_hash":parent.successor_head_hash,"expected_conflict_hash":parent.successor_conflict_hash}
        parent=SimpleNamespace(**values,**previous,predecessor=parent,mandate_ref=stage["mandate_ref"],
                               destination=args.destination,evidence_vault=args.evidence_vault)
    core.require(succession_depth(parent)==len(stages))
    if mode=="export":parent.successor_witness=args.successor_witness
    return parent


def recursive_chain_operation(args,checkpoint,mode):
    terminal=load_recursive_chain(args,checkpoint,mode)
    result={"create":create_successor_witness,"export":export_successor_witness,
            "replay":replay_successor_witness}[mode](terminal,checkpoint)
    return {**result,"chainHash":args.chain_hash,"successorGeneration":succession_depth(terminal)}


def main():
    parser=argparse.ArgumentParser(description=__doc__);modes=parser.add_subparsers(dest="mode",required=True)
    for mode in ("export-exercises","replay-exercises","adopt-exercises","audit-historical-exercises","verify-archive-exercise","pack-segments","unpack-segments","capacity-report"):
        sub=modes.add_parser(mode);sub.add_argument("--checkpoint",required=True,type=Path);sub.add_argument("--destination",required=True,type=Path)
        if mode in ("export-exercises","replay-exercises","adopt-exercises","audit-historical-exercises","verify-archive-exercise","capacity-report"):
            sub.add_argument("--publication-store",required=True,type=Path)
            for name in ("publication-hash","signing-policy-hash"):sub.add_argument("--"+name,required=True)
        if mode in ("export-exercises","replay-exercises","adopt-exercises","audit-historical-exercises"):
            sub.add_argument("--exercise-hash",required=True);sub.add_argument("--epoch-hash");sub.add_argument("--epoch-genesis-hash")
        if mode in ("replay-exercises","adopt-exercises","unpack-segments"):
            sub.add_argument("--transport",type=Path,required=True);sub.add_argument("--transport-hash",required=True)
        if mode=="adopt-exercises":
            sub.add_argument("--previous-exercise-hash",required=True)
            sub.add_argument("--adoption",required=True,type=Path);sub.add_argument("--adoption-hash",required=True)
            sub.add_argument("--adoption-signature",required=True,type=Path,action="append")
        if mode=="pack-segments":sub.add_argument("--source",required=True,type=Path)
        if mode=="verify-archive-exercise":
            for name in ("archive","custody-record","restorations"):sub.add_argument("--"+name,type=Path,required=True)
            sub.add_argument("--custody-hash",required=True);sub.add_argument("--exercise-ref",required=True)
    for mode in ("verify-timestamp","verify-timestamped-signatures"):
        stamp=modes.add_parser(mode)
        for name in ("evidence","timestamp","tsa-ca"):
            stamp.add_argument("--"+name,type=Path,required=True);stamp.add_argument("--"+name+"-hash",required=True)
        if mode=="verify-timestamped-signatures":
            for name in ("checkpoint","signed-event","signing-policy","signing-public-keys"):
                stamp.add_argument("--"+name,type=Path,required=True)
            stamp.add_argument("--signature",type=Path,required=True,action="append")
    for mode in ("seal-epoch","open-epoch","open-current-epoch"):
        sub=modes.add_parser(mode)
        sub.add_argument("--checkpoint",required=True,type=Path);sub.add_argument("--destination",required=True,type=Path)
        for name in ("package-hash","transport-hash","grant-hash","revocation-hash","recipient-key","recipient-ref","purpose-ref"):
            sub.add_argument("--"+name,required=True)
        sub.add_argument("--previous-revocation-hash")
        if mode=="seal-epoch":
            for name in ("transport","grant","revocation","recipient-public-key"):
                sub.add_argument("--"+name,required=True,type=Path)
            sub.add_argument("--previous-revocation",type=Path)
            sub.add_argument("--grant-signature",required=True,type=Path,action="append")
            sub.add_argument("--revocation-signature",required=True,type=Path,action="append")
        else:
            sub.add_argument("--sealed",required=True,type=Path);sub.add_argument("--sealed-hash",required=True)
            sub.add_argument("--gpg-home",required=True,type=Path)
            if mode=="open-current-epoch":
                sub.add_argument("--current-revocation-hash",required=True)
                sub.add_argument("--revocation-updates",type=Path)
    for mode in ("rollover-epoch","replay-rollover-epoch"):
        sub=modes.add_parser(mode);sub.add_argument("--checkpoint",required=True,type=Path);sub.add_argument("--destination",required=True,type=Path)
        for name in ("previous-transport","previous-journal","rollover"):sub.add_argument("--"+name,required=True,type=Path)
        for name in ("previous-package-hash","previous-transport-hash","previous-journal-hash","rollover-hash","epoch-genesis-hash"):
            sub.add_argument("--"+name,required=True)
        sub.add_argument("--rollover-signature",required=True,type=Path,action="append")
        if mode=="rollover-epoch":sub.add_argument("--epoch-genesis",required=True,type=Path)
        else:
            sub.add_argument("--epoch-transport",required=True,type=Path)
            for name in ("epoch-index-hash","epoch-final-publication-hash","epoch-final-policy-hash"):
                sub.add_argument("--"+name,required=True)
    switch=modes.add_parser("switch-generation")
    switch.add_argument("--checkpoint",required=True,type=Path)
    for name in ("previous-journal","successor-journal","package","switch"):
        switch.add_argument("--"+name,required=True,type=Path)
    for name in ("package-hash","switch-hash"):switch.add_argument("--"+name,required=True)
    switch.add_argument("--switch-signature",required=True,type=Path,action="append")
    resolve=modes.add_parser("resolve-generation")
    resolve.add_argument("--checkpoint",required=True,type=Path)
    resolve.add_argument("--root-journal",required=True,type=Path)
    for name in ("root-epoch-hash","root-genesis-hash","epoch-hash","epoch-genesis-hash","publication-hash","signing-policy-hash","switch-hash"):
        resolve.add_argument("--"+name,required=True)
    for mode in ("export-generation-route","verify-generation-route"):
        sub=modes.add_parser(mode)
        sub.add_argument("--checkpoint",required=True,type=Path)
        sub.add_argument("--package",required=True,type=Path);sub.add_argument("--destination",required=True,type=Path)
        for name in ("package-hash","root-epoch-hash","root-genesis-hash","epoch-hash","epoch-genesis-hash",
                     "publication-hash","signing-policy-hash","switch-hash"):sub.add_argument("--"+name,required=True)
        if mode=="export-generation-route":sub.add_argument("--root-journal",required=True,type=Path)
        else:
            sub.add_argument("--route",required=True,type=Path);sub.add_argument("--route-hash",required=True)
    for mode in ("prepare-auxiliary-inventory","audit-auxiliary-registers"):
        sub=modes.add_parser(mode)
        for name in ("checkpoint","publication-store","destination"):sub.add_argument("--"+name,type=Path,required=True)
        for name in ("publication-hash","signing-policy-hash"):sub.add_argument("--"+name,required=True)
        sub.add_argument("--epoch-hash");sub.add_argument("--epoch-genesis-hash")
        if mode=="audit-auxiliary-registers":sub.add_argument("--inventory-hash",required=True)
    init=modes.add_parser("init-replica-witness")
    init.add_argument("--checkpoint",required=True,type=Path);init.add_argument("--witness",required=True,type=Path)
    for mode in ("admit-replica-observation","compare-replica-observation","quarantine-replica-conflict"):
        sub=modes.add_parser(mode)
        sub.add_argument("--checkpoint",required=True,type=Path)
        for name in ("witness","package","route","observation","governance-proof","replica-public","replica-signature"):
            sub.add_argument("--"+name,required=True,type=Path)
        for name in ("package-hash","route-hash","root-epoch-hash","root-genesis-hash","epoch-hash","epoch-genesis-hash",
                     "publication-hash","signing-policy-hash","switch-hash","observation-hash","expected-witness-hash"):
            sub.add_argument("--"+name,required=True)
        sub.add_argument("--expected-succession-hash",default=journal.ZERO)
    for mode in ("export-replica-witness","replay-replica-witness"):
        sub=modes.add_parser(mode)
        for name in ("checkpoint","evidence-vault","destination"):sub.add_argument("--"+name,required=True,type=Path)
        for name in ("expected-witness-hash","expected-conflict-hash"):sub.add_argument("--"+name,required=True)
        if mode=="export-replica-witness":sub.add_argument("--witness",required=True,type=Path)
        else:
            sub.add_argument("--transport",required=True,type=Path);sub.add_argument("--transport-hash",required=True)
    for mode in ("adjudicate-replica-conflict","create-successor-witness","export-successor-witness","replay-successor-witness","adjudicate-successor-conflict","constitutional-reconvergence","create-reconverged-epoch","exercise-reconverged-recovery","review-reconverged-recovery","export-reconverged-recovery"):
        adjudicate=modes.add_parser(mode)
        for name in ("checkpoint","evidence-vault","transport","decision","adjudicator-policy","adjudicator-public-keys","destination"):
            adjudicate.add_argument("--"+name,required=True,type=Path)
        for name in ("expected-witness-hash","expected-conflict-hash","transport-hash","decision-hash","adjudicator-policy-hash","mandate-ref"):
            adjudicate.add_argument("--"+name,required=True)
        adjudicate.add_argument("--adjudicator-signature",required=True,type=Path,action="append")
        if mode not in ("adjudicate-replica-conflict","constitutional-reconvergence","create-reconverged-epoch","exercise-reconverged-recovery","review-reconverged-recovery","export-reconverged-recovery"):
            for name in ("succession","genesis-observation","genesis-governance-proof","genesis-replica-public","genesis-replica-signature"):
                adjudicate.add_argument("--"+name,required=True,type=Path)
            for name in ("succession-hash","genesis-observation-hash"):adjudicate.add_argument("--"+name,required=True)
            adjudicate.add_argument("--succession-signature",required=True,type=Path,action="append")
        if mode in ("export-successor-witness","replay-successor-witness","adjudicate-successor-conflict"):
            for name in ("successor-head-hash","successor-conflict-hash"):adjudicate.add_argument("--"+name,required=True)
            if mode=="export-successor-witness":adjudicate.add_argument("--successor-witness",required=True,type=Path)
            else:
                adjudicate.add_argument("--successor-transport",required=True,type=Path)
                adjudicate.add_argument("--successor-transport-hash",required=True)
        if mode=="adjudicate-successor-conflict":
            for name in ("next-decision","next-adjudicator-policy","next-adjudicator-public-keys"):
                adjudicate.add_argument("--"+name,required=True,type=Path)
            for name in ("next-decision-hash","next-adjudicator-policy-hash","next-mandate-ref"):
                adjudicate.add_argument("--"+name,required=True)
            adjudicate.add_argument("--next-adjudicator-signature",required=True,type=Path,action="append")
        if mode in ("constitutional-reconvergence","create-reconverged-epoch","exercise-reconverged-recovery","review-reconverged-recovery","export-reconverged-recovery"):
            adjudicate.add_argument("--predecessor-chain",type=Path)
            adjudicate.add_argument("--predecessor-chain-pin")
            for name in ("charter","incoming-policy","incoming-public-keys","left-registry","left-registry-proof","right-registry","right-registry-proof"):
                adjudicate.add_argument("--"+name,required=True,type=Path)
            for name in ("charter-hash","incoming-policy-hash","left-registry-hash","right-registry-hash"):
                adjudicate.add_argument("--"+name,required=True)
            for name in ("charter-panel-signature","charter-incoming-signature"):
                adjudicate.add_argument("--"+name,required=True,type=Path,action="append")
        if mode in ("create-reconverged-epoch","exercise-reconverged-recovery","review-reconverged-recovery","export-reconverged-recovery"):
            for name in ("epoch-boundary","epoch-genesis"):adjudicate.add_argument("--"+name,required=True,type=Path)
            for name in ("epoch-boundary-hash","epoch-genesis-hash"):adjudicate.add_argument("--"+name,required=True)
            for name in ("epoch-panel-signature","epoch-incoming-signature"):adjudicate.add_argument("--"+name,required=True,type=Path,action="append")
        if mode in ("exercise-reconverged-recovery","review-reconverged-recovery","export-reconverged-recovery"):
            adjudicate.add_argument("--archive",required=True,type=Path)
            adjudicate.add_argument("--recovery-home",required=True,type=Path,action="append",
                                    help="Three local GnuPG homes in sorted catalog-key order")
            for name in ("exercise-id","exercise-ref"):adjudicate.add_argument("--"+name,required=True)
        if mode in ("review-reconverged-recovery","export-reconverged-recovery"):
            adjudicate.add_argument("--exercise-report",required=True,type=Path)
            adjudicate.add_argument("--exercise-report-hash",required=True)
            for name in ("exercise-panel-signature","exercise-incoming-signature"):
                adjudicate.add_argument("--"+name,required=True,type=Path,action="append")
    portable=modes.add_parser("replay-reconverged-recovery")
    for name in ("checkpoint","recovery-package","expected-pins","destination"):
        portable.add_argument("--"+name,required=True,type=Path)
    for name in ("recovery-package-hash","expected-pins-hash"):portable.add_argument("--"+name,required=True)
    portable.add_argument("--recovery-home",required=True,type=Path,action="append")
    for mode in ("create-recursive-successor","export-recursive-successor","replay-recursive-successor"):
        sub=modes.add_parser(mode)
        for name in ("checkpoint","evidence-vault","chain","destination"):
            sub.add_argument("--"+name,required=True,type=Path)
        sub.add_argument("--chain-hash",required=True)
        if mode=="export-recursive-successor":sub.add_argument("--successor-witness",required=True,type=Path)
    args=parser.parse_args();os.umask(0o077)
    try:
        if args.mode=="verify-timestamp":print(core.json_bytes({"verifiedTimestampUnix":timestamp_verify(args),"historicalKeyValidityProven":False}).decode())
        else:
            checkpoint=core.load(args.checkpoint,core.MAX_CHECKPOINT)
            result={"verify-timestamped-signatures":verify_timestamped_signatures,"export-exercises":export_exercises,"replay-exercises":replay_exercises,"verify-archive-exercise":verify_archive_exercise,
                    "pack-segments":pack_segments,"unpack-segments":unpack_segments,"seal-epoch":seal_epoch,"open-epoch":open_epoch,"open-current-epoch":open_epoch,"adopt-exercises":adopt_exercises,"capacity-report":capacity_report,"rollover-epoch":rollover_epoch,
                    "replay-rollover-epoch":lambda a,c:rollover_epoch(a,c,replay=True),
                    "switch-generation":switch_generation,"resolve-generation":resolve_generation,
                    "audit-historical-exercises":audit_historical_exercises,"export-generation-route":export_generation_route,
                    "verify-generation-route":verify_generation_route,"prepare-auxiliary-inventory":prepare_auxiliary_inventory,
                    "audit-auxiliary-registers":audit_auxiliary_registers,"init-replica-witness":init_replica_witness,
                    "admit-replica-observation":replica_observation,
                    "compare-replica-observation":lambda a,c:replica_observation(a,c,commit=False),
                    "quarantine-replica-conflict":lambda a,c:replica_observation(a,c,quarantine=True),
                    "export-replica-witness":export_replica_witness,"replay-replica-witness":replay_replica_witness,
                    "adjudicate-replica-conflict":adjudicate_replica_conflict,"create-successor-witness":create_successor_witness,
                    "export-successor-witness":export_successor_witness,"replay-successor-witness":replay_successor_witness,
                    "adjudicate-successor-conflict":adjudicate_successor_conflict,"constitutional-reconvergence":constitutional_reconvergence,"create-reconverged-epoch":create_reconverged_epoch,
                    "exercise-reconverged-recovery":reconverged_recovery_exercise,
                    "review-reconverged-recovery":lambda a,c:reconverged_recovery_exercise(a,c,review=True),
                    "export-reconverged-recovery":export_reconverged_recovery,
                    "replay-reconverged-recovery":replay_reconverged_recovery,
                    "create-recursive-successor":lambda a,c:recursive_chain_operation(a,c,"create"),
                    "export-recursive-successor":lambda a,c:recursive_chain_operation(a,c,"export"),
                    "replay-recursive-successor":lambda a,c:recursive_chain_operation(a,c,"replay")}[args.mode](args,checkpoint)
            if args.mode in ("capacity-report","audit-historical-exercises"):core.write_exclusive(args.destination,core.json_bytes(result))
            print(core.json_bytes({"candidateResult":result,"externalAuthorityActivated":False}).decode())
        return 0
    except (OSError,ValueError,TypeError,KeyError,RecursionError,sqlite3.Error,subprocess.TimeoutExpired):
        print("Closeout operation refused or incomplete. No acceptance claimed.",file=sys.stderr);return 1


if __name__=="__main__":sys.exit(main())
