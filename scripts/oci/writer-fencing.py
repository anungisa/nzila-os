#!/usr/bin/env python3
"""OCI candidate writer fencing: fixed 3-of-4 quorum, durable local voters.

Not a distributed consensus service. Requires independent non-rollback voter
storage, one voter process per identity, externally authenticated configuration
and a resource-side atomic fence for deployment. No application writes here.
"""
import argparse
import base64
import importlib.util
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
from types import SimpleNamespace

_spec=importlib.util.spec_from_file_location("oci_fence_quorum",Path(__file__).resolve().with_name("offline-quorum.py"))
q=importlib.util.module_from_spec(_spec);_spec.loader.exec_module(q)
core=q.core
sig=q.custody_signatures
ZERO="0"*64
MAX_SLOTS=128
MAX_CERT=1024*1024
MAX_CHAIN=32*1024*1024
MAX_MEMBERSHIP_TRANSITIONS=8


def pinned(path,digest,limit):
    raw=core.read_regular(path,limit)
    core.require(core.digest(digest) and core.sha(raw)==digest)
    return raw


def load_config(args,checkpoint,predecessor_only=False,_depth=0,_seen=()):
    core.require(type(_depth) is int and 0<=_depth<=MAX_MEMBERSHIP_TRANSITIONS
                 and args.config_hash not in _seen)
    raw=pinned(args.config,args.config_hash,core.MAX_CHECKPOINT)
    config=core.parse_json(raw)
    core.require(type(config) is dict and config.get("version") in ("1.0.0","2.0.0","3.0.0","4.0.0"))
    version=config["version"]
    fields="version purpose checkpoint epochHash genesisHash exerciseHash voters writers publicKeysHash threshold scope"
    if version=="2.0.0":fields+=" reservationAuthority"
    if version in ("3.0.0","4.0.0"):fields+=" reservationGuardians reservationThreshold"
    if version=="4.0.0":
        core.require(not predecessor_only)
        fields+=" previousConfigHash previousHead previousSlot previousTerm retiredGuardians"
    core.require(core.exact(config,fields)
                 and config["purpose"]=="oci-writer-fencing-policy"
                 and config["scope"]=="synthetic-fencing-only" and config["checkpoint"]==q.checkpoint_pin(checkpoint)
                 and all(core.digest(config[k]) and config[k]!=ZERO for k in ("epochHash","genesisHash","exerciseHash","publicKeysHash"))
                 and type(config["threshold"]) is int and config["threshold"]==3)
    voters,writers=config["voters"],config["writers"]
    for keys,n in ((voters,4),(writers,2)):
        core.require(type(keys) is list and len(keys)==n and all(q.fingerprint(k) for k in keys)
                     and keys==sorted(set(keys)))
    public=pinned(args.public_keys,config["publicKeysHash"],sig.MAX_KEYRING)
    identities=sig.public_identities(core,public)
    guards=[config["reservationAuthority"]] if version=="2.0.0" else []
    if version in ("3.0.0","4.0.0"):
        guards=config["reservationGuardians"]
        core.require(type(guards) is list and len(guards)==4 and all(q.fingerprint(k) for k in guards)
                     and guards==sorted(set(guards)) and type(config["reservationThreshold"]) is int
                     and config["reservationThreshold"]==3)
    core.require(all(q.fingerprint(k) for k in guards))
    core.require({owner for owner,_,_ in identities}==set(voters+writers+guards)
                 and len(sig.identity_owners(core,identities,voters,require_primary=True))==4
                 and len(sig.identity_owners(core,identities,writers,require_primary=True))==2
                 and len(sig.identity_owners(core,identities,guards,require_primary=True))==len(guards))
    sig.require_separate_identities(core,identities,voters,writers,guards)
    policy=SimpleNamespace(config=config,hash=args.config_hash,public=public,
                           history_identities=identities,membership_generation=0,retired_guardians=(),ancestral_events=())
    proof=getattr(args,"transition_package",None);proof_hash=getattr(args,"transition_package_hash",None)
    if version=="4.0.0":
        core.require(proof is not None and core.digest(proof_hash))
        policy.seed=verify_membership_transition(args,checkpoint,policy,_depth,_seen+(policy.hash,))
    else:core.require(proof is None and proof_hash is None)
    return policy


def initial(policy=None):
    if policy is not None and hasattr(policy,"seed"):
        return {**policy.seed,"operations":set(policy.seed["operations"])}
    return {"slot":0,"head":ZERO,"term":0,"writer":None,"operations":set(),"sealed":False}


def proposal(raw,policy,state):
    core.require(type(raw) is bytes and 0<len(raw)<=core.MAX_CHECKPOINT and not state.get("sealed",False))
    p=core.parse_json(raw);c=policy.config
    core.require(core.exact(p,"version purpose configHash epochHash genesisHash exerciseHash slot previousHash term writer action operationHash")
                 and p["version"]=="1.0.0" and p["purpose"]=="oci-fenced-writer-proposal"
                 and p["configHash"]==policy.hash
                 and all(p[k]==c[k] for k in ("epochHash","genesisHash","exerciseHash"))
                 and type(p["slot"]) is int and p["slot"]==state["slot"]+1<=MAX_SLOTS
                 and p["previousHash"]==state["head"] and type(p["term"]) is int
                 and p["writer"] in c["writers"] and p["action"] in ("handover","write","reconfigure"))
    if p["action"]=="handover":
        core.require(p["writer"]!=state["writer"] and p["term"]==state["term"]+1 and p["operationHash"] is None)
    elif p["action"]=="reconfigure":
        # Every certified transition is an irreversible terminal slot.
        core.require(c["version"] in ("3.0.0","4.0.0")
                     and policy.membership_generation<MAX_MEMBERSHIP_TRANSITIONS
                     and state["term"]>0 and p["writer"]==state["writer"]
                     and p["term"]==state["term"]+1 and core.digest(p["operationHash"])
                     and p["operationHash"] not in (ZERO,policy.hash))
    else:
        core.require(p["term"]==state["term"]>0 and p["writer"]==state["writer"]
                     and core.digest(p["operationHash"]) and p["operationHash"]!=ZERO
                     and p["operationHash"] not in state["operations"])
    return p


def advance(raw,p,state):
    ops=set(state["operations"])
    if p["action"]=="write":ops.add(p["operationHash"])
    return {"slot":p["slot"],"head":core.sha(raw),"term":p["term"],"writer":p["writer"],"operations":ops,
            "sealed":p["action"]=="reconfigure"}


def decode(value,limit):
    core.require(type(value) is str and len(value)<=4*((limit+2)//3))
    raw=base64.b64decode(value,validate=True)
    core.require(0<len(raw)<=limit and base64.b64encode(raw).decode("ascii")==value)
    return raw


def encode(raw):
    return base64.b64encode(raw).decode("ascii")


def verify_writer(raw,p,policy,signature):
    with tempfile.TemporaryDirectory(prefix="oci-fence-writer-") as d:
        path=Path(d)/"writer.sig";core.write_exclusive(path,signature)
        # Internal single-primary possession check, never a quorum.
        sig._verify_detached(core,policy.public,[p["writer"]],raw,[path],None,1)


def reservation_event(policy,voter,p,raw):
    return {"version":"1.0.0","purpose":"oci-fence-reservation","configHash":policy.hash,
            "epochHash":policy.config["epochHash"],"voter":voter,"slot":p["slot"],
            "previousHash":p["previousHash"],"proposalHash":core.sha(raw),"term":p["term"]}


def verify_reservation(raw,policy,p,event,voter=None):
    version=policy.config["version"]
    core.require(version in ("2.0.0","3.0.0","4.0.0") and 0<len(raw)<=MAX_CERT)
    receipt=core.parse_json(raw)
    fields="version reservation "+("signature" if version=="2.0.0" else "signatures")
    core.require(core.exact(receipt,fields) and receipt["version"]==("1.0.0" if version=="2.0.0" else "2.0.0"))
    data=decode(receipt["reservation"],core.MAX_CHECKPOINT);record=core.parse_json(data)
    core.require(type(record) is dict and record.get("voter") in policy.config["voters"]
                 and (voter is None or record["voter"]==voter)
                 and record==reservation_event(policy,record["voter"],p,event))
    with tempfile.TemporaryDirectory(prefix="oci-fence-reservation-verify-") as d:
        if version=="2.0.0":
            path=Path(d)/"guard.sig";core.write_exclusive(path,decode(receipt["signature"],sig.MAX_SIGNATURE))
            sig._verify_detached(core,policy.public,[policy.config["reservationAuthority"]],data,[path],None,1)
        else:
            votes=receipt["signatures"];core.require(type(votes) is list and len(votes)==3)
            paths=[]
            for i,value in enumerate(votes):
                path=Path(d)/("%d.sig"%i);core.write_exclusive(path,decode(value,sig.MAX_SIGNATURE));paths.append(path)
            actual=sig.verify_detached(core,policy.public,policy.config["reservationGuardians"],data,paths)
            core.require(len(actual)==3)
    return record["voter"]


def conflict_event(policy,state):
    core.require(policy.config["version"] in ("3.0.0","4.0.0") and not state["sealed"] and state["slot"]<MAX_SLOTS)
    return {"version":"1.0.0","purpose":"oci-conflict-recovery","configHash":policy.hash,
            "epochHash":policy.config["epochHash"],"genesisHash":policy.config["genesisHash"],
            "exerciseHash":policy.config["exerciseHash"],"slot":state["slot"]+1,"previousHash":state["head"],
            "term":state["term"]+1,"writer":state["writer"],"action":"conflict-recovery","operationHash":None}


def freeze_record(policy,state,guardian,reservations):
    return {"version":"1.0.0","purpose":"oci-guardian-slot-freeze","configHash":policy.hash,
            "epochHash":policy.config["epochHash"],"slot":state["slot"]+1,"previousHash":state["head"],
            "previousTerm":state["term"],"guardian":guardian,"reservations":reservations}


def verify_freeze(raw,policy,state):
    core.require(0<len(raw)<=MAX_CERT)
    proof=core.parse_json(raw);core.require(core.exact(proof,"version freeze signature") and proof["version"]=="1.0.0")
    data=decode(proof["freeze"],core.MAX_CHECKPOINT);record=core.parse_json(data)
    core.require(type(record) is dict and record.get("guardian") in policy.config["reservationGuardians"])
    reservations=record.get("reservations")
    core.require(type(reservations) is list and len(reservations)<=4)
    pairs=[]
    for row in reservations:
        core.require(type(row) is list and len(row)==2 and row[0] in policy.config["voters"]
                     and core.digest(row[1]) and row[1]!=ZERO)
        pairs.append(tuple(row))
    core.require(pairs==sorted(set(pairs)) and len({k for k,_ in pairs})==len(pairs)
                 and record==freeze_record(policy,state,record["guardian"],reservations))
    with tempfile.TemporaryDirectory(prefix="oci-freeze-proof-") as directory:
        path=Path(directory)/"guardian.sig";core.write_exclusive(path,decode(proof["signature"],sig.MAX_SIGNATURE))
        sig._verify_detached(core,policy.public,[record["guardian"]],data,[path],None,1)
    return record["guardian"],dict(pairs)


def conflict_impossible(policy,reports):
    # All four signed reports are required. For EVERY possible identity of
    # one Byzantine guardian, treat that guardian as capable of signing ANY
    # proposal for EVERY voter, regardless of its report. A prior certificate
    # is possible iff 3 distinct voters could each have 3 guardian signatures.
    guardians=policy.config["reservationGuardians"];voters=policy.config["voters"]
    core.require(set(reports)==set(guardians))
    hashes={digest for values in reports.values() for digest in values.values()}
    core.require(len(hashes)>=2)  # explicit conflict, not ordinary no-op
    for faulty in guardians:
        honest=[reports[g] for g in guardians if g!=faulty]
        for digest in hashes:
            possible=sum(sum(row.get(voter)==digest for row in honest)>=2 for voter in voters)
            core.require(possible<3)


def verify_conflict_certificate(cert,policy,state):
    p=conflict_event(policy,state)
    core.require(core.exact(cert,"version event freezes") and cert["version"]=="conflict-recovery-1.0.0")
    event=decode(cert["event"],core.MAX_CHECKPOINT);core.require(event==core.json_bytes(p))
    proofs=cert["freezes"];core.require(type(proofs) is list and len(proofs)==4)
    reports={}
    for item in proofs:
        guardian,reservations=verify_freeze(decode(item,MAX_CERT),policy,state)
        core.require(guardian not in reports);reports[guardian]=reservations
    conflict_impossible(policy,reports)
    return advance(event,p,state),event,p


def verify_certificate(raw,policy,state):
    core.require(0<len(raw)<=MAX_CERT)
    cert=core.parse_json(raw)
    if type(cert) is dict and cert.get("version")=="conflict-recovery-1.0.0":
        return verify_conflict_certificate(cert,policy,state)
    guarded=policy.config["version"] in ("2.0.0","3.0.0","4.0.0")
    fields="version proposal writerSignature votes"+(" reservations" if guarded else "")
    core.require(core.exact(cert,fields) and cert["version"]==policy.config["version"])
    event=decode(cert["proposal"],core.MAX_CHECKPOINT)
    p=proposal(event,policy,state)
    verify_writer(event,p,policy,decode(cert["writerSignature"],sig.MAX_SIGNATURE))
    votes=cert["votes"];core.require(type(votes) is list and len(votes)==3)
    # Three distinct, authorized primary fingerprints required; the existing
    # verifier checks distinctness, identity, hash algorithm and revocation.
    with tempfile.TemporaryDirectory(prefix="oci-fence-quorum-") as d:
        paths=[]
        for i,value in enumerate(votes):
            path=Path(d)/("%d.sig"%i);core.write_exclusive(path,decode(value,sig.MAX_SIGNATURE));paths.append(path)
        actual=sig.verify_detached(core,policy.public,policy.config["voters"],event,paths)
        core.require(len(actual)==3)
    if guarded:
        receipts=cert["reservations"];core.require(type(receipts) is list and len(receipts)==3)
        reserved=[verify_reservation(decode(item,MAX_CERT),policy,p,event) for item in receipts]
        core.require(len(set(reserved))==3 and set(reserved)==actual)
    return advance(event,p,state),event,p


def replay_chain(path,policy):
    raw=core.read_regular(path,MAX_CHAIN)
    chain=core.parse_json(raw)
    core.require(type(chain) is list and len(chain)<=MAX_SLOTS)
    state=initial(policy);heads=[None]*state["slot"]+[state["head"]];events=[]
    for item in chain:
        cert=decode(item,MAX_CERT)
        state,event,p=verify_certificate(cert,policy,state)
        heads.append(state["head"]);events.append((cert,event,p))
    return state,heads,events


def transition_ack(old,successor,event,certificate):
    return core.json_bytes({"version":"1.0.0","purpose":"oci-guardian-membership-acceptance",
        "previousConfigHash":old.hash,"successorConfigHash":successor.hash,
        "boundaryHash":core.sha(event),"boundaryCertificateHash":core.sha(certificate),
        "epochHash":successor.config["epochHash"],"retiredGuardians":successor.config["retiredGuardians"]})


def verify_membership_transition(args,checkpoint,successor,depth=0,seen=()):
    """Bounded recursive transition; no implicit reset or trust in sender state."""
    core.require(depth<MAX_MEMBERSHIP_TRANSITIONS)
    c=successor.config
    core.require(core.digest(c["previousConfigHash"]) and c["previousConfigHash"]!=successor.hash
                 and core.digest(c["previousHead"]) and c["previousHead"]!=ZERO
                 and type(c["previousSlot"]) is int and 1<=c["previousSlot"]<MAX_SLOTS
                 and type(c["previousTerm"]) is int and 1<=c["previousTerm"]<=c["previousSlot"])
    raw=pinned(args.transition_package,args.transition_package_hash,MAX_CHAIN)
    package=core.parse_json(raw)
    core.require(type(package) is dict and package.get("version") in ("1.0.0","2.0.0"))
    recursive=package["version"]=="2.0.0"
    fields="version previousConfig previousPublic previousChain boundary incomingGuardianVotes incomingVoterVotes"
    if recursive:fields+=" previousTransition previousTransitionHash"
    core.require(core.exact(package,fields))
    with tempfile.TemporaryDirectory(prefix="oci-membership-replay-") as directory:
        root=Path(directory)
        old_config=decode(package["previousConfig"],core.MAX_CHECKPOINT)
        old_public=decode(package["previousPublic"],sig.MAX_KEYRING)
        chain=decode(package["previousChain"],MAX_CHAIN)
        for name,data in (("config.json",old_config),("public.gpg",old_public),("chain.json",chain)):
            core.write_exclusive(root/name,data)
        previous=SimpleNamespace(config=root/"config.json",config_hash=c["previousConfigHash"],public_keys=root/"public.gpg")
        if recursive:
            prior=decode(package["previousTransition"],MAX_CHAIN)
            core.require(core.digest(package["previousTransitionHash"]) and core.sha(prior)==package["previousTransitionHash"])
            previous.transition_package=root/"previous-transition.json"
            core.write_exclusive(previous.transition_package,prior)
            previous.transition_package_hash=package["previousTransitionHash"]
        old=load_config(previous,checkpoint,predecessor_only=not recursive,_depth=depth+1,_seen=seen)
        core.require(old.config["version"]==("4.0.0" if recursive else "3.0.0")
                     and old.membership_generation<MAX_MEMBERSHIP_TRANSITIONS)
        for field in ("checkpoint","epochHash","genesisHash","exerciseHash","voters","writers","threshold","reservationThreshold","scope"):
            core.require(c[field]==old.config[field])
        former=set(old.config["reservationGuardians"]);incoming=set(c["reservationGuardians"])
        removed=former-incoming;added=incoming-former
        retired=set(old.retired_guardians)|removed
        core.require(len(removed)==len(added)==1 and c["retiredGuardians"]==sorted(retired)
                     and not retired.intersection(incoming))
        identities=sig.merge_identities(core,old.history_identities,successor.history_identities)
        sig.require_separate_identities(core,identities,c["retiredGuardians"],c["reservationGuardians"]+c["voters"]+c["writers"])
        # Preserve every historical fingerprint/keygrip, including retired
        # public material not present in the new membership keyring.
        successor.history_identities=identities
        successor.retired_guardians=tuple(sorted(retired))
        successor.membership_generation=old.membership_generation+1
        state,_,events=replay_chain(root/"chain.json",old)
        core.require(not state["sealed"] and (state["slot"],state["head"],state["term"])==
                     (c["previousSlot"],c["previousHead"],c["previousTerm"]))
        certificate=decode(package["boundary"],MAX_CERT)
        sealed,event,p=verify_certificate(certificate,old,state)
        core.require(sealed["sealed"] and p["action"]=="reconfigure" and p["operationHash"]==successor.hash)
        successor.ancestral_events=old.ancestral_events+tuple(
            (old.hash,cert,raw,record) for cert,raw,record in events)+((old.hash,certificate,event,p),)
        acknowledgement=transition_ack(old,successor,event,certificate)
        for name,keys in (("incomingGuardianVotes",c["reservationGuardians"]),("incomingVoterVotes",c["voters"])):
            votes=package[name];core.require(type(votes) is list and len(votes)==3)
            paths=[]
            for i,value in enumerate(votes):
                path=root/("%s-%d.sig"%(name,i));core.write_exclusive(path,decode(value,sig.MAX_SIGNATURE));paths.append(path)
            core.require(len(sig.verify_detached(core,successor.public,keys,acknowledgement,paths))==3)
    return {**sealed,"sealed":False}


def exclusive_db(path):
    fd=os.open(path,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600);os.close(fd)
    return sqlite3.connect(path,isolation_level=None,timeout=10)


def connect(path):
    meta=path.lstat();core.require(core.stat.S_ISREG(meta.st_mode) and 0<meta.st_size<=64*1024*1024)
    conn=sqlite3.connect(path.resolve().as_uri()+"?mode=rw",uri=True,isolation_level=None,timeout=10)
    conn.execute("PRAGMA synchronous=FULL");return conn


def initialize_voter(path,policy,voter):
    core.require(voter in policy.config["voters"])
    conn=exclusive_db(path)
    try:
        conn.executescript("""
        PRAGMA journal_mode=DELETE;
        PRAGMA synchronous=FULL;
        CREATE TABLE anchor (singleton INTEGER PRIMARY KEY CHECK(singleton=1), policy TEXT NOT NULL, voter TEXT NOT NULL, slot INTEGER NOT NULL, head TEXT NOT NULL);
        CREATE TABLE votes (slot INTEGER PRIMARY KEY, digest TEXT NOT NULL, raw BLOB NOT NULL);
        CREATE TRIGGER vote_no_update BEFORE UPDATE ON votes BEGIN SELECT RAISE(ABORT,'immutable vote'); END;
        CREATE TRIGGER vote_no_delete BEFORE DELETE ON votes BEGIN SELECT RAISE(ABORT,'immutable vote'); END;
        """)
        seed=initial(policy)
        conn.execute("INSERT INTO anchor VALUES(1,?,?,?,?)",(policy.hash,voter,seed["slot"],seed["head"]))
    finally:conn.close()


def reserve_vote(path,policy,voter,chain,raw,writer_signature):
    core.require(voter in policy.config["voters"])
    state,heads,_=replay_chain(chain,policy)
    p=proposal(raw,policy,state);verify_writer(raw,p,policy,writer_signature)
    conn=connect(path)
    try:
        conn.execute("BEGIN IMMEDIATE")
        rows=conn.execute("SELECT policy,voter,slot,head FROM anchor").fetchall()
        core.require(len(rows)==1)
        config,key,slot,head=rows[0]
        core.require(config==policy.hash and key==voter and type(slot) is int and 0<=slot<=state["slot"] and heads[slot]==head)
        existing=conn.execute("SELECT digest,raw FROM votes WHERE slot=?",(p["slot"],)).fetchone()
        if existing is None:
            conn.execute("INSERT INTO votes VALUES(?,?,?)",(p["slot"],core.sha(raw),raw))
        else:core.require(existing==(core.sha(raw),raw))
        conn.execute("UPDATE anchor SET slot=?,head=? WHERE singleton=1",(state["slot"],state["head"]))
        conn.commit()
    finally:conn.close()
    return p["slot"]


def reservation_signer(policy,guardian=None):
    if policy.config["version"]=="2.0.0":
        core.require(guardian is None)
        return policy.config["reservationAuthority"]
    core.require(policy.config["version"] in ("3.0.0","4.0.0") and guardian in policy.config["reservationGuardians"])
    return guardian


def initialize_reservation_authority(path,policy,guardian=None):
    signer=reservation_signer(policy,guardian)
    conn=exclusive_db(path)
    try:
        conn.executescript("""
        PRAGMA journal_mode=DELETE;
        PRAGMA synchronous=FULL;
        CREATE TABLE authority (singleton INTEGER PRIMARY KEY CHECK(singleton=1), policy TEXT NOT NULL, signer TEXT NOT NULL, slot INTEGER NOT NULL, head TEXT NOT NULL);
        CREATE TABLE reservations (voter TEXT NOT NULL, slot INTEGER NOT NULL, digest TEXT NOT NULL, raw BLOB NOT NULL, PRIMARY KEY(voter,slot));
        CREATE TRIGGER reservation_no_update BEFORE UPDATE ON reservations BEGIN SELECT RAISE(ABORT,'immutable reservation'); END;
        CREATE TRIGGER reservation_no_delete BEFORE DELETE ON reservations BEGIN SELECT RAISE(ABORT,'immutable reservation'); END;
        CREATE TABLE freezes (slot INTEGER PRIMARY KEY, digest TEXT NOT NULL, raw BLOB NOT NULL);
        CREATE TRIGGER freeze_no_update BEFORE UPDATE ON freezes BEGIN SELECT RAISE(ABORT,'immutable freeze'); END;
        CREATE TRIGGER freeze_no_delete BEFORE DELETE ON freezes BEGIN SELECT RAISE(ABORT,'immutable freeze'); END;
        """)
        seed=initial(policy)
        conn.execute("INSERT INTO authority VALUES(1,?,?,?,?)",(policy.hash,signer,seed["slot"],seed["head"]))
    finally:conn.close()


def reserve_external(path,policy,voter,chain,raw,writer_signature,guardian=None):
    authority=reservation_signer(policy,guardian)
    core.require(voter in policy.config["voters"])
    state,heads,_=replay_chain(chain,policy);p=proposal(raw,policy,state);verify_writer(raw,p,policy,writer_signature)
    record=core.json_bytes(reservation_event(policy,voter,p,raw))
    conn=connect(path)
    try:
        conn.execute("BEGIN IMMEDIATE")
        rows=conn.execute("SELECT policy,signer,slot,head FROM authority").fetchall()
        core.require(len(rows)==1)
        cfg,signer,slot,head=rows[0]
        core.require(cfg==policy.hash and signer==authority
                     and type(slot) is int and 0<=slot<=state["slot"] and heads[slot]==head)
        core.require(conn.execute("SELECT 1 FROM freezes WHERE slot=?",(p["slot"],)).fetchone() is None)
        existing=conn.execute("SELECT digest,raw FROM reservations WHERE voter=? AND slot=?",(voter,p["slot"])).fetchone()
        if existing is None:
            conn.execute("INSERT INTO reservations VALUES(?,?,?,?)",(voter,p["slot"],core.sha(record),record))
        else:core.require(existing==(core.sha(record),record))
        conn.execute("UPDATE authority SET slot=?,head=? WHERE singleton=1",(state["slot"],state["head"]))
        conn.commit()
    finally:conn.close()
    return record


def freeze_guardian(args,policy):
    guardian=reservation_signer(policy,args.guardian)
    state,heads,_=replay_chain(args.chain,policy);event=conflict_event(policy,state)
    conn=connect(args.reservation_store)
    try:
        conn.execute("BEGIN IMMEDIATE")
        rows=conn.execute("SELECT policy,signer,slot,head FROM authority").fetchall()
        core.require(len(rows)==1)
        cfg,signer,slot,head=rows[0]
        core.require(cfg==policy.hash and signer==guardian and type(slot) is int
                     and 0<=slot<=state["slot"] and heads[slot]==head)
        reservations=[]
        for voter,digest,raw in conn.execute("SELECT voter,digest,raw FROM reservations WHERE slot=? ORDER BY voter",(event["slot"],)):
            record=core.parse_json(raw)
            core.require(core.sha(raw)==digest and core.exact(record,"version purpose configHash epochHash voter slot previousHash proposalHash term")
                         and record["version"]=="1.0.0" and record["purpose"]=="oci-fence-reservation"
                         and record["configHash"]==policy.hash and record["epochHash"]==policy.config["epochHash"]
                         and record["voter"]==voter and voter in policy.config["voters"] and record["slot"]==event["slot"]
                         and record["previousHash"]==state["head"] and core.digest(record["proposalHash"])
                         and record["proposalHash"]!=ZERO)
            reservations.append([voter,record["proposalHash"]])
        data=core.json_bytes(freeze_record(policy,state,guardian,reservations))
        existing=conn.execute("SELECT digest,raw FROM freezes WHERE slot=?",(event["slot"],)).fetchone()
        if existing is None:conn.execute("INSERT INTO freezes VALUES(?,?,?)",(event["slot"],core.sha(data),data))
        else:core.require(existing==(core.sha(data),data))
        conn.execute("UPDATE authority SET slot=?,head=? WHERE singleton=1",(state["slot"],state["head"]))
        conn.commit()
    finally:conn.close()
    # No signature until the immutable freeze is durably committed.
    core.require(core.stat.S_ISDIR(args.gpg_home.lstat().st_mode))
    with tempfile.TemporaryDirectory(prefix="oci-guardian-freeze-") as directory:
        root=Path(directory);record=root/"freeze";signature=root/"freeze.sig";core.write_exclusive(record,data)
        subprocess.run(["gpg","--no-options","--homedir",str(args.gpg_home.resolve()),"--batch","--no-tty",
            "--disable-dirmngr","--no-auto-key-retrieve","--no-auto-key-import","--local-user",guardian+"!",
            "--digest-algo","SHA256","--output",str(signature),"--detach-sign",str(record)],
            check=True,capture_output=True,timeout=30)
        proof=core.json_bytes({"version":"1.0.0","freeze":encode(data),
            "signature":encode(core.read_regular(signature,sig.MAX_SIGNATURE))})
        verify_freeze(proof,policy,state);core.write_exclusive(args.destination,proof)
    return {"frozenSlot":event["slot"],"freezeHash":core.sha(proof),"writeAuthorityGranted":False}


def assemble_conflict_recovery(args,policy):
    state,_,_=replay_chain(args.chain,policy)
    core.require(type(args.freeze) is list and len(args.freeze)==4)
    event=core.json_bytes(conflict_event(policy,state))
    cert=core.json_bytes({"version":"conflict-recovery-1.0.0","event":encode(event),
        "freezes":[encode(core.read_regular(path,MAX_CERT)) for path in args.freeze]})
    next_state,_,_=verify_certificate(cert,policy,state)
    core.write_exclusive(args.destination,cert)
    return {"certificateHash":core.sha(cert),"slot":next_state["slot"],"term":next_state["term"],
            "historicalReservationsCleared":False,"writeAuthorityGranted":False}


def issue_reservation(args,policy):
    core.require(policy.config["version"]=="2.0.0")
    raw=pinned(args.proposal,args.proposal_hash,core.MAX_CHECKPOINT)
    writer_signature=core.read_regular(args.writer_signature,sig.MAX_SIGNATURE)
    # Separate custody: only this authority may sign a reservation, after
    # its own durable CAS. A voter key or cloned voter DB cannot issue it.
    record=reserve_external(args.reservation_store,policy,args.voter,args.chain,raw,writer_signature)
    core.require(core.stat.S_ISDIR(args.gpg_home.lstat().st_mode))
    with tempfile.TemporaryDirectory(prefix="oci-fence-reservation-sign-") as d:
        root=Path(d);data=root/"reservation";path=root/"reservation.sig";core.write_exclusive(data,record)
        subprocess.run(["gpg","--no-options","--homedir",str(args.gpg_home.resolve()),"--batch","--no-tty",
            "--disable-dirmngr","--no-auto-key-retrieve","--no-auto-key-import","--local-user",policy.config["reservationAuthority"]+"!",
            "--digest-algo","SHA256","--output",str(path),"--detach-sign",str(data)],check=True,capture_output=True,timeout=30)
        signed=core.json_bytes({"version":"1.0.0","reservation":encode(record),
            "signature":encode(core.read_regular(path,sig.MAX_SIGNATURE))})
        p=core.parse_json(raw);verify_reservation(signed,policy,p,raw,args.voter)
        core.write_exclusive(args.destination,signed)
    return {"reservationHash":core.sha(signed),"proposalHash":args.proposal_hash,
            "externalNonRollbackStorageVerified":False,"writeAuthorityGranted":False}


def issue_guardian_vote(args,policy):
    core.require(policy.config["version"] in ("3.0.0","4.0.0"))
    guardian=reservation_signer(policy,args.guardian)
    raw=pinned(args.proposal,args.proposal_hash,core.MAX_CHECKPOINT)
    writer_signature=core.read_regular(args.writer_signature,sig.MAX_SIGNATURE)
    record=reserve_external(args.reservation_store,policy,args.voter,args.chain,raw,writer_signature,guardian)
    core.require(core.stat.S_ISDIR(args.gpg_home.lstat().st_mode))
    with tempfile.TemporaryDirectory(prefix="oci-guardian-sign-") as d:
        root=Path(d);data=root/"reservation";path=root/"guardian.sig";core.write_exclusive(data,record)
        subprocess.run(["gpg","--no-options","--homedir",str(args.gpg_home.resolve()),"--batch","--no-tty",
            "--disable-dirmngr","--no-auto-key-retrieve","--no-auto-key-import","--local-user",guardian+"!",
            "--digest-algo","SHA256","--output",str(path),"--detach-sign",str(data)],check=True,capture_output=True,timeout=30)
        signature=core.read_regular(path,sig.MAX_SIGNATURE)
        sig._verify_detached(core,policy.public,[guardian],record,[path],None,1)
        core.write_exclusive(args.destination,signature)
    return {"reservationHash":core.sha(record),"guardian":guardian,"externalNonRollbackStorageVerified":False,
            "writeAuthorityGranted":False}


def assemble_reservation(args,policy):
    core.require(policy.config["version"] in ("3.0.0","4.0.0") and args.voter in policy.config["voters"])
    raw=pinned(args.proposal,args.proposal_hash,core.MAX_CHECKPOINT)
    state,_,_=replay_chain(args.chain,policy);p=proposal(raw,policy,state)
    verify_writer(raw,p,policy,core.read_regular(args.writer_signature,sig.MAX_SIGNATURE))
    record=core.json_bytes(reservation_event(policy,args.voter,p,raw))
    votes=args.guardian_vote;core.require(type(votes) is list and len(votes)==3)
    receipt=core.json_bytes({"version":"2.0.0","reservation":encode(record),
        "signatures":[encode(core.read_regular(path,sig.MAX_SIGNATURE)) for path in votes]})
    verify_reservation(receipt,policy,p,raw,args.voter)
    core.write_exclusive(args.destination,receipt)
    return {"reservationHash":core.sha(receipt),"guardianQuorum":3,"writeAuthorityGranted":False}


def issue_vote(args,policy):
    raw=pinned(args.proposal,args.proposal_hash,core.MAX_CHECKPOINT)
    writer_signature=core.read_regular(args.writer_signature,sig.MAX_SIGNATURE)
    receipt=getattr(args,"reservation",None)
    if policy.config["version"] in ("2.0.0","3.0.0","4.0.0"):
        core.require(receipt is not None)
        state,_,_=replay_chain(args.chain,policy);p=proposal(raw,policy,state)
        verify_reservation(core.read_regular(receipt,MAX_CERT),policy,p,raw,args.voter)
    else:core.require(receipt is None)
    # Durable reservation precedes signature generation. Crash between them
    # may block progress, but retry can only sign the exact reserved bytes.
    slot=reserve_vote(args.voter_store,policy,args.voter,args.chain,raw,writer_signature)
    core.require(core.stat.S_ISDIR(args.gpg_home.lstat().st_mode))
    with tempfile.TemporaryDirectory(prefix="oci-fence-sign-") as d:
        root=Path(d);data=root/"proposal";path=root/"vote.sig";core.write_exclusive(data,raw)
        subprocess.run(["gpg","--no-options","--homedir",str(args.gpg_home.resolve()),"--batch","--no-tty",
            "--disable-dirmngr","--no-auto-key-retrieve","--no-auto-key-import","--local-user",args.voter+"!",
            "--digest-algo","SHA256","--output",str(path),"--detach-sign",str(data)],check=True,capture_output=True,timeout=30)
        vote=core.read_regular(path,sig.MAX_SIGNATURE)
        sig._verify_detached(core,policy.public,[args.voter],raw,[path],None,1)
        core.write_exclusive(args.destination,vote)
    return {"reservedSlot":slot,"proposalHash":args.proposal_hash,"writeAuthorityGranted":False}


def assemble_certificate(args,policy):
    state,_,_=replay_chain(args.chain,policy)
    raw=pinned(args.proposal,args.proposal_hash,core.MAX_CHECKPOINT)
    core.require(type(args.vote) is list and len(args.vote)==3)
    payload={"version":policy.config["version"],"proposal":encode(raw),
        "writerSignature":encode(core.read_regular(args.writer_signature,sig.MAX_SIGNATURE)),
        "votes":[encode(core.read_regular(path,sig.MAX_SIGNATURE)) for path in args.vote]}
    reservations=getattr(args,"reservation",None)
    if policy.config["version"] in ("2.0.0","3.0.0","4.0.0"):
        core.require(type(reservations) is list and len(reservations)==3)
        payload["reservations"]=[encode(core.read_regular(path,MAX_CERT)) for path in reservations]
    else:core.require(reservations is None)
    cert=core.json_bytes(payload)
    next_state,_,_=verify_certificate(cert,policy,state)
    core.write_exclusive(args.destination,cert)
    return {"certificateHash":core.sha(cert),"proposalHash":next_state["head"],"slot":next_state["slot"],
            "term":next_state["term"],"writeAuthorityGranted":False}


def initialize_sink(path,policy):
    conn=exclusive_db(path)
    try:
        conn.executescript("""
        PRAGMA journal_mode=DELETE;
        PRAGMA synchronous=FULL;
        CREATE TABLE policy (singleton INTEGER PRIMARY KEY CHECK(singleton=1), digest TEXT NOT NULL);
        CREATE TABLE commits (slot INTEGER PRIMARY KEY, digest TEXT NOT NULL UNIQUE, certificate BLOB NOT NULL);
        CREATE TRIGGER commit_no_update BEFORE UPDATE ON commits BEGIN SELECT RAISE(ABORT,'immutable commit'); END;
        CREATE TRIGGER commit_no_delete BEFORE DELETE ON commits BEGIN SELECT RAISE(ABORT,'immutable commit'); END;
        """)
        conn.execute("INSERT INTO policy VALUES(1,?)",(policy.hash,))
    finally:conn.close()


def sink_state(conn,policy):
    core.require(conn.execute("SELECT digest FROM policy").fetchall()==[(policy.hash,)])
    state=initial(policy);total=0
    for slot,digest,cert in conn.execute("SELECT slot,digest,certificate FROM commits ORDER BY slot"):
        total+=len(cert);core.require(total<=MAX_CHAIN)
        state,_,_=verify_certificate(cert,policy,state)
        core.require(state["slot"]==slot and state["head"]==digest)
    return state


def commit_certificate(args,policy):
    raw=pinned(args.certificate,args.certificate_hash,MAX_CERT)
    core.require(core.digest(args.expected_head))
    conn=connect(args.sink)
    try:
        # Local candidate resource boundary: check complete prior chain and
        # apply one digest-only operation in the SAME transaction.
        conn.execute("BEGIN IMMEDIATE")
        state=sink_state(conn,policy);core.require(state["head"]==args.expected_head)
        next_state,_,p=verify_certificate(raw,policy,state)
        conn.execute("INSERT INTO commits VALUES(?,?,?)",(next_state["slot"],next_state["head"],raw))
        conn.commit()
    finally:conn.close()
    return {"slot":next_state["slot"],"term":next_state["term"],"writer":next_state["writer"],
            "head":next_state["head"],"operationHash":p["operationHash"],"syntheticDigestCommitted":p["action"]=="write",
            "configurationSealed":next_state["sealed"],"membershipGeneration":policy.membership_generation,
            "distributedExclusivityVerified":False,"externalAuthorityActivated":False,"writeAuthorityGranted":False}


def main():
    parser=argparse.ArgumentParser(description=__doc__);sub=parser.add_subparsers(dest="mode",required=True)
    for mode in ("init-voter","init-sink","init-reservation-authority","issue-reservation","init-guardian","issue-guardian-vote","assemble-reservation","issue-vote","assemble-certificate","commit-certificate","freeze-guardian","assemble-conflict-recovery"):
        p=sub.add_parser(mode)
        for name in ("checkpoint","config","public-keys"):p.add_argument("--"+name,type=Path,required=True)
        p.add_argument("--config-hash",required=True)
        p.add_argument("--transition-package",type=Path)
        p.add_argument("--transition-package-hash")
        if mode in ("init-voter","issue-vote","issue-reservation","issue-guardian-vote","assemble-reservation"):p.add_argument("--voter",required=True)
        if mode in ("init-voter","issue-vote"):p.add_argument("--voter-store",type=Path,required=True)
        if mode in ("init-reservation-authority","issue-reservation","init-guardian","issue-guardian-vote","freeze-guardian"):p.add_argument("--reservation-store",type=Path,required=True)
        if mode in ("init-guardian","issue-guardian-vote","freeze-guardian"):p.add_argument("--guardian",required=True)
        if mode in ("init-sink","commit-certificate"):p.add_argument("--sink",type=Path,required=True)
        if mode in ("issue-vote","assemble-certificate","issue-reservation","issue-guardian-vote","assemble-reservation"):
            for name in ("chain","proposal","writer-signature","destination"):p.add_argument("--"+name,type=Path,required=True)
            p.add_argument("--proposal-hash",required=True)
        if mode in ("issue-vote","issue-reservation","issue-guardian-vote","freeze-guardian"):p.add_argument("--gpg-home",type=Path,required=True)
        if mode in ("freeze-guardian","assemble-conflict-recovery"):
            for name in ("chain","destination"):p.add_argument("--"+name,type=Path,required=True)
        if mode=="assemble-conflict-recovery":p.add_argument("--freeze",type=Path,required=True,action="append")
        if mode=="assemble-reservation":p.add_argument("--guardian-vote",type=Path,required=True,action="append")
        if mode=="issue-vote":p.add_argument("--reservation",type=Path)
        if mode=="assemble-certificate":
            p.add_argument("--vote",type=Path,required=True,action="append")
            p.add_argument("--reservation",type=Path,action="append")
        if mode=="commit-certificate":
            p.add_argument("--certificate",type=Path,required=True)
            for name in ("certificate-hash","expected-head"):p.add_argument("--"+name,required=True)
    args=parser.parse_args();os.umask(0o077)
    try:
        policy=load_config(args,core.load(args.checkpoint,core.MAX_CHECKPOINT))
        if args.mode=="init-voter":initialize_voter(args.voter_store,policy,args.voter);result={"initialized":"voter"}
        elif args.mode=="init-sink":initialize_sink(args.sink,policy);result={"initialized":"synthetic-sink"}
        elif args.mode=="init-reservation-authority":initialize_reservation_authority(args.reservation_store,policy);result={"initialized":"reservation-authority"}
        elif args.mode=="init-guardian":initialize_reservation_authority(args.reservation_store,policy,args.guardian);result={"initialized":"guardian"}
        else:result={"issue-reservation":issue_reservation,"issue-guardian-vote":issue_guardian_vote,
                     "assemble-reservation":assemble_reservation,"issue-vote":issue_vote,
                     "assemble-certificate":assemble_certificate,"commit-certificate":commit_certificate,
                     "freeze-guardian":freeze_guardian,"assemble-conflict-recovery":assemble_conflict_recovery}[args.mode](args,policy)
        print(core.json_bytes({"candidateResult":result,"externalAuthorityActivated":False}).decode())
        return 0
    except (OSError,ValueError,TypeError,KeyError,sqlite3.Error,subprocess.SubprocessError):
        print("Fencing operation refused or incomplete. No authority granted.",file=__import__("sys").stderr);return 1


if __name__=="__main__":raise SystemExit(main())
