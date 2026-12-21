#!/usr/bin/env python3
"""OCI independent anchor witness candidate, with durable monotonic state.

Run each witness in a separate trust/storage domain. This local reference does
not establish that the domains are independent, nonrollback, or live. A fresh
nonce must originate with the verifier, and an attestation is a point-in-time
observation, not a distributed lock or authorization to write production data.
"""
import argparse
import importlib.util
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile

_spec=importlib.util.spec_from_file_location("oci_anchor_programme",Path(__file__).resolve().with_name("integrated-programme.py"))
program=importlib.util.module_from_spec(_spec);_spec.loader.exec_module(program)
f=program.f;core=f.core;sig=f.sig


def verified_history(args,policy,anchor):
    state,_,events=f.replay_chain(args.chain,policy)
    complete=list(policy.ancestral_events)+[(policy.hash,cert,event,p) for cert,event,p in events]
    raw=core.read_regular(args.anchor_history,f.MAX_CHAIN)
    proofs=core.parse_json(raw)
    core.require(type(proofs) is list and len(proofs)==len(complete)==state["slot"])
    previous=f.ZERO;rows=[];challenges=set()
    for i,((config,cert,event,p),encoded) in enumerate(zip(complete,proofs),1):
        proof=f.decode(encoded,f.MAX_CERT)
        envelope=core.parse_json(proof)
        core.require(type(envelope) is dict and "record" in envelope)
        record=f.decode(envelope["record"],core.MAX_CHECKPOINT);value=core.parse_json(record)
        core.require(type(value) is dict and "challenge" in value)
        challenge=value["challenge"]
        core.require(core.digest(challenge) and challenge not in challenges and p["slot"]==i)
        challenges.add(challenge)
        digest=program.verify_anchor(proof,anchor,config,cert,event,p,previous,challenge)
        rows.append((i,config,core.sha(event),digest,core.sha(record),challenge))
        previous=digest
    return state,previous,rows


def initialize_witness(path,anchor,witness):
    core.require(witness in anchor.config["witnesses"])
    conn=f.exclusive_db(path)
    try:
        conn.executescript("""
        PRAGMA journal_mode=DELETE;
        PRAGMA synchronous=FULL;
        CREATE TABLE witness_meta (singleton INTEGER PRIMARY KEY CHECK(singleton=1), policy TEXT NOT NULL, witness TEXT NOT NULL, resource TEXT NOT NULL);
        CREATE TABLE observed (slot INTEGER PRIMARY KEY, config TEXT NOT NULL, head TEXT NOT NULL, anchor_hash TEXT NOT NULL UNIQUE, record_hash TEXT NOT NULL, challenge TEXT NOT NULL UNIQUE);
        CREATE TABLE reservations (slot INTEGER PRIMARY KEY, record_hash TEXT NOT NULL, raw BLOB NOT NULL, challenge TEXT NOT NULL UNIQUE);
        CREATE TABLE head_requests (challenge TEXT PRIMARY KEY, record_hash TEXT NOT NULL, raw BLOB NOT NULL);
        CREATE TRIGGER observed_no_update BEFORE UPDATE ON observed BEGIN SELECT RAISE(ABORT,'immutable observed head'); END;
        CREATE TRIGGER observed_no_delete BEFORE DELETE ON observed BEGIN SELECT RAISE(ABORT,'immutable observed head'); END;
        CREATE TRIGGER reservations_no_update BEFORE UPDATE ON reservations BEGIN SELECT RAISE(ABORT,'immutable anchor reservation'); END;
        CREATE TRIGGER reservations_no_delete BEFORE DELETE ON reservations BEGIN SELECT RAISE(ABORT,'immutable anchor reservation'); END;
        CREATE TRIGGER requests_no_update BEFORE UPDATE ON head_requests BEGIN SELECT RAISE(ABORT,'immutable head request'); END;
        CREATE TRIGGER requests_no_delete BEFORE DELETE ON head_requests BEGIN SELECT RAISE(ABORT,'immutable head request'); END;
        """)
        conn.execute("INSERT INTO witness_meta VALUES(1,?,?,?)",(anchor.hash,witness,anchor.config["resourceRef"]))
    finally:conn.close()


def synchronize(conn,anchor,witness,rows):
    core.require(conn.execute("SELECT policy,witness,resource FROM witness_meta").fetchall()==
                 [(anchor.hash,witness,anchor.config["resourceRef"])])
    retained=conn.execute("SELECT slot,config,head,anchor_hash,record_hash,challenge FROM observed ORDER BY slot").fetchall()
    core.require(len(retained)<=len(rows) and retained==rows[:len(retained)])
    for row in rows[len(retained):]:
        reserved=conn.execute("SELECT record_hash,challenge FROM reservations WHERE slot=?",(row[0],)).fetchone()
        core.require(reserved is None or reserved==(row[4],row[5]))
        conn.execute("INSERT INTO observed VALUES(?,?,?,?,?,?)",row)
    core.require(conn.execute("SELECT COUNT(*) FROM observed").fetchone()[0]==len(rows))


def sign_bytes(raw,witness,home,anchor,destination):
    core.require(core.stat.S_ISDIR(home.lstat().st_mode))
    with tempfile.TemporaryDirectory(prefix="oci-anchor-witness-sign-") as directory:
        root=Path(directory);data=root/"data";signature=root/"signature";core.write_exclusive(data,raw)
        subprocess.run(["gpg","--no-options","--homedir",str(home.resolve()),"--batch","--no-tty",
            "--disable-dirmngr","--no-auto-key-retrieve","--no-auto-key-import","--local-user",witness+"!",
            "--digest-algo","SHA256","--output",str(signature),"--detach-sign",str(data)],
            check=True,capture_output=True,timeout=30)
        sig._verify_detached(core,anchor.public,[witness],raw,[signature],None,1)
        core.write_exclusive(destination,core.read_regular(signature,sig.MAX_SIGNATURE))


def reserve_anchor(args,policy,anchor):
    core.require(args.witness in anchor.config["witnesses"])
    state,previous,rows=verified_history(args,policy,anchor)
    core.require(previous==args.expected_anchor)
    cert=f.pinned(args.certificate,args.certificate_hash,f.MAX_CERT)
    _,event,p=f.verify_certificate(cert,policy,state)
    raw=core.json_bytes(program.anchor_record(anchor,policy.hash,cert,event,p,previous,args.challenge))
    digest=core.sha(raw)
    conn=f.connect(args.witness_store)
    try:
        conn.execute("BEGIN IMMEDIATE")
        synchronize(conn,anchor,args.witness,rows)
        core.require(conn.execute("SELECT 1 FROM observed WHERE challenge=?",(args.challenge,)).fetchone() is None)
        core.require(conn.execute("SELECT 1 FROM head_requests WHERE challenge=?",(args.challenge,)).fetchone() is None)
        existing=conn.execute("SELECT record_hash,raw,challenge FROM reservations WHERE slot=?",(p["slot"],)).fetchone()
        if existing is None:
            core.require(conn.execute("SELECT 1 FROM reservations WHERE slot>? OR challenge=?",(p["slot"],args.challenge)).fetchone() is None)
            conn.execute("INSERT INTO reservations VALUES(?,?,?,?)",(p["slot"],digest,raw,args.challenge))
        else:core.require(existing==(digest,raw,args.challenge))
        conn.commit()
    finally:conn.close()
    # The reservation is committed BEFORE any signature is released.
    sign_bytes(raw,args.witness,args.gpg_home,anchor,args.destination)
    return {"reservedSlot":p["slot"],"recordHash":digest,"externalFreshnessVerified":False,"writeAuthorityGranted":False}


def head_record(anchor,policy,state,previous,challenge):
    core.require(core.digest(challenge) and challenge!=f.ZERO)
    return {"version":"1.0.0","purpose":"oci-latest-head-observation","anchorPolicyHash":anchor.hash,
            "resourceRef":anchor.config["resourceRef"],"configHash":policy.hash,"epochHash":anchor.config["epochHash"],
            "slot":state["slot"],"term":state["term"],"head":state["head"],"anchorHash":previous,
            "sealed":state["sealed"],"challenge":challenge}


def attest_head(args,policy,anchor):
    core.require(args.witness in anchor.config["witnesses"])
    state,previous,rows=verified_history(args,policy,anchor)
    raw=core.json_bytes(head_record(anchor,policy,state,previous,args.challenge))
    digest=core.sha(raw)
    conn=f.connect(args.witness_store)
    try:
        conn.execute("BEGIN IMMEDIATE")
        synchronize(conn,anchor,args.witness,rows)
        # Pending next-slot reservation means we cannot attest to a stable
        # current head, even if the sender withholds its certificate.
        core.require(conn.execute("SELECT 1 FROM reservations WHERE slot>?",(state["slot"],)).fetchone() is None)
        core.require(conn.execute("SELECT 1 FROM observed WHERE challenge=?",(args.challenge,)).fetchone() is None)
        core.require(conn.execute("SELECT 1 FROM reservations WHERE challenge=?",(args.challenge,)).fetchone() is None)
        existing=conn.execute("SELECT record_hash,raw FROM head_requests WHERE challenge=?",(args.challenge,)).fetchone()
        if existing is None:
            core.require(conn.execute("SELECT COUNT(*) FROM head_requests").fetchone()[0]<4096)
            conn.execute("INSERT INTO head_requests VALUES(?,?,?)",(args.challenge,digest,raw))
        else:core.require(existing==(digest,raw))
        conn.commit()
    finally:conn.close()
    sign_bytes(raw,args.witness,args.gpg_home,anchor,args.destination)
    return {"headObservationHash":digest,"observedSlot":state["slot"],"externalFreshnessVerified":False}


def verify_head_signatures(raw,signatures,anchor):
    core.require(type(signatures) is list and len(signatures)==3)
    with tempfile.TemporaryDirectory(prefix="oci-head-quorum-") as directory:
        paths=[]
        for i,value in enumerate(signatures):
            path=Path(directory)/("%d.sig"%i);core.write_exclusive(path,f.decode(value,sig.MAX_SIGNATURE));paths.append(path)
        core.require(len(sig.verify_detached(core,anchor.public,anchor.config["witnesses"],raw,paths))==3)


def assemble_head(args,policy,anchor):
    state,previous,_=verified_history(args,policy,anchor)
    raw=core.json_bytes(head_record(anchor,policy,state,previous,args.challenge))
    signatures=[f.encode(core.read_regular(path,sig.MAX_SIGNATURE)) for path in args.witness_signature]
    verify_head_signatures(raw,signatures,anchor)
    proof=core.json_bytes({"version":"1.0.0","record":f.encode(raw),"signatures":signatures})
    core.write_exclusive(args.destination,proof)
    return {"headProofHash":core.sha(proof),"slot":state["slot"],"externalFreshnessVerified":False}


def check_resource_head(args,policy,anchor):
    proof=f.pinned(args.head_proof,args.head_proof_hash,f.MAX_CERT)
    envelope=core.parse_json(proof)
    core.require(core.exact(envelope,"version record signatures") and envelope["version"]=="1.0.0")
    raw=f.decode(envelope["record"],core.MAX_CHECKPOINT)
    conn=f.connect(args.resource)
    try:
        conn.execute("BEGIN")
        state,previous,_=program.resource_state(conn,policy,anchor)
        core.require(raw==core.json_bytes(head_record(anchor,policy,state,previous,args.challenge)))
        verify_head_signatures(raw,envelope["signatures"],anchor)
    finally:conn.close()
    return {"resourceHeadMatched":True,"observedSlot":state["slot"],"anchorHash":previous,
            "challengeMatched":True,"externalFreshnessVerified":False,
            "distributedExclusivityVerified":False,"writeAuthorityGranted":False}


def main():
    parser=argparse.ArgumentParser(description=__doc__);sub=parser.add_subparsers(dest="mode",required=True)
    for mode in ("init-witness","reserve-anchor","attest-head","assemble-head","check-resource-head"):
        p=sub.add_parser(mode)
        for name in ("checkpoint","config","public-keys","anchor-policy","anchor-public-keys"):p.add_argument("--"+name,type=Path,required=True)
        for name in ("config-hash","anchor-policy-hash"):p.add_argument("--"+name,required=True)
        p.add_argument("--transition-package",type=Path);p.add_argument("--transition-package-hash")
        if mode in ("init-witness","reserve-anchor","attest-head"):
            p.add_argument("--witness",required=True);p.add_argument("--witness-store",type=Path,required=True)
        if mode in ("reserve-anchor","attest-head"):p.add_argument("--gpg-home",type=Path,required=True)
        if mode in ("reserve-anchor","attest-head","assemble-head"):
            for name in ("chain","anchor-history","destination"):p.add_argument("--"+name,type=Path,required=True)
        if mode!="init-witness":p.add_argument("--challenge",required=True)
        if mode=="reserve-anchor":
            p.add_argument("--certificate",type=Path,required=True)
            for name in ("certificate-hash","expected-anchor"):p.add_argument("--"+name,required=True)
        if mode=="assemble-head":p.add_argument("--witness-signature",type=Path,action="append",required=True)
        if mode=="check-resource-head":
            p.add_argument("--resource",type=Path,required=True);p.add_argument("--head-proof",type=Path,required=True)
            p.add_argument("--head-proof-hash",required=True)
    args=parser.parse_args();os.umask(0o077)
    try:
        checkpoint=core.load(args.checkpoint,core.MAX_CHECKPOINT);policy=f.load_config(args,checkpoint)
        anchor=program.load_anchor(args,checkpoint,policy)
        if args.mode=="init-witness":initialize_witness(args.witness_store,anchor,args.witness);result={"initialized":"local-anchor-witness"}
        else:result={"reserve-anchor":reserve_anchor,"attest-head":attest_head,"assemble-head":assemble_head,
                     "check-resource-head":check_resource_head}[args.mode](args,policy,anchor)
        print(core.json_bytes({"candidateResult":result,"externalAuthorityActivated":False}).decode());return 0
    except (OSError,ValueError,TypeError,KeyError,sqlite3.Error,subprocess.SubprocessError):
        print("Anchor witness refused or incomplete. No authority granted.",file=__import__("sys").stderr);return 1


if __name__=="__main__":raise SystemExit(main())
