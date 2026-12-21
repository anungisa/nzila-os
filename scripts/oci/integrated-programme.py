#!/usr/bin/env python3
"""Integrated OCI closeout candidate: anchored local payload resource.

No remote service, real institutional data, institutional authority, or
external freshness is established by this module. Trust anchors are separate
operator inputs; signed attestations are not a trusted clock or proof that a
provider has been disconnected. No live production write.
"""
import argparse
import importlib.util
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
from types import SimpleNamespace

_spec=importlib.util.spec_from_file_location("oci_integrated_fence",Path(__file__).resolve().with_name("writer-fencing.py"))
f=importlib.util.module_from_spec(_spec);_spec.loader.exec_module(f)
core=f.core
sig=f.sig
MAX_PAYLOAD=1024*1024
MAX_RESOURCE_BYTES=32*1024*1024
MAX_REVIEW=1024*1024


def load_anchor(args,checkpoint,policy):
    raw=f.pinned(args.anchor_policy,args.anchor_policy_hash,core.MAX_CHECKPOINT)
    record=core.parse_json(raw)
    core.require(core.exact(record,"version purpose checkpoint epochHash genesisHash resourceRef witnesses threshold publicKeysHash")
        and record["version"]=="1.0.0" and record["purpose"]=="oci-external-resource-anchor-policy"
        and record["checkpoint"]==f.q.checkpoint_pin(checkpoint)
        and record["epochHash"]==policy.config["epochHash"] and record["genesisHash"]==policy.config["genesisHash"]
        and core.ref(record["resourceRef"]) and type(record["threshold"]) is int and record["threshold"]==3)
    witnesses=record["witnesses"]
    core.require(type(witnesses) is list and len(witnesses)==4 and witnesses==sorted(set(witnesses))
        and all(f.q.fingerprint(key) for key in witnesses))
    public=f.pinned(args.anchor_public_keys,record["publicKeysHash"],sig.MAX_KEYRING)
    identities=sig.public_identities(core,public)
    core.require({owner for owner,_,_ in identities}==set(witnesses)
        and len(sig.identity_owners(core,identities,witnesses,require_primary=True))==4)
    history=sig.merge_identities(core,policy.history_identities,identities)
    sig.require_separate_identities(core,history,witnesses,{owner for owner,_,_ in policy.history_identities})
    return SimpleNamespace(config=record,hash=args.anchor_policy_hash,public=public)


def anchor_record(anchor,config_hash,certificate,event,p,previous,challenge):
    core.require(core.digest(challenge) and challenge!=f.ZERO and core.digest(previous))
    return {"version":"1.0.0","purpose":"oci-resource-commit-anchor","anchorPolicyHash":anchor.hash,
        "resourceRef":anchor.config["resourceRef"],"epochHash":anchor.config["epochHash"],
        "genesisHash":anchor.config["genesisHash"],"configHash":config_hash,"certificateHash":core.sha(certificate),
        "eventHash":core.sha(event),"slot":p["slot"],"term":p["term"],"previousHead":p["previousHash"],
        "previousAnchorHash":previous,"challenge":challenge,"operationHash":p["operationHash"],
        "action":p["action"]}


def verify_anchor(proof,anchor,config_hash,certificate,event,p,previous,challenge):
    core.require(0<len(proof)<=f.MAX_CERT)
    envelope=core.parse_json(proof)
    core.require(core.exact(envelope,"version record signatures") and envelope["version"]=="1.0.0")
    raw=f.decode(envelope["record"],core.MAX_CHECKPOINT)
    core.require(raw==core.json_bytes(anchor_record(anchor,config_hash,certificate,event,p,previous,challenge)))
    votes=envelope["signatures"];core.require(type(votes) is list and len(votes)==3)
    with tempfile.TemporaryDirectory(prefix="oci-anchor-verify-") as d:
        paths=[]
        for i,vote in enumerate(votes):
            path=Path(d)/("%d.sig"%i);core.write_exclusive(path,f.decode(vote,sig.MAX_SIGNATURE));paths.append(path)
        core.require(len(sig.verify_detached(core,anchor.public,anchor.config["witnesses"],raw,paths))==3)
    return core.sha(proof)


def prepare_anchor(args,policy,anchor):
    # Prepare exact bytes for EXTERNAL review and signing. Never signs for a
    # witness, claims freshness, or substitutes for independent current pins.
    state,_,_=f.replay_chain(args.chain,policy)
    cert=f.pinned(args.certificate,args.certificate_hash,f.MAX_CERT)
    _,event,p=f.verify_certificate(cert,policy,state)
    raw=core.json_bytes(anchor_record(anchor,policy.hash,cert,event,p,args.expected_anchor,args.challenge))
    core.write_exclusive(args.destination,raw)
    return {"recordHash":core.sha(raw),"externalFreshnessVerified":False}


def assemble_anchor(args,policy,anchor):
    state,_,_=f.replay_chain(args.chain,policy)
    cert=f.pinned(args.certificate,args.certificate_hash,f.MAX_CERT)
    _,event,p=f.verify_certificate(cert,policy,state)
    record=core.json_bytes(anchor_record(anchor,policy.hash,cert,event,p,args.expected_anchor,args.challenge))
    votes=args.anchor_signature;core.require(type(votes) is list and len(votes)==3)
    proof=core.json_bytes({"version":"1.0.0","record":f.encode(record),
        "signatures":[f.encode(core.read_regular(path,sig.MAX_SIGNATURE)) for path in votes]})
    digest=verify_anchor(proof,anchor,policy.hash,cert,event,p,args.expected_anchor,args.challenge)
    core.write_exclusive(args.destination,proof)
    return {"anchorHash":digest,"externalFreshnessVerified":False}


def initialize_resource(path,policy,anchor):
    core.require(policy.config["version"]=="3.0.0" and policy.membership_generation==0)
    conn=f.exclusive_db(path)
    try:
        conn.executescript("""
        PRAGMA journal_mode=DELETE;
        PRAGMA synchronous=FULL;
        CREATE TABLE resource_meta (singleton INTEGER PRIMARY KEY CHECK(singleton=1), config TEXT NOT NULL, anchor_policy TEXT NOT NULL, resource_ref TEXT NOT NULL);
        CREATE TABLE resource_events (slot INTEGER PRIMARY KEY, config TEXT NOT NULL, event_hash TEXT NOT NULL UNIQUE, certificate BLOB NOT NULL,
            anchor_hash TEXT NOT NULL UNIQUE, anchor BLOB NOT NULL, challenge TEXT NOT NULL UNIQUE, payload BLOB);
        CREATE TRIGGER resource_event_no_update BEFORE UPDATE ON resource_events BEGIN SELECT RAISE(ABORT,'immutable resource event'); END;
        CREATE TRIGGER resource_event_no_delete BEFORE DELETE ON resource_events BEGIN SELECT RAISE(ABORT,'immutable resource event'); END;
        """)
        conn.execute("INSERT INTO resource_meta VALUES(1,?,?,?)",(policy.hash,anchor.hash,anchor.config["resourceRef"]))
    finally:conn.close()


def validate_payload(p,payload):
    if p["action"]=="write":
        core.require(type(payload) is bytes and 0<len(payload)<=MAX_PAYLOAD and core.sha(payload)==p["operationHash"])
    else:core.require(payload is None)


def resource_state(conn,policy,anchor):
    core.require(conn.execute("SELECT config,anchor_policy,resource_ref FROM resource_meta").fetchall()==
                 [(policy.hash,anchor.hash,anchor.config["resourceRef"])])
    state=f.initial(policy);prior=policy.ancestral_events
    core.require(len(prior)==state["slot"])
    previous=f.ZERO;total=0;count=0
    for slot,cfg,event_hash,cert,anchor_hash,proof,challenge,payload in conn.execute(
            "SELECT slot,config,event_hash,certificate,anchor_hash,anchor,challenge,payload FROM resource_events ORDER BY slot"):
        count+=1;total+=len(cert)+len(proof)+(len(payload) if payload is not None else 0)
        core.require(count==slot<=f.MAX_SLOTS and total<=MAX_RESOURCE_BYTES)
        if slot<=len(prior):
            expected_cfg,expected_cert,event,p=prior[slot-1]
            core.require(cfg==expected_cfg and cert==expected_cert)
        else:
            core.require(cfg==policy.hash)
            state,event,p=f.verify_certificate(cert,policy,state)
        core.require(p["slot"]==slot and core.sha(event)==event_hash)
        validate_payload(p,payload)
        core.require(verify_anchor(proof,anchor,cfg,cert,event,p,previous,challenge)==anchor_hash)
        previous=anchor_hash
    core.require(count==state["slot"] and count>=len(prior))
    return state,previous,total


def apply_resource(args,policy,anchor):
    cert=f.pinned(args.certificate,args.certificate_hash,f.MAX_CERT)
    proof=f.pinned(args.anchor_receipt,args.anchor_receipt_hash,f.MAX_CERT)
    core.require(core.digest(args.expected_head) and core.digest(args.expected_anchor))
    path=getattr(args,"payload",None)
    payload=core.read_regular(path,MAX_PAYLOAD) if path is not None else None
    conn=f.connect(args.resource)
    try:
        conn.execute("BEGIN IMMEDIATE")
        state,previous,total=resource_state(conn,policy,anchor)
        core.require(state["head"]==args.expected_head and previous==args.expected_anchor)
        next_state,event,p=f.verify_certificate(cert,policy,state)
        validate_payload(p,payload)
        digest=verify_anchor(proof,anchor,policy.hash,cert,event,p,previous,args.challenge)
        core.require(total+len(cert)+len(proof)+(len(payload) if payload is not None else 0)<=MAX_RESOURCE_BYTES)
        conn.execute("INSERT INTO resource_events VALUES(?,?,?,?,?,?,?,?)",
            (p["slot"],policy.hash,core.sha(event),cert,digest,proof,args.challenge,payload))
        conn.commit()
    finally:conn.close()
    return {"head":next_state["head"],"anchorHash":digest,"slot":next_state["slot"],"term":next_state["term"],
        "payloadCommitted":p["action"]=="write","configurationSealed":next_state["sealed"],
        "independentAnchorPinsMatched":True,"externalFreshnessVerified":False,
        "distributedExclusivityVerified":False,"writeAuthorityGranted":False}


def adopt_resource(args,old,successor,anchor):
    core.require(successor.config["version"]=="4.0.0" and successor.config["previousConfigHash"]==old.hash
        and successor.membership_generation==old.membership_generation+1)
    conn=f.connect(args.resource)
    try:
        conn.execute("BEGIN IMMEDIATE")
        previous_state,previous_anchor,_=resource_state(conn,old,anchor)
        seed=f.initial(successor)
        core.require(previous_state["sealed"] and previous_state["head"]==args.expected_head==seed["head"]
            and previous_anchor==args.expected_anchor and previous_state["slot"]==seed["slot"]
            and previous_state["term"]==seed["term"] and previous_state["operations"]==seed["operations"])
        # Existing events and payloads are never deleted or copied to a new
        # resource. The verified new policy must account for the exact old
        # certificate bytes and independent anchor chain.
        conn.execute("UPDATE resource_meta SET config=? WHERE singleton=1",(successor.hash,))
        state,verified_anchor,_=resource_state(conn,successor,anchor)
        core.require(state==seed and verified_anchor==previous_anchor)
        conn.commit()
    finally:conn.close()
    return {"activeCandidateConfig":successor.hash,"head":state["head"],"anchorHash":verified_anchor,
        "retainedOperationCount":len(state["operations"]),"externalFreshnessVerified":False,
        "productionResourceEnforcementVerified":False,"writeAuthorityGranted":False}


def review_obligations(args,checkpoint,policy):
    # Independent register pin and exact one-for-one reconciliation. This
    # checks signed documentary dispositions, not enforceability or settlement.
    inventory_raw=f.pinned(args.obligation_inventory,args.obligation_inventory_hash,MAX_REVIEW)
    inventory=core.parse_json(inventory_raw)
    core.require(core.exact(inventory,"version purpose checkpoint epochHash obligations") and inventory["version"]=="1.0.0"
        and inventory["purpose"]=="oci-obligation-inventory" and inventory["checkpoint"]==f.q.checkpoint_pin(checkpoint)
        and inventory["epochHash"]==policy.config["epochHash"])
    obligations=inventory["obligations"];core.require(type(obligations) is list and len(obligations)<=1000)
    refs={}
    for row in obligations:
        core.require(core.exact(row,"obligationRef evidenceHash") and core.ref(row["obligationRef"])
            and core.digest(row["evidenceHash"]) and row["evidenceHash"]!=f.ZERO and row["obligationRef"] not in refs)
        refs[row["obligationRef"]]=row["evidenceHash"]
    core.require(list(refs)==sorted(refs))
    raw=f.pinned(args.obligation_review,args.obligation_review_hash,MAX_REVIEW)
    review=core.parse_json(raw)
    core.require(core.exact(review,"version purpose checkpoint epochHash configHash inventoryHash dispositions")
        and review["version"]=="1.0.0" and review["purpose"]=="oci-obligation-reconciliation"
        and review["checkpoint"]==inventory["checkpoint"] and review["epochHash"]==inventory["epochHash"]
        and review["configHash"]==policy.hash and review["inventoryHash"]==args.obligation_inventory_hash)
    dispositions=review["dispositions"];core.require(type(dispositions) is list and len(dispositions)==len(refs))
    seen=[];counts={"carried":0,"settled-evidence":0,"disputed":0}
    for row in dispositions:
        core.require(core.exact(row,"obligationRef originalEvidenceHash disposition dispositionEvidenceHash accountableRef")
            and row["obligationRef"] in refs and row["originalEvidenceHash"]==refs[row["obligationRef"]]
            and row["disposition"] in counts and core.digest(row["dispositionEvidenceHash"])
            and row["dispositionEvidenceHash"]!=f.ZERO and core.ref(row["accountableRef"]))
        seen.append(row["obligationRef"]);counts[row["disposition"]]+=1
    core.require(seen==list(refs))
    signers,public=sig.load_policy(core,f.q.fingerprint,f.q.checkpoint_pin,
        SimpleNamespace(signing_policy=args.review_policy,signing_policy_hash=args.review_policy_hash,
                        signing_public_keys=args.review_public_keys),checkpoint,[])
    identities=sig.merge_identities(core,policy.history_identities,sig.public_identities(core,public))
    sig.require_separate_identities(core,identities,signers,{owner for owner,_,_ in policy.history_identities})
    core.require(len(sig.verify_detached(core,public,signers,raw,args.review_signature))>=2)
    return {"inventoryHash":args.obligation_inventory_hash,"reviewHash":args.obligation_review_hash,
        "reconciledCount":len(refs),"dispositions":counts,"documentaryReviewVerified":True,
        "institutionalCompletenessVerified":False,"legalSettlementVerified":False,"operationalAcceptance":False}


EXERCISE_FILES=("authority-and-scope.json","provider-isolation.json","custody-observation.json",
    "recovery-verification.json","semantic-validation.json","resource-fencing.json",
    "obligation-reconciliation.json","timing-and-loss.json","exceptions.json","independent-review.json")


def review_disconnected_evidence(args,checkpoint,policy):
    """Verify signed documentary integrity; no assertion of physical execution."""
    limits=core.parse_json(f.pinned(args.exercise_limits,args.exercise_limits_hash,core.MAX_CHECKPOINT))
    core.require(core.exact(limits,"version purpose checkpoint epochHash configHash maxRtoSeconds maxRpoSeconds")
        and limits["version"]=="1.0.0" and limits["purpose"]=="oci-exercise-acceptance-limits"
        and limits["checkpoint"]==f.q.checkpoint_pin(checkpoint) and limits["epochHash"]==policy.config["epochHash"]
        and limits["configHash"]==policy.hash
        and all(type(limits[k]) is int and 0<=limits[k]<=31536000 for k in ("maxRtoSeconds","maxRpoSeconds")))
    raw=f.pinned(args.exercise_review,args.exercise_review_hash,MAX_REVIEW)
    report=core.parse_json(raw)
    core.require(core.exact(report,"version purpose checkpoint epochHash genesisHash configHash exerciseHash limitsHash exerciseRef startedAtUnix recoveredAtUnix disruptionAtUnix lastRecoveredWriteUnix files scope")
        and report["version"]=="1.0.0" and report["purpose"]=="oci-disconnected-evidence-review"
        and report["checkpoint"]==limits["checkpoint"] and report["epochHash"]==limits["epochHash"]
        and report["genesisHash"]==policy.config["genesisHash"] and report["configHash"]==policy.hash
        and report["exerciseHash"]==policy.config["exerciseHash"] and report["limitsHash"]==args.exercise_limits_hash
        and report["scope"]=="institution-run-evidence-only" and core.ref(report["exerciseRef"]))
    for k in ("startedAtUnix","recoveredAtUnix","disruptionAtUnix","lastRecoveredWriteUnix"):
        core.require(type(report[k]) is int and 946684800<=report[k]<=4102444800)
    core.require(report["lastRecoveredWriteUnix"]<=report["disruptionAtUnix"]<=report["startedAtUnix"]<=report["recoveredAtUnix"])
    rto=report["recoveredAtUnix"]-report["disruptionAtUnix"]
    rpo=report["disruptionAtUnix"]-report["lastRecoveredWriteUnix"]
    core.require(rto<=limits["maxRtoSeconds"] and rpo<=limits["maxRpoSeconds"])
    files=report["files"];core.require(type(files) is list and len(files)==len(EXERCISE_FILES))
    core.require(core.stat.S_ISDIR(args.exercise_evidence.lstat().st_mode)
        and {path.name for path in args.exercise_evidence.iterdir()}==set(EXERCISE_FILES))
    names=[]
    for row in files:
        core.require(core.exact(row,"name sha256") and row["name"] in EXERCISE_FILES
            and core.digest(row["sha256"]) and row["sha256"]!=f.ZERO)
        names.append(row["name"])
        data=f.pinned(args.exercise_evidence/row["name"],row["sha256"],MAX_REVIEW)
        core.require(type(core.parse_json(data)) is dict)
    core.require(names==sorted(EXERCISE_FILES))
    signers,public=sig.load_policy(core,f.q.fingerprint,f.q.checkpoint_pin,
        SimpleNamespace(signing_policy=args.review_policy,signing_policy_hash=args.review_policy_hash,
                        signing_public_keys=args.review_public_keys),checkpoint,[])
    identities=sig.merge_identities(core,policy.history_identities,sig.public_identities(core,public))
    sig.require_separate_identities(core,identities,signers,{owner for owner,_,_ in policy.history_identities})
    core.require(len(sig.verify_detached(core,public,signers,raw,args.review_signature))>=2)
    return {"exerciseReviewHash":args.exercise_review_hash,"documentaryIntegrityVerified":True,
        "reportedRtoSeconds":rto,"reportedRpoSeconds":rpo,"reportedLimitsSatisfied":True,
        "physicalIsolationVerified":False,"independentHumanCustodyVerified":False,
        "semanticRestorationVerified":False,"externalExecutionVerified":False,"operationalAcceptance":False}


def main():
    parser=argparse.ArgumentParser(description=__doc__);sub=parser.add_subparsers(dest="mode",required=True)
    for mode in ("init-resource","prepare-anchor","assemble-anchor","apply-resource","adopt-resource","review-obligations","review-disconnected-evidence"):
        p=sub.add_parser(mode)
        for name in ("checkpoint","config","public-keys"):p.add_argument("--"+name,type=Path,required=True)
        p.add_argument("--config-hash",required=True);p.add_argument("--transition-package",type=Path);p.add_argument("--transition-package-hash")
        if mode not in ("review-obligations","review-disconnected-evidence"):
            for name in ("anchor-policy","anchor-public-keys"):p.add_argument("--"+name,type=Path,required=True)
            p.add_argument("--anchor-policy-hash",required=True)
        if mode in ("init-resource","apply-resource","adopt-resource"):p.add_argument("--resource",type=Path,required=True)
        if mode in ("prepare-anchor","assemble-anchor","apply-resource"):
            p.add_argument("--certificate",type=Path,required=True)
            for name in ("certificate-hash","expected-anchor","challenge"):p.add_argument("--"+name,required=True)
        if mode in ("prepare-anchor","assemble-anchor"):
            for name in ("chain","destination"):p.add_argument("--"+name,type=Path,required=True)
        if mode=="assemble-anchor":p.add_argument("--anchor-signature",type=Path,action="append",required=True)
        if mode=="apply-resource":
            p.add_argument("--anchor-receipt",type=Path,required=True);p.add_argument("--anchor-receipt-hash",required=True)
            p.add_argument("--expected-head",required=True);p.add_argument("--payload",type=Path)
        if mode=="adopt-resource":
            for name in ("old-config","old-public-keys"):p.add_argument("--"+name,type=Path,required=True)
            for name in ("old-config-hash","expected-head","expected-anchor"):p.add_argument("--"+name,required=True)
            p.add_argument("--old-transition-package",type=Path);p.add_argument("--old-transition-package-hash")
        if mode=="review-obligations":
            for name in ("obligation-inventory","obligation-review"):p.add_argument("--"+name,type=Path,required=True)
            for name in ("obligation-inventory-hash","obligation-review-hash"):p.add_argument("--"+name,required=True)
        if mode=="review-disconnected-evidence":
            for name in ("exercise-limits","exercise-review","exercise-evidence"):p.add_argument("--"+name,type=Path,required=True)
            for name in ("exercise-limits-hash","exercise-review-hash"):p.add_argument("--"+name,required=True)
        if mode in ("review-obligations","review-disconnected-evidence"):
            for name in ("review-policy","review-public-keys"):p.add_argument("--"+name,type=Path,required=True)
            p.add_argument("--review-policy-hash",required=True)
            p.add_argument("--review-signature",type=Path,action="append",required=True)
    args=parser.parse_args();os.umask(0o077)
    try:
        checkpoint=core.load(args.checkpoint,core.MAX_CHECKPOINT);policy=f.load_config(args,checkpoint)
        if args.mode=="review-obligations":result=review_obligations(args,checkpoint,policy)
        elif args.mode=="review-disconnected-evidence":result=review_disconnected_evidence(args,checkpoint,policy)
        else:
            anchor=load_anchor(args,checkpoint,policy)
            if args.mode=="init-resource":
                initialize_resource(args.resource,policy,anchor);result={"initialized":"synthetic-payload-resource"}
            elif args.mode=="adopt-resource":
                old=f.load_config(SimpleNamespace(config=args.old_config,config_hash=args.old_config_hash,public_keys=args.old_public_keys,
                    transition_package=args.old_transition_package,transition_package_hash=args.old_transition_package_hash),checkpoint)
                result=adopt_resource(args,old,policy,anchor)
            else:result={"prepare-anchor":prepare_anchor,"assemble-anchor":assemble_anchor,"apply-resource":apply_resource}[args.mode](args,policy,anchor)
        print(core.json_bytes({"candidateResult":result,"externalAuthorityActivated":False}).decode())
        return 0
    except (OSError,ValueError,TypeError,KeyError,sqlite3.Error,subprocess.SubprocessError):
        print("Integrated closeout operation refused or incomplete. No acceptance claimed.",file=__import__("sys").stderr);return 1


if __name__=="__main__":raise SystemExit(main())
