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


def verify_archive_exercise(args,checkpoint):
    record=q.read_pinned_record(args.custody_record,args.custody_hash,checkpoint)
    current=journal.inspect(core,args.publication_store,args.publication_hash,q.checkpoint_pin(checkpoint),args.signing_policy_hash,q.history_commitment)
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
        # Exclusive destination creation; incomplete output has no receipt.
        args.destination.mkdir(mode=0o700)
        for name,_ in tree_files(root):
            path=args.destination/name;path.parent.mkdir(mode=0o700,parents=True,exist_ok=True);os.link(root/name,path)
    return {"transportHash":args.transport_hash,"fileCount":len(index["files"]),"totalBytes":index["totalBytes"]}


def timestamp_verify(args):
    # Exact RFC3161 response and independent TSA CA pin; external trust
    # establishment is mandatory. No caller-selected fake clock.
    evidence=pin(core.read_regular(args.evidence,MAX_INDEX),args.evidence_hash)
    response=pin(core.read_regular(args.timestamp,MAX_TIMESTAMP),args.timestamp_hash)
    trust=pin(core.read_regular(args.tsa_ca,MAX_TIMESTAMP),args.tsa_ca_hash)
    with tempfile.TemporaryDirectory(prefix="oci-timestamp-") as directory:
        root=Path(directory)
        for name,data in (("evidence",evidence),("response.tsr",response),("ca.pem",trust)):core.write_exclusive(root/name,data)
        cmd=["openssl","ts","-verify","-data",str(root/"evidence"),"-in",str(root/"response.tsr"),"-CAfile",str(root/"ca.pem")]
        result=subprocess.run(cmd,capture_output=True,timeout=30,check=False)
        core.require(result.returncode==0 and b"Verification: OK" in result.stdout)
        result=subprocess.run(["openssl","ts","-reply","-in",str(root/"response.tsr"),"-text"],capture_output=True,timeout=30)
        core.require(result.returncode==0 and len(result.stdout)<=MAX_TIMESTAMP)
        # OpenSSL provides the authenticated UTC genTime after verification.
        import datetime
        match=re.search(rb"^Time stamp: (.+) GMT$",result.stdout,re.MULTILINE)
        core.require(match is not None)
        value=match[1].decode("ascii")
        value=re.sub(r"\.\d+","",value)
        instant=datetime.datetime.strptime(value,"%b %d %H:%M:%S %Y").replace(tzinfo=datetime.timezone.utc)
        return int(instant.timestamp())


def main():
    parser=argparse.ArgumentParser(description=__doc__);modes=parser.add_subparsers(dest="mode",required=True)
    for mode in ("export-exercises","replay-exercises","verify-archive-exercise","pack-segments","unpack-segments"):
        sub=modes.add_parser(mode);sub.add_argument("--checkpoint",required=True,type=Path);sub.add_argument("--destination",required=True,type=Path)
        if mode in ("export-exercises","replay-exercises","verify-archive-exercise"):
            sub.add_argument("--publication-store",required=True,type=Path)
            for name in ("publication-hash","signing-policy-hash"):sub.add_argument("--"+name,required=True)
        if mode in ("export-exercises","replay-exercises"):
            sub.add_argument("--exercise-hash",required=True);sub.add_argument("--epoch-hash");sub.add_argument("--epoch-genesis-hash")
        if mode in ("replay-exercises","unpack-segments"):
            sub.add_argument("--transport",type=Path,required=True);sub.add_argument("--transport-hash",required=True)
        if mode=="pack-segments":sub.add_argument("--source",required=True,type=Path)
        if mode=="verify-archive-exercise":
            for name in ("archive","custody-record","restorations"):sub.add_argument("--"+name,type=Path,required=True)
            sub.add_argument("--custody-hash",required=True);sub.add_argument("--exercise-ref",required=True)
    stamp=modes.add_parser("verify-timestamp")
    for name in ("evidence","timestamp","tsa-ca"):
        stamp.add_argument("--"+name,type=Path,required=True);stamp.add_argument("--"+name+"-hash",required=True)
    args=parser.parse_args();os.umask(0o077)
    try:
        if args.mode=="verify-timestamp":print(core.json_bytes({"verifiedTimestampUnix":timestamp_verify(args),"historicalKeyValidityProven":False}).decode())
        else:
            checkpoint=core.load(args.checkpoint,core.MAX_CHECKPOINT)
            result={"export-exercises":export_exercises,"replay-exercises":replay_exercises,"verify-archive-exercise":verify_archive_exercise,
                    "pack-segments":pack_segments,"unpack-segments":unpack_segments}[args.mode](args,checkpoint)
            print(core.json_bytes({"candidateResult":result,"externalAuthorityActivated":False}).decode())
        return 0
    except (OSError,ValueError,TypeError,KeyError,RecursionError,sqlite3.Error,subprocess.TimeoutExpired):
        print("Closeout operation refused or incomplete. No acceptance claimed.",file=sys.stderr);return 1


if __name__=="__main__":sys.exit(main())
