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


def pinned(path,digest,limit):
    raw=core.read_regular(path,limit)
    core.require(core.digest(digest) and core.sha(raw)==digest)
    return raw


def load_config(args,checkpoint):
    raw=pinned(args.config,args.config_hash,core.MAX_CHECKPOINT)
    config=core.parse_json(raw)
    core.require(core.exact(config,"version purpose checkpoint epochHash genesisHash exerciseHash voters writers publicKeysHash threshold scope")
                 and config["version"]=="1.0.0" and config["purpose"]=="oci-writer-fencing-policy"
                 and config["scope"]=="synthetic-fencing-only" and config["checkpoint"]==q.checkpoint_pin(checkpoint)
                 and all(core.digest(config[k]) and config[k]!=ZERO for k in ("epochHash","genesisHash","exerciseHash","publicKeysHash"))
                 and type(config["threshold"]) is int and config["threshold"]==3)
    voters,writers=config["voters"],config["writers"]
    for keys,n in ((voters,4),(writers,2)):
        core.require(type(keys) is list and len(keys)==n and all(q.fingerprint(k) for k in keys)
                     and keys==sorted(set(keys)))
    public=pinned(args.public_keys,config["publicKeysHash"],sig.MAX_KEYRING)
    identities=sig.public_identities(core,public)
    core.require({owner for owner,_,_ in identities}==set(voters+writers)
                 and len(sig.identity_owners(core,identities,voters,require_primary=True))==4
                 and len(sig.identity_owners(core,identities,writers,require_primary=True))==2)
    sig.require_separate_identities(core,identities,voters,writers)
    return SimpleNamespace(config=config,hash=args.config_hash,public=public)


def initial():
    return {"slot":0,"head":ZERO,"term":0,"writer":None,"operations":set()}


def proposal(raw,policy,state):
    core.require(type(raw) is bytes and 0<len(raw)<=core.MAX_CHECKPOINT)
    p=core.parse_json(raw);c=policy.config
    core.require(core.exact(p,"version purpose configHash epochHash genesisHash exerciseHash slot previousHash term writer action operationHash")
                 and p["version"]=="1.0.0" and p["purpose"]=="oci-fenced-writer-proposal"
                 and p["configHash"]==policy.hash
                 and all(p[k]==c[k] for k in ("epochHash","genesisHash","exerciseHash"))
                 and type(p["slot"]) is int and p["slot"]==state["slot"]+1<=MAX_SLOTS
                 and p["previousHash"]==state["head"] and type(p["term"]) is int
                 and p["writer"] in c["writers"] and p["action"] in ("handover","write"))
    if p["action"]=="handover":
        core.require(p["writer"]!=state["writer"] and p["term"]==state["term"]+1 and p["operationHash"] is None)
    else:
        core.require(p["term"]==state["term"]>0 and p["writer"]==state["writer"]
                     and core.digest(p["operationHash"]) and p["operationHash"]!=ZERO
                     and p["operationHash"] not in state["operations"])
    return p


def advance(raw,p,state):
    ops=set(state["operations"])
    if p["action"]=="write":ops.add(p["operationHash"])
    return {"slot":p["slot"],"head":core.sha(raw),"term":p["term"],"writer":p["writer"],"operations":ops}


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


def verify_certificate(raw,policy,state):
    core.require(0<len(raw)<=MAX_CERT)
    cert=core.parse_json(raw)
    core.require(core.exact(cert,"version proposal writerSignature votes") and cert["version"]=="1.0.0")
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
    return advance(event,p,state),event,p


def replay_chain(path,policy):
    raw=core.read_regular(path,MAX_CHAIN)
    chain=core.parse_json(raw)
    core.require(type(chain) is list and len(chain)<=MAX_SLOTS)
    state=initial();heads=[ZERO];events=[]
    for item in chain:
        cert=decode(item,MAX_CERT)
        state,event,p=verify_certificate(cert,policy,state)
        heads.append(state["head"]);events.append((cert,event,p))
    return state,heads,events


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
        conn.execute("INSERT INTO anchor VALUES(1,?,?,0,?)",(policy.hash,voter,ZERO))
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


def issue_vote(args,policy):
    raw=pinned(args.proposal,args.proposal_hash,core.MAX_CHECKPOINT)
    writer_signature=core.read_regular(args.writer_signature,sig.MAX_SIGNATURE)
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
    cert=core.json_bytes({"version":"1.0.0","proposal":encode(raw),
        "writerSignature":encode(core.read_regular(args.writer_signature,sig.MAX_SIGNATURE)),
        "votes":[encode(core.read_regular(path,sig.MAX_SIGNATURE)) for path in args.vote]})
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
    state=initial();total=0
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
            "head":next_state["head"],"operationHash":p["operationHash"],"syntheticDigestCommitted":True,
            "distributedExclusivityVerified":False,"externalAuthorityActivated":False,"writeAuthorityGranted":False}


def main():
    parser=argparse.ArgumentParser(description=__doc__);sub=parser.add_subparsers(dest="mode",required=True)
    for mode in ("init-voter","init-sink","issue-vote","assemble-certificate","commit-certificate"):
        p=sub.add_parser(mode)
        for name in ("checkpoint","config","public-keys"):p.add_argument("--"+name,type=Path,required=True)
        p.add_argument("--config-hash",required=True)
        if mode in ("init-voter","issue-vote"):
            p.add_argument("--voter",required=True);p.add_argument("--voter-store",type=Path,required=True)
        if mode in ("init-sink","commit-certificate"):p.add_argument("--sink",type=Path,required=True)
        if mode in ("issue-vote","assemble-certificate"):
            for name in ("chain","proposal","writer-signature","destination"):p.add_argument("--"+name,type=Path,required=True)
            p.add_argument("--proposal-hash",required=True)
        if mode=="issue-vote":p.add_argument("--gpg-home",type=Path,required=True)
        if mode=="assemble-certificate":p.add_argument("--vote",type=Path,required=True,action="append")
        if mode=="commit-certificate":
            p.add_argument("--certificate",type=Path,required=True)
            for name in ("certificate-hash","expected-head"):p.add_argument("--"+name,required=True)
    args=parser.parse_args();os.umask(0o077)
    try:
        policy=load_config(args,core.load(args.checkpoint,core.MAX_CHECKPOINT))
        if args.mode=="init-voter":initialize_voter(args.voter_store,policy,args.voter);result={"initialized":"voter"}
        elif args.mode=="init-sink":initialize_sink(args.sink,policy);result={"initialized":"synthetic-sink"}
        else:result={"issue-vote":issue_vote,"assemble-certificate":assemble_certificate,"commit-certificate":commit_certificate}[args.mode](args,policy)
        print(core.json_bytes({"candidateResult":result,"externalAuthorityActivated":False}).decode())
        return 0
    except (OSError,ValueError,TypeError,KeyError,sqlite3.Error,subprocess.SubprocessError):
        print("Fencing operation refused or incomplete. No authority granted.",file=__import__("sys").stderr);return 1


if __name__=="__main__":raise SystemExit(main())
