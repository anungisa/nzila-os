"""Institution-owned local custody publication journal; trusted local filesystem only."""
import json
import os
from pathlib import Path
import sqlite3
import stat

ZERO = "0"*64
MAX_EVENTS = 1000
MAX_DB = 128 * 1024 * 1024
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
    if type(record) is dict and record.get("version")=="3.0.0":
        fields+=" previousSigningPolicyHash"
        core.require(core.digest(record.get("previousSigningPolicyHash"))
                     and record["previousSigningPolicyHash"]!=record.get("signingPolicyHash"))
    core.require(core.exact(record,fields)
                 and record["version"] in ("2.0.0","3.0.0") and record["purpose"]=="oci-custody-publication"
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


def read_current(core,conn,expected,checkpoint,policy,commitment):
    core.require(core.digest(expected))
    last={"sequence":0,"digest":ZERO,"record":None,"inventory":[],"policy":None,"priorPolicies":set()}
    for sequence,digest,raw,serialized in conn.execute("SELECT sequence,digest,raw,inventory FROM publications ORDER BY sequence"):
        core.require(sequence==last["sequence"]+1 and sequence<=MAX_EVENTS
                     and type(serialized) is str and len(serialized)<=70000)
        inventory=core.parse_json(serialized.encode("ascii"))
        parsed=core.parse_json(raw)
        core.require(type(parsed) is dict and core.digest(parsed.get("signingPolicyHash")))
        record=validate(core,raw,digest,checkpoint,parsed["signingPolicyHash"],inventory,commitment)
        core.require(record["sequence"]==sequence and record["previousPublicationHash"]==last["digest"])
        core.require(set(last["inventory"]).issubset(inventory))
        if last["record"] is None:
            core.require(record["version"]=="2.0.0")
        elif record["version"]=="3.0.0":
            core.require(record["previousSigningPolicyHash"]==last["policy"]
                         and record["signingPolicyHash"] not in last["priorPolicies"]
                         and record["custodyHead"]==last["record"]["custodyHead"]
                         and record["resolutionHash"]==last["record"]["resolutionHash"]
                         and inventory==last["inventory"])
        else:
            core.require(record["signingPolicyHash"]==last["policy"])
        last={"sequence":sequence,"digest":digest,"record":record,"inventory":inventory,
              "policy":record["signingPolicyHash"],
              "priorPolicies":last["priorPolicies"] | {record["signingPolicyHash"]}}
    core.require(last["digest"]==expected and (last["record"] is None or last["policy"]==policy))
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


def append_verified(core,path,expected,raw,digest,checkpoint,policy,lineage,commitment,previous_policy=None):
    # Internal transaction primitive. The CLI must independently verify the
    # actual detached signatures and full lineage before calling this function.
    inventory=lineage["recordHashes"]
    candidate=validate(core,raw,digest,checkpoint,policy,inventory,commitment)
    core.require(candidate["custodyHead"] in lineage["selectedAncestors"])
    rotating=candidate["version"]=="3.0.0"
    core.require(rotating==(previous_policy is not None))
    if rotating:
        core.require(candidate["previousSigningPolicyHash"]==previous_policy)
    conn=connect(core,path)
    try:
        # Serialize two competing local writers and compare the independently
        # supplied current anchor under the same lock as the insert.
        conn.execute("BEGIN IMMEDIATE")
        last=read_current(core,conn,expected,checkpoint,previous_policy if rotating else policy,commitment)
        core.require(candidate["sequence"]==last["sequence"]+1
                     and candidate["previousPublicationHash"]==last["digest"])
        if rotating:
            core.require(last["record"] is not None and policy not in last["priorPolicies"]
                         and candidate["custodyHead"]==last["record"]["custodyHead"]
                         and candidate["resolutionHash"]==last["record"]["resolutionHash"]
                         and inventory==last["inventory"])
        elif last["record"] is not None:
            core.require(last["record"]["custodyHead"] in lineage["selectedAncestors"]
                         and set(last["inventory"]).issubset(inventory)
                         and (candidate["custodyHead"]!=last["record"]["custodyHead"]
                              or inventory!=last["inventory"]))
        conn.execute("INSERT INTO publications(sequence,digest,raw,inventory) VALUES(?,?,?,?)",
                     (candidate["sequence"],digest,raw,json.dumps(inventory,separators=(",",":"))))
        conn.commit()
        return digest
    finally:
        conn.close()
