"""Institution-owned local custody publication journal; trusted local filesystem only."""
import base64
import importlib.util
import json
import re
import os
from pathlib import Path
import sqlite3
import stat

# Load the reviewed sibling even when the CLI runs in isolated mode.
_identity_spec=importlib.util.spec_from_file_location("oci_epoch_identities",Path(__file__).resolve().with_name("custody_signatures.py"))
_identity=importlib.util.module_from_spec(_identity_spec);_identity_spec.loader.exec_module(_identity)

ZERO = "0"*64
MAX_EVENTS = 1000
MAX_DB = 128 * 1024 * 1024
MAX_EVIDENCE = 96 * 1024 * 1024
EVIDENCE_DDL = (
    'CREATE TABLE IF NOT EXISTS publication_evidence (digest TEXT PRIMARY KEY, evidence BLOB NOT NULL, evidence_hash TEXT NOT NULL)',
    "CREATE TRIGGER IF NOT EXISTS evidence_no_update BEFORE UPDATE ON publication_evidence BEGIN SELECT RAISE(ABORT,'immutable evidence'); END",
    "CREATE TRIGGER IF NOT EXISTS evidence_no_delete BEFORE DELETE ON publication_evidence BEGIN SELECT RAISE(ABORT,'immutable evidence'); END",
)
SCHEMA = """
CREATE TABLE publications (
 sequence INTEGER PRIMARY KEY CHECK(sequence BETWEEN 1 AND 1000),
 digest TEXT NOT NULL UNIQUE,
 raw BLOB NOT NULL,
 inventory TEXT NOT NULL
);
CREATE TRIGGER publications_no_update BEFORE UPDATE ON publications
BEGIN SELECT RAISE(ABORT,'immutable publication'); END;
CREATE TRIGGER publications_no_delete BEFORE DELETE ON publications
BEGIN SELECT RAISE(ABORT,'immutable publication'); END;
"""


def initialize(core, path):
    # Exclusive creation; no existing store is modified or replaced.
    fd=os.open(path,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
    os.close(fd)
    conn=sqlite3.connect(path)
    try:
        conn.execute("PRAGMA journal_mode=DELETE")
        conn.execute("PRAGMA synchronous=FULL")
        conn.executescript(SCHEMA)
        for statement in EVIDENCE_DDL:conn.execute(statement)
        conn.commit()
    finally:
        conn.close()


def connect(core,path):
    meta=path.lstat()
    core.require(stat.S_ISREG(meta.st_mode) and 0<meta.st_size<=MAX_DB)
    conn=sqlite3.connect(path.resolve().as_uri()+"?mode=rw",uri=True,timeout=10,isolation_level=None)
    conn.execute("PRAGMA synchronous=FULL")
    return conn


def validate(core,raw,digest,checkpoint,policy,inventory,commitment):
    core.require(type(raw) is bytes and 0<len(raw)<=core.MAX_CHECKPOINT and core.sha(raw)==digest)
    record=core.parse_json(raw)
    fields="version purpose checkpoint signingPolicyHash custodyHead historyHash resolutionHash authorityRef sequence previousPublicationHash"
    if type(record) is dict and record.get("version") in ("3.0.0","5.0.0"):
        fields+=" previousSigningPolicyHash"
        core.require(core.digest(record.get("previousSigningPolicyHash"))
                     and record["previousSigningPolicyHash"]!=record.get("signingPolicyHash"))
    if type(record) is dict and record.get("version")=="4.0.0":
        fields+=" emergencySigningPolicyHash successorSigningPolicyHash mandateRef trigger"
        core.require(core.digest(record.get("emergencySigningPolicyHash"))
                     and core.digest(record.get("successorSigningPolicyHash"))
                     and len({record["emergencySigningPolicyHash"],record["successorSigningPolicyHash"],record.get("signingPolicyHash")})==3
                     and core.ref(record.get("mandateRef")) and record.get("trigger")=="permanent_quorum_loss")
    if type(record) is dict and record.get("version")=="5.0.0":
        fields+=" emergencySigningPolicyHash mandatePublicationHash trigger triggerEvidenceRef"
        core.require(core.digest(record.get("emergencySigningPolicyHash"))
                     and core.digest(record.get("mandatePublicationHash"))
                     and record["mandatePublicationHash"]==record.get("previousPublicationHash")
                     and len({record["emergencySigningPolicyHash"],record["previousSigningPolicyHash"],record.get("signingPolicyHash")})==3
                     and record.get("trigger")=="permanent_quorum_loss" and core.ref(record.get("triggerEvidenceRef")))
    if type(record) is dict and record.get("version") in ("6.0.0","7.0.0","8.0.0"):
        if record["version"]=="6.0.0":
            fields+=" emergencySigningPolicyHash successorSigningPolicyHash mandateRef trigger previousStandingMandateHash expiresAtSequence"
            core.require(core.digest(record.get("emergencySigningPolicyHash"))
                         and core.digest(record.get("successorSigningPolicyHash"))
                         and core.digest(record.get("signingPolicyHash"))
                         and len({record["emergencySigningPolicyHash"],record["successorSigningPolicyHash"],record["signingPolicyHash"]})==3
                         and core.ref(record.get("mandateRef")) and record.get("trigger")=="permanent_quorum_loss"
                         and (record.get("previousStandingMandateHash") is None or core.digest(record["previousStandingMandateHash"]))
                         and type(record.get("sequence")) is int and type(record.get("expiresAtSequence")) is int
                         and record["sequence"]<record["expiresAtSequence"]<=min(1000,record["sequence"]+32))
        elif record["version"]=="7.0.0":
            fields+=" standingMandateHash mandateAction actionEvidenceRef"
            core.require(core.digest(record.get("standingMandateHash"))
                         and record.get("mandateAction") in ("suspend","revoke")
                         and core.ref(record.get("actionEvidenceRef")))
        elif record["version"]=="8.0.0":
            fields+=" previousSigningPolicyHash emergencySigningPolicyHash mandatePublicationHash trigger triggerEvidenceRef"
            core.require(core.digest(record.get("previousSigningPolicyHash"))
                         and core.digest(record.get("emergencySigningPolicyHash"))
                         and core.digest(record.get("mandatePublicationHash"))
                         and core.digest(record.get("signingPolicyHash"))
                         and len({record["emergencySigningPolicyHash"],record["previousSigningPolicyHash"],record["signingPolicyHash"]})==3
                         and record.get("trigger")=="permanent_quorum_loss"
                         and core.ref(record.get("triggerEvidenceRef")))
    core.require(core.exact(record,fields)
                 and record["version"] in ("2.0.0","3.0.0","4.0.0","5.0.0","6.0.0","7.0.0","8.0.0") and record["purpose"]=="oci-custody-publication"
                 and record["checkpoint"]==checkpoint and record["signingPolicyHash"]==policy
                 and core.digest(policy) and core.digest(record["custodyHead"])
                 and core.digest(record["historyHash"]) and core.ref(record["authorityRef"])
                 and (record["resolutionHash"] is None or core.digest(record["resolutionHash"]))
                 and type(record["sequence"]) is int and 1<=record["sequence"]<=MAX_EVENTS
                 and core.digest(record["previousPublicationHash"]))
    core.require(type(inventory) is list and 0<len(inventory)<=1000
                 and all(core.digest(x) for x in inventory)
                 and inventory==sorted(set(inventory)) and record["custodyHead"] in inventory
                 and commitment(inventory)==record["historyHash"])
    return record


def same_state(core,record,inventory,last):
    core.require(last["record"] is not None
                 and record["custodyHead"]==last["record"]["custodyHead"]
                 and record["resolutionHash"]==last["record"]["resolutionHash"]
                 and inventory==last["inventory"])


def check_emergency_event(core,record,inventory,last):
    same_state(core,record,inventory,last)
    if record["version"]=="4.0.0":
        core.require(record["signingPolicyHash"]==last["policy"]
                     and record["successorSigningPolicyHash"] not in last["priorPolicies"]
                     and record["emergencySigningPolicyHash"] not in last["priorPolicies"])
    else:
        prior=last["record"]
        core.require(prior["version"]=="4.0.0"
                     and record["previousSigningPolicyHash"]==last["policy"]
                     and record["mandatePublicationHash"]==last["digest"]
                     and record["emergencySigningPolicyHash"]==prior["emergencySigningPolicyHash"]
                     and record["signingPolicyHash"]==prior["successorSigningPolicyHash"]
                     and record["signingPolicyHash"] not in last["priorPolicies"]
                     and record["trigger"]==prior["trigger"])



def standing_status(standing,sequence):
    if standing is None:
        return "absent"
    if standing["status"]=="revoked":
        return "revoked"
    if sequence>standing["record"]["expiresAtSequence"]:
        return "expired"
    return standing["status"]


def next_standing(core,record,inventory,last,digest):
    """Deterministic replay of the independently signed mandate lifecycle."""
    standing=last["standing"]
    version=record["version"]
    if version in ("3.0.0","5.0.0"):
        return None
    if version=="4.0.0":
        core.require(standing_status(standing,record["sequence"]) in ("absent","expired","revoked"))
        return None
    if version not in ("6.0.0","7.0.0","8.0.0"):
        return standing
    same_state(core,record,inventory,last)
    if version=="6.0.0":
        core.require(record["signingPolicyHash"]==last["policy"]
                     and record["previousStandingMandateHash"]==(standing["digest"] if standing else None)
                     and record["emergencySigningPolicyHash"] not in last["priorPolicies"]
                     and record["successorSigningPolicyHash"] not in last["priorPolicies"])
        return {"digest":digest,"record":record,"status":"active"}
    core.require(standing is not None)
    status=standing_status(standing,record["sequence"])
    mandate=standing["record"]
    if version=="7.0.0":
        core.require(record["signingPolicyHash"]==last["policy"]
                     and record["standingMandateHash"]==standing["digest"]
                     and (status=="active" or (status=="suspended" and record["mandateAction"]=="revoke")))
        return {**standing,"status":"suspended" if record["mandateAction"]=="suspend" else "revoked"}
    core.require(status=="active"
                 and record["previousSigningPolicyHash"]==last["policy"]==mandate["signingPolicyHash"]
                 and record["mandatePublicationHash"]==standing["digest"]
                 and record["emergencySigningPolicyHash"]==mandate["emergencySigningPolicyHash"]
                 and record["signingPolicyHash"]==mandate["successorSigningPolicyHash"]
                 and record["signingPolicyHash"] not in last["priorPolicies"]
                 and record["trigger"]==mandate["trigger"])
    return None


EPOCH_MARKER="oci-epoch:"
STAGED_EPOCH_PURPOSE="oci-witness-reconverged-epoch-genesis"
EPOCH_DDL=(
    "CREATE TABLE authority_epoch (singleton INTEGER PRIMARY KEY CHECK(singleton=1), charter BLOB NOT NULL, charter_hash TEXT NOT NULL, genesis_hash TEXT NOT NULL)",
    "CREATE TRIGGER epoch_no_update BEFORE UPDATE ON authority_epoch BEGIN SELECT RAISE(ABORT,'immutable epoch'); END",
    "CREATE TRIGGER epoch_no_delete BEFORE DELETE ON authority_epoch BEGIN SELECT RAISE(ABORT,'immutable epoch'); END",
)


def initialize_epoch(core,path,charter,convergence_hash,genesis_hash):
    """Internal staged creation after independent verification of the fork."""
    core.require(type(charter) is bytes and len(charter)<=core.MAX_CHECKPOINT
                 and core.sha(charter)==convergence_hash and core.digest(genesis_hash))
    initialize(core,path)
    conn=connect(core,path)
    try:
        conn.execute("BEGIN IMMEDIATE")
        for statement in EPOCH_DDL:conn.execute(statement)
        conn.execute("INSERT INTO authority_epoch VALUES(1,?,?,?)",(charter,convergence_hash,genesis_hash))
        if core.parse_json(charter).get("purpose")==STAGED_EPOCH_PURPOSE:
            conn.execute("CREATE TRIGGER staged_epoch_no_second_publication BEFORE INSERT ON publications WHEN EXISTS (SELECT 1 FROM publications) BEGIN SELECT RAISE(ABORT,'staged genesis only'); END")
        conn.commit()
    finally:
        conn.close()


def epoch_boundary(core,conn,checkpoint):
    if conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='authority_epoch'").fetchone() is None:
        return None
    rows=conn.execute("SELECT singleton,charter,charter_hash,genesis_hash FROM authority_epoch").fetchall()
    core.require(len(rows)==1)
    singleton,raw,digest,genesis=rows[0]
    core.require(singleton==1 and type(raw) is bytes and len(raw)<=core.MAX_CHECKPOINT
                 and core.sha(raw)==digest and core.digest(genesis))
    charter=core.parse_json(raw)
    core.require(type(charter) is dict and charter.get("purpose") in ("oci-post-fork-convergence","oci-storage-generation-rollover",STAGED_EPOCH_PURPOSE)
                 and charter.get("version") in ("1.0.0","2.0.0") and charter.get("checkpoint")==checkpoint
                 and charter.get("mandatesDisposition")=="invalidate-all-prior"
                 and charter.get("releaseDisposition")=="invalidate-all-prior"
                 and core.digest(charter.get("newSigningPolicyHash"))
                 and core.digest(charter.get("custodyHead")) and core.digest(charter.get("historyHash"))
                 and "resolutionHash" in charter)
    if charter["purpose"]=="oci-storage-generation-rollover":
        core.require(charter["version"]=="2.0.0"
                     and all(core.digest(charter.get(field)) for field in ("previousEpochHash","previousPublicationHash",
                              "previousGenesisHash","previousPackageHash","previousTransportHash","previousJournalHash"))
                     and charter.get("exerciseDisposition")=="invalidate-all-prior"
                     and core.ref(charter.get("authorityRef")))
    if charter["purpose"]==STAGED_EPOCH_PURPOSE:
        core.require(charter["version"]=="2.0.0" and core.digest(charter.get("reconvergenceHash"))
                     and charter.get("scope")=="staged-genesis-only"
                     and charter.get("exerciseDisposition")=="invalidate-all-prior"
                     and charter.get("replicaDisposition")=="invalidate-all-prior"
                     and core.ref(charter.get("authorityRef")))
    for field in ("retiredSigningKeys","retiredRecoveryKeys"):
        keys=charter.get(field)
        core.require(type(keys) is list and len(keys)<=12000
                     and all(type(x) is str and re.fullmatch(r"[0-9A-F]{40}",x) for x in keys)
                     and keys==sorted(set(keys)))
    identities=()
    if charter["version"]=="2.0.0":
        rows=charter.get("keyIdentities")
        core.require(type(rows) is list and 0<len(rows)<=12000)
        for row in rows:
            core.require(type(row) is list and len(row)==3 and all(type(x) is str and re.fullmatch(r"[0-9A-F]{40}",x) for x in row))
        identities=_identity.merge_identities(core,rows)
        core.require(rows==[list(row) for row in identities])
    return {"charter":charter,"hash":digest,"genesis":genesis,"identities":identities}


def check_epoch_event(core,epoch,record,digest,inventory,previous_inventory,evidence,last):
    marked=record["authorityRef"].startswith(EPOCH_MARKER)
    if epoch is None:
        core.require(not marked)
        return
    charter=epoch["charter"]
    if charter["purpose"]==STAGED_EPOCH_PURPOSE:core.require(record["sequence"]==1)
    if record["sequence"]==1:
        core.require(marked and record["authorityRef"]==EPOCH_MARKER+epoch["hash"]
                     and digest==epoch["genesis"] and record["version"]=="2.0.0"
                     and record["signingPolicyHash"]==charter["newSigningPolicyHash"]
                     and all(record[field]==charter[field] for field in ("custodyHead","historyHash","resolutionHash")))
    else:
        core.require(not marked)
    # All epoch publications require the exact previously verified evidence,
    # even on structural journal replay. Retirement cannot be bypassed by
    # issuing another policy hash or by choosing a different custody head.
    core.require(type(evidence) is bytes and 0<len(evidence)<=MAX_EVIDENCE)
    files=core.parse_json(evidence)
    core.require(type(files) is dict)
    prior=last.get("epochKeys")
    core.require((prior is None)==(record["sequence"]==1))
    retired=set(charter["retiredSigningKeys"])|set(charter["retiredRecoveryKeys"]) if prior is None else set(prior["retired"])
    active=set() if prior is None else set(prior["active"])
    reserved={} if prior is None else {role:set(keys) for role,keys in prior["reserved"].items()}
    blocked=set(retired)
    roles={"current":record["signingPolicyHash"]}
    version=record["version"]
    if version=="3.0.0":roles["previous"]=record["previousSigningPolicyHash"]
    if version in ("4.0.0","5.0.0","6.0.0","8.0.0"):roles["emergency"]=record["emergencySigningPolicyHash"]
    if version in ("4.0.0","6.0.0"):roles["successor"]=record["successorSigningPolicyHash"]
    def decode(name,limit):
        encoded=files.get(name)
        core.require(type(encoded) is str and len(encoded)<=4*((limit+2)//3))
        raw=base64.b64decode(encoded,validate=True)
        core.require(len(raw)<=limit)
        return raw
    core.require(core.sha(decode("publication.json",core.MAX_CHECKPOINT))==digest)
    role_keys={}
    identities=epoch["identities"] if prior is None else prior["identities"]
    for role,expected in roles.items():
        raw=decode(role+"/policy.json",core.MAX_CHECKPOINT)
        core.require(core.sha(raw)==expected)
        policy=core.parse_json(raw)
        keys=policy.get("signers") if type(policy) is dict else None
        core.require(type(keys) is list and len(keys)==3
                     and all(type(x) is str and re.fullmatch(r"[0-9A-F]{40}",x) for x in keys)
                     and len(set(keys))==3 and not set(keys).intersection(blocked))
        public=decode(role+"/public.gpg",_identity.MAX_KEYRING)
        core.require(core.sha(public)==policy.get("publicKeysHash"))
        identities=_identity.merge_identities(core,identities,_identity.public_identities(core,public))
        _identity.identity_owners(core,identities,keys,require_primary=True)
        role_keys[role]=set(keys)
    _identity.require_separate_identities(core,identities,set().union(*role_keys.values()),blocked)
    current=role_keys["current"]
    # Reserve emergency and successor fingerprints only for the exact
    # registered mandate. Once abandoned, expired, revoked or consumed,
    # unused fingerprints are retired; a new policy hash cannot reuse them.
    old_reservations=set().union(*reserved.values()) if reserved else set()
    activating=version in ("5.0.0","8.0.0")
    if activating:
        core.require(set(reserved)=={"emergency","successor"}
                     and role_keys["emergency"]==reserved["emergency"]
                     and current==reserved["successor"])
        retired.update(active-current)
        retired.update(old_reservations-current)
        reserved={}
    else:
        core.require(not current.intersection(old_reservations))
        if prior is not None:
            if version=="3.0.0":
                core.require(role_keys["previous"]==active)
                retired.update(active-current)
            else:
                core.require(current==active)
        keep=bool(reserved) and last["record"]["version"]!="4.0.0" and version not in ("3.0.0","4.0.0","6.0.0") and standing_status(last["standing"],record["sequence"]) in ("active","suspended")
        if version=="7.0.0" and record["mandateAction"]=="revoke":keep=False
        if not keep:
            retired.update(old_reservations);reserved={}
        if version in ("4.0.0","6.0.0"):
            new_reserved={role:role_keys[role] for role in ("emergency","successor")}
            combined=set().union(*new_reserved.values())
            core.require(not combined.intersection(retired|current) and len(combined)==6)
            reserved=new_reserved
    core.require(not current.intersection(retired))
    reserved_keys=set().union(*reserved.values()) if reserved else set()
    # Prior/next governance roles cannot be moved into recovery custody.
    # On a transition the prior active keys remain forbidden even before
    # their retirement is accumulated.
    recovery_blocked=blocked|retired|active|current|old_reservations|reserved_keys
    names={name for name in files if name.startswith("history/")}
    core.require(names=={"history/"+item+".json" for item in inventory})
    check=set(inventory)-set(previous_inventory)
    # Initial custody history may legitimately retain historical retired
    # fingerprints. Only its selected active head is checked at genesis.
    if record["sequence"]==1:check=set()
    check.add(record["custodyHead"])
    # Accumulate custody retirements from the entire pinned inventory,
    # including rejected branches; do not allow them into new signing roles.
    custody_retired=set();recovery_keys=set()
    for item in inventory:
        raw=decode("history/"+item+".json",256*1024)
        core.require(core.sha(raw)==item)
        custody=core.parse_json(raw)
        keys=custody.get("retiredKeys") if type(custody) is dict else None
        core.require(type(keys) is list and all(type(x) is str and re.fullmatch(r"[0-9A-F]{40}",x) for x in keys))
        custody_retired.update(keys)
        recovery_keys.update(custody["keys"]+keys)
        identities=_identity.merge_identities(core,identities,_identity.recovery_identities(core,custody))
        if charter["version"]=="2.0.0" and item not in previous_inventory and record["sequence"]>1:
            core.require(custody["version"]=="2.0.0")
    if charter["version"]=="2.0.0":
        core.require(recovery_keys.issubset({finger for _,finger,_ in identities}))
    _identity.require_separate_identities(core,identities,set().union(*role_keys.values()),recovery_keys)
    core.require(not (current|reserved_keys).intersection(custody_retired))
    for item in check:
        raw=decode("history/"+item+".json",256*1024)
        core.require(core.sha(raw)==item)
        custody=core.parse_json(raw)
        keys=custody.get("keys") if type(custody) is dict else None
        core.require(type(keys) is list and len(keys)==3
                     and all(type(x) is str and re.fullmatch(r"[0-9A-F]{40}",x) for x in keys)
                     and not set(keys).intersection(recovery_blocked))
        _identity.require_separate_identities(core,identities,keys,recovery_blocked)
        if item==record["custodyHead"]:
            core.require(not set(keys).intersection(custody_retired))
            _identity.require_separate_identities(core,identities,keys,custody_retired)
    retired.update(custody_retired)
    _identity.require_separate_identities(core,identities,current|reserved_keys,retired)
    return {"active":current,"reserved":reserved,"retired":retired,"identities":identities}


GENERATION_DDL=(
    "CREATE TABLE generation_successor (singleton INTEGER PRIMARY KEY CHECK(singleton=1), digest TEXT NOT NULL, raw BLOB NOT NULL, proof BLOB NOT NULL, proof_hash TEXT NOT NULL)",
    "CREATE TRIGGER generation_no_update BEFORE UPDATE ON generation_successor BEGIN SELECT RAISE(ABORT,'immutable generation successor'); END",
    "CREATE TRIGGER generation_no_delete BEFORE DELETE ON generation_successor BEGIN SELECT RAISE(ABORT,'immutable generation successor'); END",
)


def generation_successor(core,conn):
    if conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='generation_successor'").fetchone() is None:
        return None
    rows=conn.execute("SELECT singleton,digest,raw,proof,proof_hash FROM generation_successor").fetchall()
    core.require(len(rows)==1)
    singleton,digest,raw,proof,proof_hash=rows[0]
    core.require(singleton==1 and core.digest(digest) and type(raw) is bytes and 0<len(raw)<=core.MAX_CHECKPOINT
                 and core.sha(raw)==digest and type(proof) is bytes and 0<len(proof)<=1024*1024 and core.sha(proof)==proof_hash)
    return digest,raw,proof


def require_operational(core,conn,allow_staged_genesis=False):
    core.require(generation_successor(core,conn) is None)
    if conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='authority_epoch'").fetchone() is not None:
        rows=conn.execute("SELECT charter,charter_hash FROM authority_epoch").fetchall()
        core.require(len(rows)==1 and core.sha(rows[0][0])==rows[0][1])
        if core.parse_json(rows[0][0]).get("purpose")==STAGED_EPOCH_PURPOSE:
            core.require(allow_staged_genesis and conn.execute("SELECT COUNT(*) FROM publications").fetchone()[0]==0)


def inspect_operational(core,path,expected,checkpoint,policy,commitment):
    conn=connect(core,path)
    try:
        conn.execute("PRAGMA query_only=ON");conn.execute("BEGIN")
        require_operational(core,conn)
        state=read_current(core,conn,expected,checkpoint,policy,commitment)
        conn.commit()
        return state
    finally:conn.close()


def read_current(core,conn,expected,checkpoint,policy,commitment):
    core.require(core.digest(expected))
    epoch=epoch_boundary(core,conn,checkpoint)
    last={"sequence":0,"digest":ZERO,"record":None,"inventory":[],"policy":None,"priorPolicies":set(),"standing":None}
    for sequence,digest,raw,serialized in conn.execute("SELECT sequence,digest,raw,inventory FROM publications ORDER BY sequence"):
        core.require(sequence==last["sequence"]+1 and sequence<=MAX_EVENTS
                     and type(serialized) is str and len(serialized)<=70000)
        inventory=core.parse_json(serialized.encode("ascii"))
        parsed=core.parse_json(raw)
        core.require(type(parsed) is dict and core.digest(parsed.get("signingPolicyHash")))
        record=validate(core,raw,digest,checkpoint,parsed["signingPolicyHash"],inventory,commitment)
        core.require(record["sequence"]==sequence and record["previousPublicationHash"]==last["digest"])
        core.require(set(last["inventory"]).issubset(inventory))
        evidence=None
        if epoch is not None:
            row=conn.execute("SELECT evidence,evidence_hash FROM publication_evidence WHERE digest=?",(digest,)).fetchone()
            core.require(row is not None and type(row[0]) is bytes and core.sha(row[0])==row[1])
            evidence=row[0]
        epoch_keys=check_epoch_event(core,epoch,record,digest,inventory,last["inventory"],evidence,last)
        if last["record"] is None:
            core.require(record["version"]=="2.0.0")
        elif record["version"]=="3.0.0":
            core.require(record["previousSigningPolicyHash"]==last["policy"]
                         and record["signingPolicyHash"] not in last["priorPolicies"]
                         and record["custodyHead"]==last["record"]["custodyHead"]
                         and record["resolutionHash"]==last["record"]["resolutionHash"]
                         and inventory==last["inventory"])
        elif record["version"] in ("4.0.0","5.0.0"):
            check_emergency_event(core,record,inventory,last)
        elif record["version"] not in ("6.0.0","7.0.0","8.0.0"):
            core.require(record["signingPolicyHash"]==last["policy"])
        standing=next_standing(core,record,inventory,last,digest)
        last={"sequence":sequence,"digest":digest,"record":record,"inventory":inventory,
              "policy":record["signingPolicyHash"],
              "priorPolicies":last["priorPolicies"] | {record["signingPolicyHash"]},"standing":standing}
        if epoch is not None:last["epochKeys"]=epoch_keys
    core.require(last["digest"]==expected and (last["record"] is None or last["policy"]==policy))
    if epoch is not None:last["epoch"]=epoch["hash"]
    return last


def inspect(core,path,expected,checkpoint,policy,commitment):
    conn=connect(core,path)
    try:
        conn.execute("BEGIN")
        result=read_current(core,conn,expected,checkpoint,policy,commitment)
        conn.commit()
        return result
    finally:
        conn.close()


def append_verified(core,path,expected,raw,digest,checkpoint,policy,lineage,commitment,previous_policy=None,emergency_policy=None,successor_policy=None,evidence=None):
    # Internal transaction primitive. The CLI must independently verify the
    # actual detached signatures and full lineage before calling this function.
    inventory=lineage["recordHashes"]
    candidate=validate(core,raw,digest,checkpoint,policy,inventory,commitment)
    core.require(candidate["custodyHead"] in lineage["selectedAncestors"])
    rotating=candidate["version"]=="3.0.0"
    emergency=candidate["version"] in ("4.0.0","5.0.0","6.0.0","8.0.0")
    registering=candidate["version"] in ("4.0.0","6.0.0")
    core.require(rotating==(previous_policy is not None)
                 and emergency==(emergency_policy is not None)
                 and registering==(successor_policy is not None))
    if emergency:
        core.require(candidate["emergencySigningPolicyHash"]==emergency_policy)
    if registering:
        core.require(candidate["successorSigningPolicyHash"]==successor_policy)
    if rotating:
        core.require(candidate["previousSigningPolicyHash"]==previous_policy)
    conn=connect(core,path)
    try:
        # Serialize two competing local writers and compare the independently
        # supplied current anchor under the same lock as the insert.
        conn.execute("BEGIN IMMEDIATE")
        require_operational(core,conn,allow_staged_genesis=expected==ZERO and candidate["sequence"]==1)
        old_policy=previous_policy if rotating else (candidate["previousSigningPolicyHash"] if candidate["version"] in ("5.0.0","8.0.0") else policy)
        last=read_current(core,conn,expected,checkpoint,old_policy,commitment)
        core.require(candidate["sequence"]==last["sequence"]+1
                     and candidate["previousPublicationHash"]==last["digest"])
        if rotating:
            core.require(last["record"] is not None and policy not in last["priorPolicies"]
                         and candidate["custodyHead"]==last["record"]["custodyHead"]
                         and candidate["resolutionHash"]==last["record"]["resolutionHash"]
                         and inventory==last["inventory"])
        elif candidate["version"] in ("4.0.0","5.0.0"):
            check_emergency_event(core,candidate,inventory,last)
        elif candidate["version"] in ("6.0.0","7.0.0","8.0.0"):
            same_state(core,candidate,inventory,last)
        elif last["record"] is not None:
            core.require(last["record"]["custodyHead"] in lineage["selectedAncestors"]
                         and set(last["inventory"]).issubset(inventory)
                         and (candidate["custodyHead"]!=last["record"]["custodyHead"]
                              or inventory!=last["inventory"]))
        next_standing(core,candidate,inventory,last,digest)
        check_epoch_event(core,epoch_boundary(core,conn,checkpoint),candidate,digest,inventory,last["inventory"],evidence,last)
        conn.execute("INSERT INTO publications(sequence,digest,raw,inventory) VALUES(?,?,?,?)",
                     (candidate["sequence"],digest,raw,json.dumps(inventory,separators=(",",":"))))
        if evidence is not None:
            core.require(type(evidence) is bytes and 0<len(evidence)<=MAX_EVIDENCE)
            # DDL and evidence insert are part of the same transaction. Legacy
            # stores are supported, but missing old evidence blocks export.
            for statement in EVIDENCE_DDL:conn.execute(statement)
            total=conn.execute("SELECT COALESCE(SUM(length(evidence)),0) FROM publication_evidence").fetchone()[0]
            core.require(total+len(evidence)<=MAX_EVIDENCE)
            conn.execute("INSERT INTO publication_evidence(digest,evidence,evidence_hash) VALUES(?,?,?)",
                         (digest,evidence,core.sha(evidence)))
            pages=conn.execute("PRAGMA page_count").fetchone()[0]
            page_size=conn.execute("PRAGMA page_size").fetchone()[0]
            core.require(pages*page_size<=MAX_DB)
        conn.commit()
        return digest
    finally:
        conn.close()


def checkpoint_history(core,path,expected,checkpoint,policy,commitment):
    """Read one consistent snapshot against an independently retained anchor."""
    meta=path.lstat()
    core.require(stat.S_ISREG(meta.st_mode) and 0<meta.st_size<=MAX_DB)
    conn=sqlite3.connect(path.resolve().as_uri()+"?mode=ro",uri=True,timeout=10,isolation_level=None)
    try:
        conn.execute("PRAGMA query_only=ON")
        conn.execute("BEGIN")
        state=read_current(core,conn,expected,checkpoint,policy,commitment)
        hashes=[row[0] for row in conn.execute("SELECT digest FROM publications ORDER BY sequence")]
        core.require(len(hashes)==state["sequence"])
        conn.commit()
        return {"checkpoint":checkpoint,"anchor":expected,"policy":state["policy"],"hashes":hashes}
    finally:
        conn.close()


def compare_checkpoints(core,left,right):
    """Structural comparison only. Never authorizes adoption or chooses a fork."""
    for item in (left,right):
        core.require(core.exact(item,"checkpoint anchor policy hashes")
                     and type(item["hashes"]) is list and len(item["hashes"])<=MAX_EVENTS
                     and all(core.digest(x) for x in item["hashes"])
                     and len(set(item["hashes"]))==len(item["hashes"])
                     and item["anchor"]==(item["hashes"][-1] if item["hashes"] else ZERO)
                     and (core.digest(item["policy"]) if item["hashes"] else item["policy"] is None))
    core.require(left["checkpoint"]==right["checkpoint"])
    a,b=left["hashes"],right["hashes"]
    common=0
    for x,y in zip(a,b):
        if x!=y:break
        common+=1
    if common==len(a)==len(b):
        core.require(left["policy"]==right["policy"])
        status="identical"
    elif common==len(a):status="left_prefix"
    elif common==len(b):status="right_prefix"
    else:status="divergent"
    return {"status":status,"commonSequence":common,"commonAnchor":a[common-1] if common else ZERO,
            "leftSuffix":a[common:],"rightSuffix":b[common:],
            "adoptionAuthorized":False,"freshnessVerified":False,"signaturesReverified":False}


def compare_stores(core,left_path,left_anchor,left_policy,right_path,right_anchor,right_policy,checkpoint,commitment):
    left=checkpoint_history(core,left_path,left_anchor,checkpoint,left_policy,commitment)
    right=checkpoint_history(core,right_path,right_anchor,checkpoint,right_policy,commitment)
    return compare_checkpoints(core,left,right)


def evidence_snapshot(core,path,expected,checkpoint,policy,commitment,epoch_pins=None):
    """Read pinned history and exact retained evidence in one read transaction."""
    meta=path.lstat()
    core.require(stat.S_ISREG(meta.st_mode) and 0<meta.st_size<=MAX_DB)
    conn=sqlite3.connect(path.resolve().as_uri()+"?mode=ro",uri=True,timeout=10,isolation_level=None)
    try:
        conn.execute("PRAGMA query_only=ON")
        conn.execute("BEGIN")
        state=read_current(core,conn,expected,checkpoint,policy,commitment)
        # Legacy transport does not carry a verified epoch boundary. Refuse
        # rather than permit a portable copy to lose retirement enforcement.
        core.require(state["sequence"]>0)
        if epoch_pins is None:
            core.require("epoch" not in state)
        else:
            boundary=epoch_boundary(core,conn,checkpoint)
            core.require(boundary is not None and epoch_pins==(boundary["hash"],boundary["genesis"]))
        core.require(conn.execute("SELECT count(*) FROM publication_evidence").fetchone()[0]==state["sequence"])
        entries=[];total=0
        for digest,raw,evidence,proof in conn.execute(
                "SELECT p.digest,p.raw,e.evidence,e.evidence_hash FROM publications p LEFT JOIN publication_evidence e ON p.digest=e.digest ORDER BY p.sequence"):
            core.require(type(evidence) is bytes and bool(evidence) and core.sha(evidence)==proof)
            total+=len(evidence)
            core.require(total<=MAX_EVIDENCE)
            entries.append((digest,raw,evidence))
        core.require(len(entries)==state["sequence"])
        conn.commit()
        return entries
    finally:
        conn.close()
