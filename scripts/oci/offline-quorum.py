#!/usr/bin/env python3
"""OCI candidate two-of-three offline recovery. No new cryptographic primitive."""
import argparse
import base64
import binascii
from contextlib import contextmanager
from contextvars import ContextVar
import shutil
import importlib.util
from itertools import combinations
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sqlite3
import sys
import tempfile
import threading
from types import SimpleNamespace

# Use the reviewed sibling file even under Python isolated mode.
spec = importlib.util.spec_from_file_location("oci_offline_restore",
                                               Path(__file__).resolve().with_name("offline-restore.py"))
core = importlib.util.module_from_spec(spec)
spec.loader.exec_module(core)
signature_spec = importlib.util.spec_from_file_location("oci_custody_signatures",
                                               Path(__file__).resolve().with_name("custody_signatures.py"))
custody_signatures = importlib.util.module_from_spec(signature_spec)
signature_spec.loader.exec_module(custody_signatures)
publication_spec = importlib.util.spec_from_file_location("oci_custody_publication",
                                               Path(__file__).resolve().with_name("custody_publication.py"))
custody_publication = importlib.util.module_from_spec(publication_spec)
publication_spec.loader.exec_module(custody_publication)
MAX_OUTER = core.MAX_CIPHERTEXT + 2 * 1024 * 1024
MAX_CATALOG = 32 * 1024
MAX_RECORD = 256 * 1024
MAX_GENERATION = 1000
MAX_HISTORY_RECORDS = 1000
MAX_HISTORY_BYTES = 64 * 1024 * 1024
CHANGES = ("initialize", "planned_replacement", "compromise_replacement", "full_rotation")


# Recursive reconstruction previously nested temporary directories under
# each intermediate destination. SQLite's VFS path limit can be reached
# well before the operating system's filesystem path limit. Keep scratch
# siblings under one private, same-filesystem operation root instead.
# Never use an unrelated directory, share an operation root across threads,
# or replace exclusive hard-link publication with overwrite/copy semantics.
_workspace_root=ContextVar("oci_private_workspace_root",default=None)


@contextmanager
def private_workspace(parent):
    parent=Path(parent).resolve(strict=True)
    core.require(parent.is_dir())
    active=_workspace_root.get()
    if active is not None and parent.is_relative_to(active):
        core.require(parent.stat().st_dev==active.stat().st_dev)
        with tempfile.TemporaryDirectory(prefix="w-",dir=active) as directory:
            yield directory
    else:
        with tempfile.TemporaryDirectory(prefix=".oci-",dir=parent) as directory:
            root=Path(directory).resolve(strict=True)
            token=_workspace_root.set(root)
            try:yield directory
            finally:_workspace_root.reset(token)


def fingerprint(value):
    return type(value) is str and re.fullmatch(r"[0-9A-F]{40}", value) is not None


def pair_names(keys):
    return [(i, inner, outer) for i, (inner, outer) in enumerate(combinations(keys, 2))]


def with_cipher(raw, home, key, encrypt, limit):
    # Only ciphertext goes into this anonymous local temporary file.
    # Its parent filesystem must be under institutional custody.
    with tempfile.TemporaryFile(mode="w+b") as stream:
        stream.write(raw)
        stream.seek(0)
        return core.run_gpg(stream, home, key, encrypt, output_limit=limit)


def checkpoint_pin(checkpoint):
    core.require(core.exact(checkpoint, "institutionId workbookId manifestHash requiredKinds"))
    core.require(core.ref(checkpoint["institutionId"]) and core.ref(checkpoint["workbookId"])
                 and core.digest(checkpoint["manifestHash"]))
    kinds = checkpoint["requiredKinds"]
    core.require(type(kinds) is list and 0 < len(kinds) <= len(core.KINDS)
                 and all(type(k) is str and k in core.KINDS for k in kinds)
                 and len(set(kinds)) == len(kinds))
    return {**checkpoint, "requiredKinds": sorted(kinds)}


def inspect_catalog(catalog, checkpoint):
    core.require(core.exact(catalog, "version policy checkpoint keys pairs"))
    core.require(catalog["version"] == "1.0.0" and catalog["policy"] == "two_distinct_keys_of_three")
    core.require(catalog["checkpoint"] == checkpoint_pin(checkpoint))
    keys = catalog["keys"]
    core.require(type(keys) is list and len(keys) == 3 and all(fingerprint(k) for k in keys)
                 and len(set(keys)) == 3 and keys == sorted(keys))
    pairs = catalog["pairs"]
    core.require(type(pairs) is list and len(pairs) == 3)
    for (i, inner, outer), pair in zip(pair_names(keys), pairs):
        core.require(core.exact(pair, "index inner outer path innerHash outerHash"))
        core.require(type(pair["index"]) is int and pair["index"] == i
                     and pair["inner"] == inner and pair["outer"] == outer
                     and pair["path"] == "pair-" + str(i) + ".gpg"
                     and core.digest(pair["innerHash"]) and core.digest(pair["outerHash"]))
    return pairs


def create(args, checkpoint):
    keys = sorted(args.recipient)
    core.require(len(keys) == 3 and len(set(keys)) == 3 and all(fingerprint(k) for k in keys))
    core.require(not os.path.samefile(args.bundle, args.checkpoint))
    raw = core.read_regular(args.bundle, core.MAX_BUNDLE)
    core.verify(core.parse_json(raw), checkpoint)
    # Validate before creating any destination. Use the quiescent original
    # bundle for the first encryption; never stage another plaintext file.
    # Archive creation can leave a partial private directory on I/O failure.
    args.destination.mkdir(mode=0o700, parents=False, exist_ok=False)
    catalog = {"version":"1.0.0", "policy":"two_distinct_keys_of_three",
               "checkpoint":checkpoint_pin(checkpoint), "keys":keys, "pairs":[]}
    with args.bundle.open("rb") as source:
        for i, inner, outer in pair_names(keys):
            source.seek(0)
            core.require(source.read(core.MAX_BUNDLE+1) == raw)
            source.seek(0)
            inner_bytes = core.run_gpg(source, args.gpg_home, inner, True)
            outer_bytes = with_cipher(inner_bytes, args.gpg_home, outer, True, MAX_OUTER)
            path = "pair-" + str(i) + ".gpg"
            core.write_exclusive(args.destination / path, outer_bytes)
            catalog["pairs"].append({"index":i,"inner":inner,"outer":outer,"path":path,
                                     "innerHash":core.sha(inner_bytes),"outerHash":core.sha(outer_bytes)})
    inspect_catalog(catalog, checkpoint)
    for pair in catalog["pairs"]:
        core.require(core.sha(core.read_regular(args.destination/pair["path"], MAX_OUTER)) == pair["outerHash"])
    data = core.json_bytes(catalog)
    core.write_exclusive(args.destination/"catalog.json", data)
    # This is a value to retain and authenticate through an independent
    # institutional channel, not an authenticated signature.
    print("Candidate catalog SHA-256: " + core.sha(data))


def inspect_record(record, checkpoint):
    fields="version checkpoint generation previousRecordHash catalogHash keys retiredKeys change authorityRef"
    core.require(type(record) is dict and record.get("version") in ("1.0.0","2.0.0"))
    if record["version"]=="2.0.0":fields+=" recoveryPublicKeys"
    core.require(core.exact(record,fields))
    core.require(record["checkpoint"] == checkpoint_pin(checkpoint)
                 and type(record["generation"]) is int and 1 <= record["generation"] <= MAX_GENERATION
                 and core.digest(record["catalogHash"]) and core.ref(record["authorityRef"])
                 and record["change"] in CHANGES)
    keys, retired = record["keys"], record["retiredKeys"]
    core.require(type(keys) is list and len(keys) == 3 and all(fingerprint(k) for k in keys)
                 and len(set(keys)) == 3 and keys == sorted(keys))
    core.require(type(retired) is list and len(retired) <= 3*(record["generation"]-1)
                 and all(fingerprint(k) for k in retired) and len(set(retired)) == len(retired)
                 and retired == sorted(retired) and not set(keys).intersection(retired))
    if record["generation"] == 1:
        core.require(record["previousRecordHash"] is None and record["change"] == "initialize" and not retired)
    else:
        core.require(core.digest(record["previousRecordHash"]) and record["change"] != "initialize"
                     and len(retired) >= record["generation"]-1)
    custody_signatures.recovery_identities(core,record)
    return record


def validate_transition(previous, record, previous_hash):
    core.require(record["generation"] == previous["generation"] + 1
                 and record["previousRecordHash"] == previous_hash
                 and record["catalogHash"] != previous["catalogHash"])
    core.require(previous["version"]!="2.0.0" or record["version"]=="2.0.0")
    if record["version"]=="2.0.0":
        custody_signatures.merge_identities(core,custody_signatures.recovery_identities(core,previous),
                                             custody_signatures.recovery_identities(core,record))
    removed = set(previous["keys"])-set(record["keys"])
    added = set(record["keys"])-set(previous["keys"])
    count = 3 if record["change"] == "full_rotation" else 1
    core.require(record["change"] != "initialize"
                 and len(removed) == len(added) == count
                 and not set(record["keys"]).intersection(previous["retiredKeys"])
                 and record["retiredKeys"] == sorted(set(previous["retiredKeys"]).union(removed)))
    return removed


def history_commitment(hashes):
    return core.sha(json.dumps(["oci-custody-history-v1", sorted(hashes)],
                              separators=(",",":"), ensure_ascii=True).encode("ascii"))


def inspect_lineage(history, expected_inventory, expected_head, checkpoint,
                    resolution_path=None, expected_resolution=None):
    core.require(core.digest(expected_inventory) and core.digest(expected_head))
    core.require((resolution_path is None) == (expected_resolution is None))
    # The independent inventory commitment covers the exact supplied set.
    # Quiescent trusted local directory; no claim of discovering hidden records.
    core.require(core.stat.S_ISDIR(history.lstat().st_mode))
    records, total = {}, 0
    with os.scandir(history) as entries:
        for entry in entries:
            core.require(len(records) < MAX_HISTORY_RECORDS
                         and re.fullmatch(r"[a-f0-9]{64}\.json", entry.name) is not None)
            digest = entry.name[:-5]
            raw = core.read_regular(history/entry.name, MAX_RECORD)
            total += len(raw)
            core.require(total <= MAX_HISTORY_BYTES and core.sha(raw) == digest
                         and digest not in records)
            records[digest] = inspect_record(core.parse_json(raw), checkpoint)
    core.require(bool(records) and history_commitment(records) == expected_inventory)
    genesis = [digest for digest, record in records.items() if record["generation"] == 1]
    core.require(len(genesis) == 1)
    parents, compromised = set(), set()
    for digest, record in records.items():
        if record["generation"] == 1:
            continue
        predecessor = record["previousRecordHash"]
        core.require(predecessor in records)
        removed = validate_transition(records[predecessor], record, predecessor)
        parents.add(predecessor)
        if record["change"] == "compromise_replacement":
            compromised.update(removed)
    heads = sorted(set(records)-parents)
    core.require(expected_head in heads)
    # Every edge decreases generation toward the sole genesis, excluding
    # cycles and disconnected chains. No implicit choice among competing tips.
    if len(heads) == 1:
        core.require(resolution_path is None)
    else:
        core.require(resolution_path is not None and core.digest(expected_resolution))
        raw = core.read_regular(resolution_path, MAX_RECORD)
        core.require(core.sha(raw) == expected_resolution)
        resolution = core.parse_json(raw)
        core.require(core.exact(resolution, "version checkpoint inventoryHash selectedHead rejectedHeads authorityRef")
                     and resolution["version"] == "1.0.0"
                     and resolution["checkpoint"] == checkpoint_pin(checkpoint)
                     and resolution["inventoryHash"] == expected_inventory
                     and resolution["selectedHead"] == expected_head
                     and resolution["rejectedHeads"] == [head for head in heads if head != expected_head]
                     and core.ref(resolution["authorityRef"]))
    # Conservative fail-closed compromise disposition: an active key reported
    # compromised anywhere in the pinned graph cannot survive adjudication.
    core.require(not set(records[expected_head]["keys"]).intersection(compromised))
    selected_ancestors = []
    cursor = expected_head
    while cursor is not None:
        selected_ancestors.append(cursor)
        cursor = records[cursor]["previousRecordHash"]
    identities=custody_signatures.merge_identities(core,*(custody_signatures.recovery_identities(core,record) for record in records.values()))
    recovery_keys=sorted({key for record in records.values() for key in record["keys"]+record["retiredKeys"]})
    known={finger for _,finger,_ in identities}
    custody_signatures.require_separate_identities(core,identities,records[expected_head]["keys"],compromised)
    return {"recoveryIdentities":identities,"recoveryIdentityComplete":set(recovery_keys).issubset(known),
            "recordHashes":sorted(records),"selectedAncestors":selected_ancestors,
            "recordCount":len(records),"headCount":len(heads),
            "selectedHead":expected_head,"resolutionPresent":resolution_path is not None,
            "authorityVerified":False,
            "recoveryKeys":sorted({key for record in records.values()
                                    for key in record["keys"]+record["retiredKeys"]})}


def add_lineage_arguments(parser):
    parser.add_argument("--history", type=Path)
    parser.add_argument("--history-hash")
    parser.add_argument("--resolution", type=Path)
    parser.add_argument("--resolution-hash")


SIGNATURE_OPTIONS = ("signing_policy","signing_policy_hash","signing_public_keys",
                     "publication","publication_hash","publication_signature")


def signature_arguments_present(args):
    return any(getattr(args, name, None) is not None for name in SIGNATURE_OPTIONS)


def add_signature_arguments(parser):
    parser.add_argument("--signing-policy", type=Path)
    parser.add_argument("--signing-policy-hash")
    parser.add_argument("--signing-public-keys", type=Path)
    parser.add_argument("--publication", type=Path)
    parser.add_argument("--publication-hash")
    parser.add_argument("--publication-signature", type=Path, action="append")


def check_lineage_arguments(args, checkpoint):
    core.require((args.history is None) == (args.history_hash is None)
                 and (args.resolution is None) == (args.resolution_hash is None))
    if args.history is None:
        core.require(args.resolution is None and not signature_arguments_present(args))
        return
    core.require(core.digest(args.custody_hash))
    result = inspect_lineage(args.history, args.history_hash, args.custody_hash, checkpoint,
                    args.resolution, args.resolution_hash)
    if signature_arguments_present(args):
        core.require(all(getattr(args, name, None) is not None for name in SIGNATURE_OPTIONS))
        result["signatures"] = custody_signatures.verify(core, fingerprint, checkpoint_pin, args, checkpoint,
                                  result["recoveryKeys"])
        check_recovery_identity_roles(result,result["signatures"]["keyIdentities"],result["signatures"]["policySigners"])
    return result


def check_recovery_identity_roles(result,signing_identities,signers):
    identities=custody_signatures.merge_identities(core,result["recoveryIdentities"],signing_identities)
    custody_signatures.require_separate_identities(core,identities,signers,result["recoveryKeys"])
    return identities


def read_pinned_record(path, expected, checkpoint):
    core.require(core.digest(expected))
    data = core.read_regular(path, MAX_RECORD)
    core.require(core.sha(data) == expected)
    return inspect_record(core.parse_json(data), checkpoint)


def inspect_archive(path, expected, checkpoint):
    core.require(core.digest(expected))
    core.require_directory(path, {"catalog.json", "pair-0.gpg", "pair-1.gpg", "pair-2.gpg"})
    raw = core.read_regular(path/"catalog.json", MAX_CATALOG)
    core.require(core.sha(raw) == expected)
    catalog = core.parse_json(raw)
    for pair in inspect_catalog(catalog, checkpoint):
        cipher = core.read_regular(path/pair["path"], MAX_OUTER)
        core.require(bool(cipher) and core.sha(cipher) == pair["outerHash"])
    return catalog


def prepare_record(args, checkpoint):
    # A structural candidate, not an authority grant or active-record
    # publication. An institution must separately authenticate/adopt its hash.
    core.require(core.ref(args.authority_ref))
    has_previous = args.previous_record is not None and args.previous_hash is not None
    core.require((args.previous_record is None) == (args.previous_hash is None))
    core.require(has_previous == (args.change != "initialize"))
    catalog = inspect_archive(args.archive, args.catalog_hash, checkpoint)
    keys = catalog["keys"]
    record = {"version":"1.0.0","checkpoint":checkpoint_pin(checkpoint),
              "generation":1,"previousRecordHash":None,"catalogHash":args.catalog_hash,
              "keys":keys,"retiredKeys":[],"change":args.change,"authorityRef":args.authority_ref}
    if has_previous:
        previous = read_pinned_record(args.previous_record, args.previous_hash, checkpoint)
        removed = set(previous["keys"])-set(keys)
        added = set(keys)-set(previous["keys"])
        expected_count = 3 if args.change == "full_rotation" else 1
        core.require(len(removed) == len(added) == expected_count
                     and not set(keys).intersection(previous["retiredKeys"])
                     and previous["catalogHash"] != args.catalog_hash)
        record.update(generation=previous["generation"]+1, previousRecordHash=args.previous_hash,
                      retiredKeys=sorted(set(previous["retiredKeys"]).union(removed)))
    public_path=getattr(args,"recovery_public_keys",None)
    if public_path is not None:
        public=core.read_regular(public_path,128*1024)
        record.update(version="2.0.0",recoveryPublicKeys=base64.b64encode(public).decode("ascii"))
    inspect_record(record, checkpoint)
    if has_previous:
        validate_transition(previous, record, args.previous_hash)
    raw = core.json_bytes(record)
    core.write_exclusive(args.destination, raw)
    print("Candidate custody record SHA-256: " + core.sha(raw))
    print("Separate institutional adoption and current-hash distribution required.")


def check_managed_anchor(args, catalog, checkpoint):
    # Legacy candidate commands remain available, but are not current-policy
    # operations. Only an independently current anchor makes rollback visible.
    core.require((args.custody_record is None) == (args.custody_hash is None))
    if args.custody_record is not None:
        record = read_pinned_record(args.custody_record, args.custody_hash, checkpoint)
        core.require(record["catalogHash"] == args.catalog_hash and record["keys"] == catalog["keys"])
    if getattr(args, "history", None) is not None or getattr(args, "history_hash", None) is not None or getattr(args, "resolution", None) is not None or getattr(args, "resolution_hash", None) is not None or signature_arguments_present(args) or getattr(args,"publication_store",None) is not None:
        core.require(args.custody_record is not None)
        result = check_lineage_arguments(args, checkpoint)
        if getattr(args, "publication_store", None) is not None:
            core.require(result is not None and "signatures" in result)
            current = custody_publication.inspect_operational(core,args.publication_store,args.publication_hash,
                            checkpoint_pin(checkpoint),args.signing_policy_hash,history_commitment)
            core.require(current["sequence"]>0)


def operate(args, checkpoint):
    core.require(core.digest(args.catalog_hash))
    data = core.read_regular(args.catalog, MAX_CATALOG)
    core.require(core.sha(data) == args.catalog_hash)
    catalog = core.parse_json(data)
    pairs = inspect_catalog(catalog, checkpoint)
    check_managed_anchor(args, catalog, checkpoint)
    core.require(0 <= args.pair < len(pairs))
    pair = pairs[args.pair]
    if args.mode == "unwrap":
        cipher = core.read_regular(args.input, MAX_OUTER)
        core.require(core.sha(cipher) == pair["outerHash"])
        inner = with_cipher(cipher, args.gpg_home, pair["outer"], False, core.MAX_CIPHERTEXT)
        core.require(core.sha(inner) == pair["innerHash"])
        core.write_exclusive(args.destination, inner)
        print("Outer layer removed; inner ciphertext matches pinned catalog. No plaintext recovered.")
    else:
        inner = core.read_regular(args.input, core.MAX_CIPHERTEXT)
        core.require(core.sha(inner) == pair["innerHash"])
        raw = with_cipher(inner, args.gpg_home, pair["inner"], False, core.MAX_BUNDLE)
        manifest, decoded, manifest_hash, total = core.verify(core.parse_json(raw), checkpoint)
        core.restore_verified(manifest, decoded, manifest_hash, total, args.destination)
        print("Restored bytes match independent commitment. Institutional authority and continuity remain unverified.")


def adopt_publication(args,checkpoint,result,evidence=None):
    prior_options=(args.previous_signing_policy,args.previous_signing_policy_hash,
                   args.previous_signing_public_keys,args.previous_publication_signature)
    version=core.parse_json(result["signatures"]["publicationBytes"])["version"]
    rotating=version=="3.0.0"
    for role,required in (("emergency",version in ("4.0.0","5.0.0","6.0.0","8.0.0")),("successor",version in ("4.0.0","6.0.0"))):
        options=[getattr(args,role+"_"+suffix) for suffix in ("signing_policy","signing_policy_hash","signing_public_keys","publication_signature")]
        core.require(all(x is not None for x in options) if required else all(x is None for x in options))
    core.require(all(x is not None for x in prior_options) if rotating else all(x is None for x in prior_options))
    if rotating:
        result["signatures"]=custody_signatures.verify_transition(core,fingerprint,checkpoint_pin,
                                        args,checkpoint,result["recoveryKeys"])
    if version in ("4.0.0","5.0.0","6.0.0","8.0.0"):
        result["signatures"]=custody_signatures.verify_emergency(core,fingerprint,checkpoint_pin,args,checkpoint,result["recoveryKeys"])
    proof=result["signatures"]
    role_signers=set(proof["policySigners"])
    for role in ("previous","emergency","successor"):
        path=getattr(args,role+"_signing_policy",None)
        if path is not None:role_signers.update(core.load(path,core.MAX_CHECKPOINT)["signers"])
    check_recovery_identity_roles(result,proof["keyIdentities"],role_signers)
    digest=custody_publication.append_verified(core,args.publication_store,
             args.expected_previous_publication,result["signatures"]["publicationBytes"],
             args.publication_hash,checkpoint_pin(checkpoint),args.signing_policy_hash,
             result,history_commitment,previous_policy=result["signatures"].get("previousPolicyHash"),
             emergency_policy=result["signatures"].get("emergencyPolicyHash"),
             successor_policy=result["signatures"].get("successorPolicyHash"),evidence=evidence)
    return digest


MAX_TRANSPORT_BYTES=128*1024*1024
MAX_TRANSPORT_ENTRIES=20000


def transport_preflight(root):
    # Quiescent private filesystem, no symlinks, no archive extraction.
    total=count=0
    stack=[root]
    while stack:
        directory=stack.pop()
        core.require(core.stat.S_ISDIR(directory.lstat().st_mode))
        with os.scandir(directory) as entries:
            for entry in entries:
                count+=1
                core.require(count<=MAX_TRANSPORT_ENTRIES)
                meta=entry.stat(follow_symlinks=False)
                if core.stat.S_ISDIR(meta.st_mode):
                    stack.append(Path(entry.path))
                else:
                    core.require(core.stat.S_ISREG(meta.st_mode))
                    total+=meta.st_size
                    core.require(total<=MAX_TRANSPORT_BYTES)


def evidence_paths(name):
    if name=="publication.json":return core.MAX_CHECKPOINT
    if name=="resolution.json":return MAX_RECORD
    if re.fullmatch(r"history/[a-f0-9]{64}\.json",name):return MAX_RECORD
    if re.fullmatch(r"(current|previous|emergency|successor)/policy\.json",name):return core.MAX_CHECKPOINT
    if re.fullmatch(r"(current|previous|emergency|successor)/public\.gpg",name):return custody_signatures.MAX_KEYRING
    if re.fullmatch(r"(current|previous|emergency|successor)/signature-[123]\.sig",name):return custody_signatures.MAX_SIGNATURE
    raise ValueError("unexpected evidence path")


def capture_event_inputs(args):
    files={};total=0
    def add(name,path):
        nonlocal total
        core.require(name not in files)
        raw=core.read_regular(path,evidence_paths(name))
        total+=len(raw)
        core.require(total<=custody_publication.MAX_EVIDENCE*3//4)
        files[name]=base64.b64encode(raw).decode("ascii")
    add("publication.json",args.publication)
    core.require(core.stat.S_ISDIR(args.history.lstat().st_mode))
    for item in args.history.iterdir():
        core.require(len(files)<=MAX_HISTORY_RECORDS)
        add("history/"+item.name,item)
    if args.resolution is not None:add("resolution.json",args.resolution)
    for role in ("current","previous","emergency","successor"):
        prefix="" if role=="current" else role+"_"
        values=[getattr(args,prefix+suffix,None) for suffix in
                ("signing_policy","signing_policy_hash","signing_public_keys","publication_signature")]
        if all(x is None for x in values):continue
        core.require(all(x is not None for x in values) and 2<=len(values[3])<=3)
        add(role+"/policy.json",values[0]);add(role+"/public.gpg",values[2])
        for i,path in enumerate(values[3],1):add(role+"/signature-%d.sig"%i,path)
    raw=core.json_bytes(files)
    core.require(len(raw)<=custody_publication.MAX_EVIDENCE)
    return raw


def materialize_evidence(root,evidence,expected_publication):
    files=core.parse_json(evidence)
    core.require(type(files) is dict and "publication.json" in files and len(files)<=MAX_HISTORY_RECORDS+25)
    decoded={};total=0
    for name,encoded in files.items():
        limit=evidence_paths(name)
        core.require(type(encoded) is str and len(encoded)<=4*((limit+2)//3))
        raw=base64.b64decode(encoded,validate=True)
        core.require(len(raw)<=limit)
        total+=len(raw)
        core.require(total<=custody_publication.MAX_EVIDENCE*3//4)
        decoded[name]=raw
    core.require(decoded["publication.json"]==expected_publication)
    root.mkdir(mode=0o700)
    for name,raw in decoded.items():
        path=root/name
        path.parent.mkdir(mode=0o700,exist_ok=True)
        core.write_exclusive(path,raw)


def publish_with_evidence(args,checkpoint):
    # Snapshot inputs first; verification and persistence use the same private
    # bytes. No caller-provided "verified" receipt is accepted.
    evidence=capture_event_inputs(args)
    publication=core.read_regular(args.publication,core.MAX_CHECKPOINT)
    core.require(core.sha(publication)==args.publication_hash)
    record=core.parse_json(publication)
    core.require(record["signingPolicyHash"]==args.signing_policy_hash
                 and record["custodyHead"]==args.custody_hash and record["historyHash"]==args.history_hash
                 and record["resolutionHash"]==args.resolution_hash)
    for role,field in (("previous","previousSigningPolicyHash"),("emergency","emergencySigningPolicyHash"),("successor","successorSigningPolicyHash")):
        # v5/v8 bind the outgoing policy without requiring its signature.
        if role=="previous" and record["version"] in ("5.0.0","8.0.0"):
            core.require(getattr(args,role+"_signing_policy_hash",None) is None)
        else:
            core.require(getattr(args,role+"_signing_policy_hash",None)==record.get(field))
    with tempfile.TemporaryDirectory(prefix="oci-publication-input-") as directory:
        root=Path(directory)/"event"
        materialize_evidence(root,evidence,publication)
        return transport_event(root,args.publication_hash,checkpoint,args.publication_store,args.expected_previous_publication)


def export_publications(args,checkpoint):
    entries=custody_publication.evidence_snapshot(core,args.publication_store,args.final_publication_hash,
                  checkpoint_pin(checkpoint),args.final_policy_hash,history_commitment)
    # Exclusive output directory. Index is the completion marker, written
    # last. A failed or interrupted export is never a valid replay package.
    args.destination.mkdir(mode=0o700)
    try:
        for i,(digest,raw,evidence) in enumerate(entries,1):
            core.require(core.sha(raw)==digest)
            materialize_evidence(args.destination/("%04d"%i),evidence,raw)
        transport_preflight(args.destination)
        index=core.json_bytes({"version":"1.0.0","purpose":"oci-publication-transport",
                    "checkpoint":checkpoint_pin(checkpoint),"publications":[row[0] for row in entries]})
        core.write_exclusive(args.destination/"index.json",index)
    except BaseException:
        shutil.rmtree(args.destination)
        raise
    print("Candidate transport index SHA-256: "+core.sha(index))
    print("Separate authorization and independent signature replay required before transfer or adoption.")
    return core.sha(index)


def transport_event(root,digest,checkpoint,store,expected):
    raw=core.read_regular(root/"publication.json",core.MAX_CHECKPOINT)
    core.require(core.sha(raw)==digest)
    record=core.parse_json(raw)
    core.require(type(record) is dict and record.get("version") in ("2.0.0","3.0.0","4.0.0","5.0.0","6.0.0","7.0.0","8.0.0"))
    version=record["version"]
    core.require(core.digest(record.get("signingPolicyHash")) and core.digest(record.get("custodyHead"))
                 and core.digest(record.get("historyHash")) and "resolutionHash" in record
                 and (record["resolutionHash"] is None or core.digest(record["resolutionHash"])))
    roles={"current":record["signingPolicyHash"]}
    if version=="3.0.0":roles["previous"]=record.get("previousSigningPolicyHash")
    if version in ("4.0.0","5.0.0","6.0.0","8.0.0"):roles["emergency"]=record.get("emergencySigningPolicyHash")
    if version in ("4.0.0","6.0.0"):roles["successor"]=record.get("successorSigningPolicyHash")
    core.require(all(core.digest(x) for x in roles.values()))
    names={"publication.json","history",*roles}
    if record["resolutionHash"] is not None:names.add("resolution.json")
    core.require_directory(root,names)
    args=SimpleNamespace(publication=root/"publication.json",publication_hash=digest,
           custody_hash=record["custodyHead"],history=root/"history",history_hash=record["historyHash"],
           resolution=root/"resolution.json" if record["resolutionHash"] else None,
           resolution_hash=record["resolutionHash"],publication_store=store,expected_previous_publication=expected)
    for role in ("current","previous","emergency","successor"):
        prefix="" if role=="current" else role+"_"
        for suffix in ("signing_policy","signing_policy_hash","signing_public_keys","publication_signature"):
            setattr(args,prefix+suffix,None)
        if role not in roles:continue
        directory=root/role
        core.require(core.stat.S_ISDIR(directory.lstat().st_mode))
        names={entry.name for entry in directory.iterdir()}
        required={"policy.json","public.gpg","signature-1.sig","signature-2.sig"}
        core.require(names==required or names==required|{"signature-3.sig"})
        setattr(args,prefix+"signing_policy",directory/"policy.json")
        setattr(args,prefix+"signing_policy_hash",roles[role])
        setattr(args,prefix+"signing_public_keys",directory/"public.gpg")
        setattr(args,prefix+"publication_signature",[directory/name for name in sorted(names) if name.endswith(".sig")])
    result=check_lineage_arguments(args,checkpoint)
    core.require(result is not None and "signatures" in result)
    return adopt_publication(args,checkpoint,result,evidence=capture_event_inputs(args))


def replay_publications(args,checkpoint):
    # Full replay from a separately authenticated genesis policy. No trust in
    # the sender's SQLite database, signature-verification flags or receipts.
    core.require(core.digest(args.genesis_policy_hash) and core.digest(args.final_policy_hash)
                 and core.digest(args.final_publication_hash) and core.digest(args.transport_hash))
    transport_preflight(args.transport)
    index_bytes=core.read_regular(args.transport/"index.json",256*1024)
    core.require(core.sha(index_bytes)==args.transport_hash)
    index=core.parse_json(index_bytes)
    core.require(core.exact(index,"version purpose checkpoint publications")
                 and index["version"]=="1.0.0" and index["purpose"]=="oci-publication-transport"
                 and index["checkpoint"]==checkpoint_pin(checkpoint))
    hashes=index["publications"]
    core.require(type(hashes) is list and 0<len(hashes)<=custody_publication.MAX_EVENTS
                 and all(core.digest(x) for x in hashes) and len(set(hashes))==len(hashes)
                 and hashes[-1]==args.final_publication_hash)
    folders=["%04d"%i for i in range(1,len(hashes)+1)]
    core.require_directory(args.transport,{"index.json",*folders})
    first=core.parse_json(core.read_regular(args.transport/folders[0]/"publication.json",core.MAX_CHECKPOINT))
    core.require(type(first) is dict and first.get("version")=="2.0.0"
                 and first.get("signingPolicyHash")==args.genesis_policy_hash)
    # Optional independently pinned local prefix: never replace a divergent
    # journal. Existing journal is read-only and never overwritten.
    local=(args.local_store,args.local_publication_hash,args.local_policy_hash)
    core.require(all(x is None for x in local) or all(x is not None for x in local))
    if args.local_store is not None:
        existing=custody_publication.checkpoint_history(core,args.local_store,args.local_publication_hash,
                 checkpoint_pin(checkpoint),args.local_policy_hash,history_commitment)
        core.require(hashes[:len(existing["hashes"])]==existing["hashes"])
    # Stage privately on the destination filesystem. Atomic no-clobber link
    # only after every event and the final independently pinned state verify.
    with private_workspace(args.destination.parent) as directory:
        store=Path(directory)/"journal.sqlite"
        custody_publication.initialize(core,store)
        expected=custody_publication.ZERO
        for folder,digest in zip(folders,hashes):
            expected=transport_event(args.transport/folder,digest,checkpoint,store,expected)
        custody_publication.inspect(core,store,args.final_publication_hash,checkpoint_pin(checkpoint),
                                    args.final_policy_hash,history_commitment)
        os.link(store,args.destination)
    print("Replayed signed publication journal SHA-256: "+args.final_publication_hash)
    print("Historical signatures rechecked under supplied current key material; legal authority and freshness remain unverified.")


RELEASE_DDL=(
    "CREATE TABLE IF NOT EXISTS release_decisions (grant_hash TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('grant','revoke')), decision_hash TEXT NOT NULL UNIQUE, raw BLOB NOT NULL, proof BLOB NOT NULL, proof_hash TEXT NOT NULL, PRIMARY KEY(grant_hash,action))",
    "CREATE TRIGGER IF NOT EXISTS release_no_update BEFORE UPDATE ON release_decisions BEGIN SELECT RAISE(ABORT,'immutable release'); END",
    "CREATE TRIGGER IF NOT EXISTS release_no_delete BEFORE DELETE ON release_decisions BEGIN SELECT RAISE(ABORT,'immutable release'); END",
)


def release_transport_snapshot(args,checkpoint):
    # Match the exact candidate against retained evidence; index hash alone
    # would not bind the individual policy, signature and history bytes.
    entries=custody_publication.evidence_snapshot(core,args.publication_store,args.final_publication_hash,
               checkpoint_pin(checkpoint),args.final_policy_hash,history_commitment)
    transport_preflight(args.transport)
    expected={"index.json":core.json_bytes({"version":"1.0.0","purpose":"oci-publication-transport",
                      "checkpoint":checkpoint_pin(checkpoint),"publications":[x[0] for x in entries]})}
    for i,(digest,raw,evidence) in enumerate(entries,1):
        files=core.parse_json(evidence)
        core.require(type(files) is dict and "publication.json" in files)
        core.require(base64.b64decode(files["publication.json"],validate=True)==raw and core.sha(raw)==digest)
        for name,encoded in files.items():
            limit=evidence_paths(name)
            core.require(type(encoded) is str and len(encoded)<=4*((limit+2)//3))
            data=base64.b64decode(encoded,validate=True)
            core.require(len(data)<=limit)
            expected["%04d/"%i+name]=data
    tree={}
    for name in expected:
        parts=name.split("/")
        for i in range(len(parts)):
            parent="/".join(parts[:i])
            tree.setdefault(parent,set()).add(parts[i])
    for parent,names in tree.items():
        core.require_directory(args.transport/parent,names)
    manifest=[]
    for name,data in sorted(expected.items()):
        core.require(core.read_regular(args.transport/name,len(data))==data)
        manifest.append([name,len(data),core.sha(data)])
    return core.sha(core.json_bytes(["oci-release-transport-v1",manifest])),expected


def release_transport_digest(args,checkpoint):
    return release_transport_snapshot(args,checkpoint)[0]


def release_decision(args,checkpoint,encrypt=False):
    # Registration is a local authority record, not transfer. Inspection
    # rechecks current state and the exact package; it cannot guarantee
    # freshness at a different replica or reserve a future transmission.
    raw=core.read_regular(args.decision,core.MAX_CHECKPOINT)
    core.require(core.sha(raw)==args.decision_hash and core.digest(args.decision_hash))
    decision=core.parse_json(raw)
    core.require(type(decision) is dict)
    revoking=args.action=="revoke"
    fields="version purpose checkpoint signingPolicyHash publicationHash authorityRef"
    if revoking:
        fields+=" grantHash revocationEvidenceRef"
    else:
        fields+=" transportHash recipientRef recipientKey purposeRef scope releaseId"
    core.require(core.exact(decision,fields) and decision["version"]=="1.0.0"
                 and decision["purpose"]==("oci-release-revocation" if revoking else "oci-release-authorization")
                 and decision["checkpoint"]==checkpoint_pin(checkpoint)
                 and decision["signingPolicyHash"]==args.final_policy_hash==args.signing_policy_hash
                 and decision["publicationHash"]==args.final_publication_hash
                 and core.ref(decision["authorityRef"]))
    if revoking:
        core.require(args.transport is None and args.recipient_ref is None and args.recipient_key is None
                     and args.purpose_ref is None and core.digest(decision["grantHash"])
                     and core.ref(decision["revocationEvidenceRef"]))
        grant=decision["grantHash"]
    else:
        transport_hash,transport_files=release_transport_snapshot(args,checkpoint)
        core.require(args.transport is not None and core.ref(decision["recipientRef"])
                     and fingerprint(decision["recipientKey"]) and core.ref(decision["purposeRef"])
                     and core.ref(decision["releaseId"]) and decision["scope"]=="complete-publication-history"
                     and decision["recipientRef"]==args.recipient_ref
                     and decision["recipientKey"]==args.recipient_key
                     and decision["purposeRef"]==args.purpose_ref
                     and decision["transportHash"]==transport_hash)
        grant=args.decision_hash
    journal=custody_publication
    conn=journal.connect(core,args.publication_store)
    try:
        if args.action=="inspect" and not encrypt:
            conn.execute("PRAGMA query_only=ON")
            conn.execute("BEGIN")
        else:
            conn.execute("BEGIN IMMEDIATE")
        journal.require_operational(core,conn)
        state=journal.read_current(core,conn,args.final_publication_hash,checkpoint_pin(checkpoint),
                                   args.final_policy_hash,history_commitment)
        core.require(state["record"] is not None)
        current=state["record"]
        lineage=inspect_lineage(args.history,current["historyHash"],current["custodyHead"],
                 checkpoint,args.resolution,current["resolutionHash"])
        # Verify and retain a snapshot of the exact proof bytes.
        policy=core.read_regular(args.signing_policy,core.MAX_CHECKPOINT)
        public=core.read_regular(args.signing_public_keys,custody_signatures.MAX_KEYRING)
        core.require(type(args.publication_signature) is list and 2<=len(args.publication_signature)<=3)
        signatures=[core.read_regular(path,custody_signatures.MAX_SIGNATURE) for path in args.publication_signature]
        with tempfile.TemporaryDirectory(prefix="oci-release-proof-") as directory:
            root=Path(directory)
            for name,data in [("policy",policy),("public",public),*[(str(i),data) for i,data in enumerate(signatures)]]:
                core.write_exclusive(root/name,data)
            proof_args=SimpleNamespace(signing_policy=root/"policy",signing_policy_hash=args.signing_policy_hash,
                                       signing_public_keys=root/"public")
            signers,keys=custody_signatures.load_policy(core,fingerprint,checkpoint_pin,proof_args,
                                                       checkpoint,lineage["recoveryKeys"])
            if not revoking:
                core.require(decision["recipientKey"] not in set(signers)|set(lineage["recoveryKeys"]))
            custody_signatures.verify_detached(core,keys,signers,raw,[root/str(i) for i in range(len(signatures))])
        proof=core.json_bytes([base64.b64encode(x).decode("ascii") for x in [policy,public,*signatures]])
        if args.action!="inspect":
            for statement in RELEASE_DDL:conn.execute(statement)
        rows=conn.execute("SELECT action,decision_hash,raw,proof,proof_hash FROM release_decisions WHERE grant_hash=?",(grant,)).fetchall()
        for action,digest,data,stored,stored_hash in rows:
            core.require(core.sha(data)==digest and core.sha(stored)==stored_hash)
        actions={row[0]:row for row in rows}
        if args.action=="register":
            core.require(not actions)
            action="grant"
        elif revoking:
            core.require(set(actions)=={"grant"})
            old=core.parse_json(actions["grant"][2])
            core.require(old["checkpoint"]==decision["checkpoint"] and old["publicationHash"]==decision["publicationHash"]
                         and old["signingPolicyHash"]==decision["signingPolicyHash"])
            action="revoke"
        else:
            core.require(set(actions)=={"grant"} and actions["grant"][2]==raw)
            if encrypt:
                encrypt_release_bytes(args,checkpoint,decision,raw,proof,transport_files,keys,signers,lineage["recoveryKeys"])
            conn.commit()
            print("Local release authorization is registered, current and not revoked. No disclosure performed.")
            return
        conn.execute("INSERT INTO release_decisions VALUES(?,?,?,?,?,?)",
                     (grant,action,args.decision_hash,raw,proof,core.sha(proof)))
        pages=conn.execute("PRAGMA page_count").fetchone()[0]
        page_size=conn.execute("PRAGMA page_size").fetchone()[0]
        core.require(pages*page_size<=journal.MAX_DB)
        conn.commit()
        print("Recorded local release "+action+" SHA-256: "+args.decision_hash)
        print("Independent legal authority, recipient control and external revocation freshness remain unverified.")
    finally:
        conn.close()


def encrypt_release_bytes(args,checkpoint,decision,raw,proof,files,signing_public,signers,recovery_keys):
    """Called only inside the current-grant inspection transaction."""
    key=decision["recipientKey"]
    public=core.read_regular(args.recipient_public_key,custody_signatures.MAX_KEYRING)
    identities=custody_signatures.merge_identities(core,custody_signatures.public_identities(core,public),
                   custody_signatures.public_identities(core,signing_public))
    custody_signatures.identity_owners(core,identities,[key],require_primary=True)
    custody_signatures.require_separate_identities(core,identities,[key],set(signers)|set(recovery_keys))
    # Fixed bounded envelope. The signed grant binds the complete transport;
    # proof accompanies it but does not establish external revocation freshness.
    payload=core.json_bytes({"version":"1.0.0","purpose":"oci-encrypted-release",
             "checkpoint":checkpoint_pin(checkpoint),"grantHash":args.decision_hash,
             "grant":base64.b64encode(raw).decode("ascii"),
             "proof":base64.b64encode(proof).decode("ascii"),
             "files":{name:base64.b64encode(data).decode("ascii") for name,data in sorted(files.items())}})
    core.require(len(payload)<=core.MAX_BUNDLE)
    with tempfile.TemporaryDirectory(prefix="oci-recipient-public-") as directory:
        home=Path(directory)
        bundle=home/"recipient.gpg";core.write_exclusive(bundle,public)
        cmd=["gpg","--no-options","--homedir",str(home),"--batch","--no-tty",
             "--disable-dirmngr","--no-auto-key-retrieve","--no-auto-key-import"]
        def run(*options):
            result=subprocess.run(cmd+list(options),capture_output=True,timeout=30,check=False)
            core.require(result.returncode==0 and len(result.stdout)<=custody_signatures.MAX_STATUS)
            return result.stdout
        listing=run("--with-colons","--import-options","show-only","--dry-run","--import",str(bundle))
        rows=[line.split(b":") for line in listing.splitlines() if b":" in line]
        core.require(not any(row[0] in (b"sec",b"ssb") for row in rows))
        run("--import",str(bundle))
        core.require(not any(line.startswith((b"sec:",b"ssb:")) for line in run("--with-colons","--list-secret-keys").splitlines()))
        rows=[line.split(b":") for line in run("--with-colons","--list-keys").splitlines()]
        primaries=[i for i,row in enumerate(rows) if row[0]==b"pub"]
        core.require(len(primaries)==1)
        i=primaries[0]
        core.require(len(rows[i])>11 and b"e" in rows[i][11] and rows[i][1] not in (b"r",b"e",b"d",b"i")
                     and i+1<len(rows) and rows[i+1][0]==b"fpr" and rows[i+1][9].decode("ascii")==key)
        # Stream from memory through a pipe, no new plaintext file. The
        # reader closes even on GPG failure, unblocking the producer.
        rd,wr=os.pipe()
        errors=[]
        def feed():
            try:
                with os.fdopen(wr,"wb") as stream:stream.write(payload)
            except OSError as error:errors.append(error)
        writer=threading.Thread(target=feed)
        writer.start()
        try:
            with os.fdopen(rd,"rb") as source:
                cipher=core.run_gpg(source,home,key,True)
        finally:
            writer.join()
        core.require(not errors)
    core.write_exclusive(args.destination,cipher)
    print("Recipient-bound ciphertext SHA-256: "+core.sha(cipher))
    print("Local grant checked during encryption; no transmission or external freshness claimed.")


MAX_REVOCATION_CHECKPOINT=256*1024
MAX_RELEASE_GRANTS=1000


def parse_revocation_checkpoint(raw,checkpoint,publication,policy):
    record=core.parse_json(raw)
    core.require(core.exact(record,"version purpose checkpoint publicationHash signingPolicyHash sequence previousCheckpointHash grants revoked")
                 and record["version"]=="1.0.0" and record["purpose"]=="oci-release-revocation-checkpoint"
                 and record["checkpoint"]==checkpoint_pin(checkpoint)
                 and record["publicationHash"]==publication and record["signingPolicyHash"]==policy
                 and core.digest(publication) and core.digest(policy)
                 and type(record["sequence"]) is int and 1<=record["sequence"]<=1000
                 and core.digest(record["previousCheckpointHash"]))
    for name in ("grants","revoked"):
        values=record[name]
        core.require(type(values) is list and len(values)<=MAX_RELEASE_GRANTS
                     and all(core.digest(x) for x in values) and values==sorted(set(values)))
    core.require(set(record["revoked"]).issubset(record["grants"]))
    core.require((record["sequence"]==1)==(record["previousCheckpointHash"]==custody_publication.ZERO))
    return record


def check_revocation_predecessor(record,previous,previous_hash,checkpoint,publication,policy):
    if record["sequence"]==1:
        core.require(previous is None and previous_hash is None)
    else:
        core.require(previous is not None and core.digest(previous_hash)
                     and record["previousCheckpointHash"]==previous_hash)
        raw=core.read_regular(previous,MAX_REVOCATION_CHECKPOINT)
        core.require(core.sha(raw)==previous_hash)
        prior=parse_revocation_checkpoint(raw,checkpoint,publication,policy)
        core.require(record["sequence"]==prior["sequence"]+1
                     and set(prior["grants"]).issubset(record["grants"])
                     and set(prior["revoked"]).issubset(record["revoked"]))


def prepare_revocation_checkpoint(args,checkpoint):
    """Prepare unsigned candidate from one current, consistent registry snapshot."""
    core.require(type(args.sequence) is int and 1<=args.sequence<=1000)
    conn=custody_publication.connect(core,args.publication_store)
    try:
        conn.execute("PRAGMA query_only=ON");conn.execute("BEGIN")
        custody_publication.require_operational(core,conn)
        current=custody_publication.read_current(core,conn,args.final_publication_hash,
                    checkpoint_pin(checkpoint),args.final_policy_hash,history_commitment)
        core.require(current["record"] is not None)
        grants=set();revoked=set()
        # A registry must exist. Missing state is not an empty registry.
        for grant,action,digest,raw,proof,proof_hash in conn.execute(
                    "SELECT grant_hash,action,decision_hash,raw,proof,proof_hash FROM release_decisions ORDER BY grant_hash,action"):
            core.require(core.digest(grant) and core.sha(raw)==digest and core.sha(proof)==proof_hash)
            decision=core.parse_json(raw)
            core.require(type(decision) is dict and decision.get("checkpoint")==checkpoint_pin(checkpoint))
            if decision.get("publicationHash")!=args.final_publication_hash:continue
            core.require(decision.get("signingPolicyHash")==args.final_policy_hash)
            if action=="grant":
                core.require(digest==grant and decision.get("purpose")=="oci-release-authorization")
                grants.add(grant)
            else:
                core.require(action=="revoke" and decision.get("grantHash")==grant
                             and decision.get("purpose")=="oci-release-revocation")
                revoked.add(grant)
            core.require(len(grants)<=MAX_RELEASE_GRANTS and len(revoked)<=MAX_RELEASE_GRANTS)
        record={"version":"1.0.0","purpose":"oci-release-revocation-checkpoint",
                 "checkpoint":checkpoint_pin(checkpoint),"publicationHash":args.final_publication_hash,
                 "signingPolicyHash":args.final_policy_hash,"sequence":args.sequence,
                 "previousCheckpointHash":args.previous_revocation_hash or custody_publication.ZERO,
                 "grants":sorted(grants),"revoked":sorted(revoked)}
        raw=core.json_bytes(record)
        core.require(len(raw)<=MAX_REVOCATION_CHECKPOINT)
        parse_revocation_checkpoint(raw,checkpoint,args.final_publication_hash,args.final_policy_hash)
        check_revocation_predecessor(record,args.previous_revocation_checkpoint,args.previous_revocation_hash,
                   checkpoint,args.final_publication_hash,args.final_policy_hash)
        core.write_exclusive(args.destination,raw)
        conn.commit()
    finally:
        conn.close()
    print("Unsigned revocation checkpoint candidate SHA-256: "+core.sha(raw))
    print("Current governance quorum and independently authenticated distribution required.")


def verify_revocation_checkpoint(args,checkpoint,signers,public):
    # Current and previous pins come from independently authenticated
    # distribution, never from the received package itself.
    raw=core.read_regular(args.revocation_checkpoint,MAX_REVOCATION_CHECKPOINT)
    core.require(core.digest(args.revocation_hash) and core.sha(raw)==args.revocation_hash)
    record=parse_revocation_checkpoint(raw,checkpoint,args.final_publication_hash,args.final_policy_hash)
    check_revocation_predecessor(record,args.previous_revocation_checkpoint,args.previous_revocation_hash,
                               checkpoint,args.final_publication_hash,args.final_policy_hash)
    custody_signatures.verify_detached(core,public,signers,raw,args.revocation_signature)
    core.require(args.grant_hash in record["grants"] and args.grant_hash not in record["revoked"])
    return record


def open_release(args,checkpoint,require_revocation=False):
    """Verify a received envelope and build a new candidate, never activate it."""
    core.require(fingerprint(args.recipient_key) and core.ref(args.recipient_ref)
                 and core.ref(args.purpose_ref) and all(core.digest(x) for x in
                 (args.ciphertext_hash,args.grant_hash,args.genesis_policy_hash,
                  args.final_policy_hash,args.final_publication_hash)))
    cipher=core.read_regular(args.ciphertext,core.MAX_CIPHERTEXT)
    core.require(core.sha(cipher)==args.ciphertext_hash)
    with tempfile.TemporaryFile(mode="w+b") as source:
        source.write(cipher);source.seek(0)
        payload=core.run_gpg(source,args.gpg_home,args.recipient_key,False)
    envelope=core.parse_json(payload)
    core.require(core.exact(envelope,"version purpose checkpoint grantHash grant proof files")
                 and envelope["version"]=="1.0.0" and envelope["purpose"]=="oci-encrypted-release"
                 and envelope["checkpoint"]==checkpoint_pin(checkpoint)
                 and envelope["grantHash"]==args.grant_hash)
    def decode(encoded,limit):
        core.require(type(encoded) is str and len(encoded)<=4*((limit+2)//3))
        data=base64.b64decode(encoded,validate=True)
        core.require(len(data)<=limit)
        return data
    raw=decode(envelope["grant"],core.MAX_CHECKPOINT)
    core.require(core.sha(raw)==args.grant_hash)
    grant=core.parse_json(raw)
    core.require(core.exact(grant,"version purpose checkpoint signingPolicyHash publicationHash authorityRef transportHash recipientRef recipientKey purposeRef scope releaseId")
                 and grant["version"]=="1.0.0" and grant["purpose"]=="oci-release-authorization"
                 and grant["checkpoint"]==checkpoint_pin(checkpoint)
                 and grant["signingPolicyHash"]==args.final_policy_hash
                 and grant["publicationHash"]==args.final_publication_hash
                 and grant["recipientRef"]==args.recipient_ref and grant["recipientKey"]==args.recipient_key
                 and grant["purposeRef"]==args.purpose_ref and grant["scope"]=="complete-publication-history"
                 and core.ref(grant["releaseId"]) and core.ref(grant["authorityRef"])
                 and core.digest(grant["transportHash"]))
    proof=core.parse_json(decode(envelope["proof"],2*1024*1024))
    core.require(type(proof) is list and len(proof) in (4,5))
    proof_bytes=[decode(item,limit) for item,limit in zip(proof,
          [core.MAX_CHECKPOINT,custody_signatures.MAX_KEYRING]+[custody_signatures.MAX_SIGNATURE]*(len(proof)-2))]
    files=envelope["files"]
    core.require(type(files) is dict and 0<len(files)<=MAX_TRANSPORT_ENTRIES and "index.json" in files)
    decoded={};total=0
    for name,encoded in files.items():
        if name=="index.json":
            limit=256*1024
        else:
            match=re.fullmatch(r"([0-9]{4})/(.+)",name)
            core.require(match is not None and 1<=int(match[1])<=custody_publication.MAX_EVENTS)
            limit=evidence_paths(match[2])
        data=decode(encoded,limit);total+=len(data)
        core.require(total<=MAX_TRANSPORT_BYTES)
        decoded[name]=data
    manifest=[[name,len(data),core.sha(data)] for name,data in sorted(decoded.items())]
    core.require(core.sha(core.json_bytes(["oci-release-transport-v1",manifest]))==grant["transportHash"])
    index=core.parse_json(decoded["index.json"])
    core.require(core.exact(index,"version purpose checkpoint publications")
                 and index["version"]=="1.0.0" and index["purpose"]=="oci-publication-transport"
                 and index["checkpoint"]==checkpoint_pin(checkpoint))
    hashes=index["publications"]
    core.require(type(hashes) is list and 0<len(hashes)<=custody_publication.MAX_EVENTS
                 and all(core.digest(x) for x in hashes) and len(set(hashes))==len(hashes)
                 and hashes[-1]==args.final_publication_hash)
    # Private staging contains decrypted evidence; caller must use a trusted
    # protected filesystem. No plaintext is published if verification fails.
    with private_workspace(args.destination.parent) as directory:
        root=Path(directory);transport=root/"transport";transport.mkdir(mode=0o700)
        for name,data in decoded.items():
            path=transport/name;path.parent.mkdir(mode=0o700,parents=True,exist_ok=True);core.write_exclusive(path,data)
        terminal=transport/("%04d"%len(hashes))
        terminal_raw=core.read_regular(terminal/"publication.json",core.MAX_CHECKPOINT)
        core.require(core.sha(terminal_raw)==args.final_publication_hash)
        record=core.parse_json(terminal_raw)
        core.require(type(record) is dict and record.get("signingPolicyHash")==args.final_policy_hash
                     and core.digest(record.get("historyHash")) and core.digest(record.get("custodyHead"))
                     and "resolutionHash" in record)
        lineage=inspect_lineage(terminal/"history",record["historyHash"],record["custodyHead"],checkpoint,
                  terminal/"resolution.json" if record["resolutionHash"] is not None else None,record["resolutionHash"])
        for i,data in enumerate(proof_bytes):core.write_exclusive(root/("proof-%d"%i),data)
        policy_args=SimpleNamespace(signing_policy=root/"proof-0",signing_policy_hash=args.final_policy_hash,
                                    signing_public_keys=root/"proof-1")
        signers,public=custody_signatures.load_policy(core,fingerprint,checkpoint_pin,policy_args,checkpoint,lineage["recoveryKeys"])
        core.require(args.recipient_key not in set(signers)|set(lineage["recoveryKeys"]))
        custody_signatures.verify_detached(core,public,signers,raw,[root/("proof-%d"%i) for i in range(2,len(proof_bytes))])
        if require_revocation:
            verify_revocation_checkpoint(args,checkpoint,signers,public)
        staged=root/"candidate.sqlite"
        replay_publications(SimpleNamespace(transport=transport,transport_hash=core.sha(decoded["index.json"]),
                 genesis_policy_hash=args.genesis_policy_hash,final_policy_hash=args.final_policy_hash,
                 final_publication_hash=args.final_publication_hash,destination=staged,
                 local_store=args.local_store,local_publication_hash=args.local_publication_hash,
                 local_policy_hash=args.local_policy_hash),checkpoint)
        os.link(staged,args.destination)
    print("Verified recipient candidate journal created: "+args.final_publication_hash)
    if require_revocation:
        print("Grant checked against independently pinned signed revocation checkpoint. External freshness and lawful adoption remain unverified.")
    else:
        print("Historical candidate only. Revocation freshness and lawful adoption remain unverified.")


def fork_branch(args,checkpoint,side,store):
    transport=getattr(args,side+"_transport")
    anchor=getattr(args,side+"_publication_hash")
    policy=getattr(args,side+"_policy_hash")
    replay_publications(SimpleNamespace(transport=transport,transport_hash=getattr(args,side+"_index_hash"),
          genesis_policy_hash=args.genesis_policy_hash,final_policy_hash=policy,final_publication_hash=anchor,
          destination=store,local_store=None,local_publication_hash=None,local_policy_hash=None),checkpoint)
    snapshot=custody_publication.checkpoint_history(core,store,anchor,checkpoint_pin(checkpoint),policy,history_commitment)
    digest=release_transport_digest(SimpleNamespace(transport=transport,publication_store=store,
                  final_publication_hash=anchor,final_policy_hash=policy),checkpoint)
    entries=custody_publication.evidence_snapshot(core,store,anchor,checkpoint_pin(checkpoint),policy,history_commitment)
    recovery=set();signers=set();compromised=set();retired=set();records={};identities=();recovery_identities=()
    for _,_,evidence in entries:
        files=core.parse_json(evidence)
        for name,encoded in files.items():
            if name.startswith("history/"):
                record=inspect_record(core.parse_json(base64.b64decode(encoded,validate=True)),checkpoint)
                records[name[8:-5]]=record
                recovery.update(record["keys"]+record["retiredKeys"])
                retired.update(record["retiredKeys"])
                recovery_identities=custody_signatures.merge_identities(core,recovery_identities,custody_signatures.recovery_identities(core,record))
            elif re.fullmatch(r"(current|previous|emergency|successor)/policy\.json",name):
                signing=core.parse_json(base64.b64decode(encoded,validate=True))
                signers.update(signing["signers"])
                public=base64.b64decode(files[name.replace("policy.json","public.gpg")],validate=True)
                core.require(core.sha(public)==signing["publicKeysHash"])
                identities=custody_signatures.merge_identities(core,identities,custody_signatures.public_identities(core,public))
    identities=custody_signatures.merge_identities(core,identities,recovery_identities)
    custody_signatures.require_separate_identities(core,identities,signers,recovery)
    complete=recovery.issubset({finger for _,finger,_ in recovery_identities})
    for record in records.values():
        if record["change"]=="compromise_replacement":
            predecessor=records[record["previousRecordHash"]]
            compromised.update(set(predecessor["keys"])-set(record["keys"]))
    terminal=core.parse_json(entries[-1][1])
    return {"publicationHash":anchor,"signingPolicyHash":policy,"transportHash":digest},snapshot,signers,recovery,compromised,set(records[terminal["custodyHead"]]["keys"]),retired,terminal,identities,complete


def convergence_registry(args,checkpoint,side,branch,root):
    """Independently pinned current branch registry; preserve its exact proof."""
    raw=core.read_regular(getattr(args,side+"_revocation_checkpoint"),MAX_REVOCATION_CHECKPOINT)
    digest=getattr(args,side+"_revocation_hash")
    core.require(core.digest(digest) and core.sha(raw)==digest)
    anchor=branch[0]["publicationHash"];policy_hash=branch[0]["signingPolicyHash"]
    snapshot=parse_revocation_checkpoint(raw,checkpoint,anchor,policy_hash)
    previous=getattr(args,side+"_previous_revocation_checkpoint")
    previous_hash=getattr(args,side+"_previous_revocation_hash")
    check_revocation_predecessor(snapshot,previous,previous_hash,checkpoint,anchor,policy_hash)
    entries=custody_publication.evidence_snapshot(core,root/(side+".sqlite"),anchor,checkpoint_pin(checkpoint),
                                                  policy_hash,history_commitment)
    evidence=core.parse_json(entries[-1][2])
    policy=base64.b64decode(evidence["current/policy.json"],validate=True)
    public=base64.b64decode(evidence["current/public.gpg"],validate=True)
    # Existing verified branch evidence supplies the terminal policy. The
    # checkpoint has its own signatures, never a caller-asserted receipt.
    policy_path=root/(side+"-registry-policy.json");public_path=root/(side+"-registry-public.gpg")
    core.write_exclusive(policy_path,policy);core.write_exclusive(public_path,public)
    signers,keys=custody_signatures.load_policy(core,fingerprint,checkpoint_pin,
            SimpleNamespace(signing_policy=policy_path,signing_policy_hash=policy_hash,signing_public_keys=public_path),
            checkpoint,sorted(branch[3]))
    paths=getattr(args,side+"_revocation_signature")
    core.require(type(paths) is list and 2<=len(paths)<=3)
    copies=[]
    for i,path in enumerate(paths,1):
        copy=root/(side+"-registry-signature-%d.sig"%i)
        core.write_exclusive(copy,core.read_regular(path,custody_signatures.MAX_SIGNATURE));copies.append(copy)
    custody_signatures.verify_detached(core,keys,signers,raw,copies)
    core.write_exclusive(root/(side+"-registry.json"),raw)
    if previous is not None:
        previous_raw=core.read_regular(previous,MAX_REVOCATION_CHECKPOINT)
        core.require(core.sha(previous_raw)==previous_hash)
        core.write_exclusive(root/(side+"-registry-previous.json"),previous_raw)
    return {"publicationHash":anchor,"revocationCheckpointHash":digest},snapshot


def verify_convergence(args,checkpoint,root,left,right,selected,adjudication,adjudicator_signers,adjudicator_public):
    """Verify a bounded new-epoch charter, never install it as live authority."""
    raw=core.read_regular(args.convergence,core.MAX_CHECKPOINT)
    core.require(core.digest(args.convergence_hash) and core.sha(raw)==args.convergence_hash
                 and core.digest(args.new_policy_hash))
    event=core.parse_json(raw)
    fields="version purpose checkpoint adjudicationHash selectedPublicationHash newSigningPolicyHash registryCheckpoints invalidatedGrantHashes retiredSigningKeys retiredRecoveryKeys custodyHead historyHash resolutionHash mandatesDisposition releaseDisposition conflictResolutionRef obligationsReviewRef authorityRef"
    core.require(type(event) is dict and event.get("version") in ("1.0.0","2.0.0"))
    strict=event["version"]=="2.0.0"
    if strict:fields+=" keyIdentities"
    core.require(core.exact(event,fields) and event["purpose"]=="oci-post-fork-convergence"
                 and event["checkpoint"]==checkpoint_pin(checkpoint)
                 and event["adjudicationHash"]==args.decision_hash
                 and event["selectedPublicationHash"]==adjudication["selectedPublicationHash"]
                 and event["newSigningPolicyHash"]==args.new_policy_hash
                 and event["mandatesDisposition"]=="invalidate-all-prior"
                 and event["releaseDisposition"]=="invalidate-all-prior"
                 and core.ref(event["conflictResolutionRef"]) and core.ref(event["obligationsReviewRef"])
                 and core.ref(event["authorityRef"]))
    terminal=selected[7]
    core.require(all(event[name]==terminal[name] for name in ("custodyHead","historyHash","resolutionHash")))
    # No known retired key from either branch may remain active. A separate
    # custody remediation is needed if either branch retired a selected key.
    core.require(not selected[5].intersection(left[6]|right[6]))
    core.require(event["retiredSigningKeys"]==sorted(left[2]|right[2])
                 and event["retiredRecoveryKeys"]==sorted((left[3]|right[3])-selected[5]))
    left_registry=convergence_registry(args,checkpoint,"left",left,root)
    right_registry=convergence_registry(args,checkpoint,"right",right,root)
    core.require(event["registryCheckpoints"]==sorted([left_registry[0],right_registry[0]],key=lambda item:item["publicationHash"])
                 and event["invalidatedGrantHashes"]==sorted(set(left_registry[1]["grants"])|set(right_registry[1]["grants"])))
    policy=core.read_regular(args.new_policy,core.MAX_CHECKPOINT)
    public=core.read_regular(args.new_public_keys,custody_signatures.MAX_KEYRING)
    core.write_exclusive(root/"new-policy.json",policy);core.write_exclusive(root/"new-public.gpg",public)
    signers,keys=custody_signatures.load_policy(core,fingerprint,checkpoint_pin,
            SimpleNamespace(signing_policy=root/"new-policy.json",signing_policy_hash=args.new_policy_hash,
                            signing_public_keys=root/"new-public.gpg"),checkpoint,sorted(left[3]|right[3]))
    core.require(not set(signers).intersection(left[2]|right[2]|set(adjudicator_signers)))
    identities=custody_signatures.merge_identities(core,left[8],right[8],
                 custody_signatures.public_identities(core,adjudicator_public),custody_signatures.public_identities(core,keys))
    custody_signatures.require_separate_identities(core,identities,left[2]|right[2],left[3]|right[3],adjudicator_signers,signers)
    if strict:
        core.require(left[9] and right[9] and event["keyIdentities"]==[list(row) for row in identities])
    def verify_role(role,paths,declared,public_keys):
        core.require(type(paths) is list and 2<=len(paths)<=3)
        copies=[]
        for i,path in enumerate(paths,1):
            copy=root/(role+"-convergence-signature-%d.sig"%i)
            core.write_exclusive(copy,core.read_regular(path,custody_signatures.MAX_SIGNATURE));copies.append(copy)
        custody_signatures.verify_detached(core,public_keys,declared,raw,copies)
    verify_role("adjudicator",args.convergence_adjudicator_signature,adjudicator_signers,adjudicator_public)
    verify_role("new",args.new_signature,signers,keys)
    core.write_exclusive(root/"convergence.json",raw)
    return {"convergenceHash":args.convergence_hash,"newSigningPolicyHash":args.new_policy_hash,
            "priorGrantCount":len(event["invalidatedGrantHashes"]),"priorMandatesDisposition":event["mandatesDisposition"],
            "retiredSigningKeyCount":len(event["retiredSigningKeys"]),"retiredRecoveryKeyCount":len(event["retiredRecoveryKeys"]),
            "completeRecoveryIdentityEvidence":strict,
            "releaseDispositionDeclared":True,"releaseStateReconciled":False,"authorityActivated":False,
            "externalRegistryFreshnessVerified":False,"obligationsResolved":False,"institutionalAuthorityVerified":False}


def build_epoch_candidate(args,checkpoint,root):
    # This seam is reachable only after complete independent fork/charter
    # verification. The genesis has its own incoming quorum signatures.
    charter=core.read_regular(root/"convergence.json",core.MAX_CHECKPOINT)
    core.require(core.sha(charter)==args.convergence_hash and core.digest(args.epoch_genesis_hash))
    transport_preflight(args.epoch_genesis)
    raw=core.read_regular(args.epoch_genesis/"publication.json",core.MAX_CHECKPOINT)
    core.require(core.sha(raw)==args.epoch_genesis_hash)
    event=core.parse_json(raw)
    core.require(type(event) is dict and event.get("version")=="2.0.0"
                 and event.get("sequence")==1 and event.get("previousPublicationHash")==custody_publication.ZERO
                 and event.get("authorityRef")==custody_publication.EPOCH_MARKER+args.convergence_hash
                 and event.get("signingPolicyHash")==args.new_policy_hash)
    store=root/"epoch.sqlite"
    custody_publication.initialize_epoch(core,store,charter,args.convergence_hash,args.epoch_genesis_hash)
    transport_event(args.epoch_genesis,args.epoch_genesis_hash,checkpoint,store,custody_publication.ZERO)
    state=custody_publication.inspect(core,store,args.epoch_genesis_hash,checkpoint_pin(checkpoint),
                                     args.new_policy_hash,history_commitment)
    core.require(state.get("epoch")==args.convergence_hash and state["sequence"]==1
                 and state["standing"] is None)
    return {"epochHash":args.convergence_hash,"genesisHash":args.epoch_genesis_hash,
            "signingPolicyHash":args.new_policy_hash,"journalHash":core.sha(core.read_regular(store,custody_publication.MAX_DB)),
            "localRetirementEnforced":True,"priorGrantsImported":False,"priorMandatesImported":False,
            "externalAuthorityActivated":False,"portableEpochReplayQualified":False}


def export_epoch(args,checkpoint):
    core.require(all(core.digest(x) for x in (args.convergence_hash,args.epoch_genesis_hash,
                      args.epoch_final_publication_hash,args.epoch_final_policy_hash)))
    entries=custody_publication.evidence_snapshot(core,args.publication_store,args.epoch_final_publication_hash,
              checkpoint_pin(checkpoint),args.epoch_final_policy_hash,history_commitment,
              epoch_pins=(args.convergence_hash,args.epoch_genesis_hash))
    index=core.json_bytes({"version":"1.0.0","purpose":"oci-authority-epoch-transport",
            "checkpoint":checkpoint_pin(checkpoint),"convergenceHash":args.convergence_hash,
            "genesisHash":args.epoch_genesis_hash,"terminalPolicyHash":args.epoch_final_policy_hash,
            "publications":[row[0] for row in entries]})
    args.destination.mkdir(mode=0o700)
    try:
        for i,(digest,raw,evidence) in enumerate(entries,1):
            core.require(core.sha(raw)==digest)
            materialize_evidence(args.destination/("%04d"%i),evidence,raw)
        transport_preflight(args.destination)
        core.write_exclusive(args.destination/"index.json",index)
    except BaseException:
        shutil.rmtree(args.destination)
        raise
    print("Candidate epoch transport index SHA-256: "+core.sha(index))
    print("Original signed convergence evidence and independent pins required for replay. No release authorization.")
    return core.sha(index)


def epoch_transport_index(args,checkpoint):
    transport_preflight(args.epoch_transport)
    raw=core.read_regular(args.epoch_transport/"index.json",256*1024)
    core.require(all(core.digest(x) for x in (args.epoch_index_hash,args.epoch_genesis_hash,
                        args.epoch_final_policy_hash,args.epoch_final_publication_hash,args.convergence_hash))
                 and core.sha(raw)==args.epoch_index_hash)
    index=core.parse_json(raw)
    core.require(core.exact(index,"version purpose checkpoint convergenceHash genesisHash terminalPolicyHash publications")
                 and index["version"]=="1.0.0" and index["purpose"]=="oci-authority-epoch-transport"
                 and index["checkpoint"]==checkpoint_pin(checkpoint)
                 and index["convergenceHash"]==args.convergence_hash
                 and index["genesisHash"]==args.epoch_genesis_hash
                 and index["terminalPolicyHash"]==args.epoch_final_policy_hash)
    hashes=index["publications"]
    core.require(type(hashes) is list and 0<len(hashes)<=custody_publication.MAX_EVENTS
                 and all(core.digest(x) for x in hashes) and len(set(hashes))==len(hashes)
                 and hashes[0]==args.epoch_genesis_hash and hashes[-1]==args.epoch_final_publication_hash)
    folders=["%04d"%i for i in range(1,len(hashes)+1)]
    core.require_directory(args.epoch_transport,{"index.json",*folders})
    return hashes,folders


def replay_epoch_candidate(args,checkpoint,root):
    # This is called after the original branches, adjudication and convergence
    # have been independently reverified, not after reading a sender receipt.
    hashes,folders=epoch_transport_index(args,checkpoint)
    local=(args.epoch_local_store,args.epoch_local_publication_hash,args.epoch_local_policy_hash)
    core.require(all(x is None for x in local) or all(x is not None for x in local))
    if args.epoch_local_store is not None:
        retained=custody_publication.evidence_snapshot(core,args.epoch_local_store,args.epoch_local_publication_hash,
                   checkpoint_pin(checkpoint),args.epoch_local_policy_hash,history_commitment,
                   epoch_pins=(args.convergence_hash,args.epoch_genesis_hash))
        core.require(hashes[:len(retained)]==[row[0] for row in retained])
    genesis_args=SimpleNamespace(**{**vars(args),"epoch_genesis":args.epoch_transport/folders[0]})
    build_epoch_candidate(genesis_args,checkpoint,root)
    store=root/"epoch.sqlite";expected=hashes[0]
    for folder,digest in zip(folders[1:],hashes[1:]):
        expected=transport_event(args.epoch_transport/folder,digest,checkpoint,store,expected)
    state=custody_publication.inspect(core,store,args.epoch_final_publication_hash,checkpoint_pin(checkpoint),
                                     args.epoch_final_policy_hash,history_commitment)
    core.require(state.get("epoch")==args.convergence_hash and state["sequence"]==len(hashes))
    return {"epochHash":args.convergence_hash,"genesisHash":args.epoch_genesis_hash,
            "finalPublicationHash":args.epoch_final_publication_hash,"signingPolicyHash":args.epoch_final_policy_hash,
            "journalHash":core.sha(core.read_regular(store,custody_publication.MAX_DB)),
            "localRetirementEnforced":True,"priorGrantsImported":False,"priorMandatesImported":False,
            "externalAuthorityActivated":False,"portableEpochReplayVerified":True,
            "releaseStateReconciled":False}


def adjudicate_fork(args,checkpoint,converge=False,activate=False,replay_epoch=False):
    """Preserve both independently replayed branches; no authority activation."""
    core.require((not activate or converge) and (not replay_epoch or (converge and activate)))
    core.require(all(core.digest(x) for x in (args.genesis_policy_hash,args.decision_hash,args.adjudicator_policy_hash))
                 and core.ref(args.mandate_ref))
    raw=core.read_regular(args.decision,core.MAX_CHECKPOINT)
    core.require(core.sha(raw)==args.decision_hash)
    decision=core.parse_json(raw)
    core.require(core.exact(decision,"version purpose checkpoint genesisPolicyHash adjudicatorPolicyHash mandateRef incidentRef authorityRef commonSequence commonAnchor branches selectedPublicationHash")
                 and decision["version"]=="1.0.0" and decision["purpose"]=="oci-publication-fork-adjudication"
                 and decision["checkpoint"]==checkpoint_pin(checkpoint)
                 and decision["genesisPolicyHash"]==args.genesis_policy_hash
                 and decision["adjudicatorPolicyHash"]==args.adjudicator_policy_hash
                 and decision["mandateRef"]==args.mandate_ref and core.ref(decision["incidentRef"])
                 and core.ref(decision["authorityRef"]) and type(decision["commonSequence"]) is int
                 and core.digest(decision["commonAnchor"]) and core.digest(decision["selectedPublicationHash"]))
    with private_workspace(args.destination.parent) as directory:
        root=Path(directory)
        left=fork_branch(args,checkpoint,"left",root/"left.sqlite")
        right=fork_branch(args,checkpoint,"right",root/"right.sqlite")
        comparison=custody_publication.compare_checkpoints(core,left[1],right[1])
        core.require(comparison["status"]=="divergent" and comparison["commonSequence"]>0
                     and decision["commonSequence"]==comparison["commonSequence"]
                     and decision["commonAnchor"]==comparison["commonAnchor"])
        descriptors=sorted([left[0],right[0]],key=lambda item:item["publicationHash"])
        core.require(decision["branches"]==descriptors and decision["selectedPublicationHash"] in
                     {item["publicationHash"] for item in descriptors})
        selected=left if decision["selectedPublicationHash"]==left[0]["publicationHash"] else right
        # A compromise recorded on either branch must not be silently ignored.
        core.require(not selected[5].intersection(left[4]|right[4]))
        policy=core.read_regular(args.adjudicator_policy,core.MAX_CHECKPOINT)
        public=core.read_regular(args.adjudicator_public_keys,custody_signatures.MAX_KEYRING)
        core.require(type(args.adjudicator_signature) is list and 2<=len(args.adjudicator_signature)<=3)
        signatures=[core.read_regular(path,custody_signatures.MAX_SIGNATURE) for path in args.adjudicator_signature]
        core.write_exclusive(root/"policy.json",policy);core.write_exclusive(root/"public.gpg",public)
        signature_paths=[]
        for i,data in enumerate(signatures,1):
            path=root/("signature-%d.sig"%i);core.write_exclusive(path,data);signature_paths.append(path)
        signers,keys=custody_signatures.load_policy(core,fingerprint,checkpoint_pin,
                   SimpleNamespace(signing_policy=root/"policy.json",signing_policy_hash=args.adjudicator_policy_hash,
                                   signing_public_keys=root/"public.gpg"),checkpoint,sorted(left[3]|right[3]))
        core.require(not set(signers).intersection(left[2]|right[2]))
        custody_signatures.verify_detached(core,keys,signers,raw,signature_paths)
        core.write_exclusive(root/"decision.json",raw)
        convergence=verify_convergence(args,checkpoint,root,left,right,selected,decision,signers,keys) if converge else None
        epoch=(replay_epoch_candidate(args,checkpoint,root) if replay_epoch else build_epoch_candidate(args,checkpoint,root)) if activate else None
        receipt=core.json_bytes({"version":"1.0.0","status":"local_authority_epoch_candidate" if activate else ("post_fork_convergence_candidate" if converge else "fork_adjudication_candidate"),
                "decisionHash":args.decision_hash,"commonAnchor":comparison["commonAnchor"],
                "branches":descriptors,"selectedPublicationHash":decision["selectedPublicationHash"],
                "leftJournalHash":core.sha(core.read_regular(root/"left.sqlite",custody_publication.MAX_DB)),
                "rightJournalHash":core.sha(core.read_regular(root/"right.sqlite",custody_publication.MAX_DB)),
                "authorityActivated":False,"releaseStateReconciled":False,"institutionalAuthorityVerified":False,
                **({"convergence":convergence} if converge else {}),
                **({"epoch":epoch} if activate else {})})
        # Exclusive dossier; completion marker last. Never replace a journal
        # or discard a losing history. An interrupted dossier is incomplete.
        args.destination.mkdir(mode=0o700)
        for path in root.iterdir():
            os.link(path,args.destination/path.name)
        core.write_exclusive(args.destination/"receipt.json",receipt)
    print("Signed convergence candidate preserved: "+args.convergence_hash if converge else "Signed fork adjudication candidate preserved: "+args.decision_hash)
    if activate:
        print("Local epoch candidate created with enforced prior-key retirement. No external activation or prior grant/mandate import.")
    else:
        print("Both histories retained. No journal adoption, release-state reconciliation or authority activation performed.")


MAX_CHALLENGE=16*1024
MAX_CHALLENGE_CIPHER=64*1024


def challenge_current(args,checkpoint):
    # The verifier independently pins the current journal and custody record.
    record=read_pinned_record(args.custody_record,args.custody_hash,checkpoint)
    core.require(record["version"]=="2.0.0")
    state=custody_publication.inspect_operational(core,args.publication_store,args.publication_hash,
                checkpoint_pin(checkpoint),args.signing_policy_hash,history_commitment)
    core.require(state["record"] is not None and state["record"]["custodyHead"]==args.custody_hash)
    return record


def challenge_payload(manifest,pair,nonce):
    return {"version":"1.0.0","purpose":"oci-recovery-challenge-response",
            "checkpoint":manifest["checkpoint"],"custodyHash":manifest["custodyHash"],
            "publicationHash":manifest["publicationHash"],"challengeId":manifest["challengeId"],
            "exerciseRef":manifest["exerciseRef"],"pair":pair["index"],
            "inner":pair["inner"],"outer":pair["outer"],"nonce":nonce}


def inspect_challenge(manifest,checkpoint):
    core.require(core.exact(manifest,"version purpose checkpoint custodyHash publicationHash signingPolicyHash exerciseRef challengeId keys pairs")
                 and manifest["version"]=="1.0.0" and manifest["purpose"]=="oci-recovery-challenge"
                 and manifest["checkpoint"]==checkpoint_pin(checkpoint)
                 and core.ref(manifest["exerciseRef"])
                 and all(core.digest(manifest[name]) for name in ("custodyHash","publicationHash","signingPolicyHash","challengeId")))
    keys=manifest["keys"]
    core.require(type(keys) is list and len(keys)==3 and all(fingerprint(k) for k in keys)
                 and keys==sorted(set(keys)))
    pairs=manifest["pairs"]
    core.require(type(pairs) is list and len(pairs)==3)
    for (i,inner,outer),pair in zip(pair_names(keys),pairs):
        core.require(core.exact(pair,"index inner outer outerHash innerHash responseHash")
                     and type(pair["index"]) is int and pair["index"]==i and pair["inner"]==inner and pair["outer"]==outer
                     and all(core.digest(pair[name]) for name in ("outerHash","innerHash","responseHash")))
    core.require(len({pair["responseHash"] for pair in pairs})==3)
    return manifest


def read_challenge(args,checkpoint):
    core.require(core.digest(args.challenge_hash))
    core.require_directory(args.challenge,{"challenge.json","pair-0.gpg","pair-1.gpg","pair-2.gpg"})
    raw=core.read_regular(args.challenge/"challenge.json",MAX_CHALLENGE)
    core.require(core.sha(raw)==args.challenge_hash)
    manifest=inspect_challenge(core.parse_json(raw),checkpoint)
    for pair in manifest["pairs"]:
        raw=core.read_regular(args.challenge/("pair-%d.gpg"%pair["index"]),MAX_CHALLENGE_CIPHER)
        core.require(core.sha(raw)==pair["outerHash"])
    return manifest


def encrypt_challenge_payload(raw,home,key):
    # Small random synthetic challenge, never institutional data. Feed it
    # through a pipe rather than creating a plaintext temporary file.
    core.require(0<len(raw)<=4096)
    rd,wr=os.pipe()
    try:
        try:
            core.require(os.write(wr,raw)==len(raw))
        finally:
            os.close(wr)
        with os.fdopen(rd,"rb") as source:
            rd=None
            return core.run_gpg(source,home,key,True,output_limit=MAX_CHALLENGE_CIPHER)
    finally:
        if rd is not None:os.close(rd)


def prepare_recovery_challenge(args,checkpoint):
    record=challenge_current(args,checkpoint)
    core.require(core.ref(args.exercise_ref))
    public=base64.b64decode(record["recoveryPublicKeys"],validate=True)
    identities=custody_signatures.recovery_identities(core,record)
    core.require(len(custody_signatures.identity_owners(core,identities,record["keys"]))==3)
    manifest={"version":"1.0.0","purpose":"oci-recovery-challenge","checkpoint":checkpoint_pin(checkpoint),
              "custodyHash":args.custody_hash,"publicationHash":args.publication_hash,
              "signingPolicyHash":args.signing_policy_hash,"exerciseRef":args.exercise_ref,
              "challengeId":secrets.token_hex(32),"keys":record["keys"],"pairs":[]}
    ciphers=[]
    with tempfile.TemporaryDirectory(prefix="oci-recovery-challenge-") as directory:
        home=Path(directory);path=home/"public.gpg";core.write_exclusive(path,public)
        cmd=["gpg","--no-options","--homedir",str(home),"--batch","--no-tty",
             "--disable-dirmngr","--no-auto-key-retrieve","--no-auto-key-import"]
        result=subprocess.run(cmd+["--import",str(path)],capture_output=True,timeout=30)
        core.require(result.returncode==0)
        result=subprocess.run(cmd+["--with-colons","--list-secret-keys"],capture_output=True,timeout=30)
        core.require(result.returncode==0 and len(result.stdout)<=custody_signatures.MAX_STATUS
                     and not any(line.startswith((b"sec:",b"ssb:")) for line in result.stdout.splitlines()))
        for i,inner,outer in pair_names(record["keys"]):
            pair={"index":i,"inner":inner,"outer":outer}
            payload=core.json_bytes(challenge_payload(manifest,pair,secrets.token_hex(32)))
            first=encrypt_challenge_payload(payload,home,inner)
            second=with_cipher(first,home,outer,True,MAX_CHALLENGE_CIPHER)
            pair.update(innerHash=core.sha(first),outerHash=core.sha(second),responseHash=core.sha(payload))
            manifest["pairs"].append(pair);ciphers.append(second)
    inspect_challenge(manifest,checkpoint)
    raw=core.json_bytes(manifest);core.require(len(raw)<=MAX_CHALLENGE)
    # Recheck pinned local head before publishing this candidate challenge.
    challenge_current(args,checkpoint)
    args.destination.mkdir(mode=0o700)
    try:
        for i,cipher in enumerate(ciphers):core.write_exclusive(args.destination/("pair-%d.gpg"%i),cipher)
        core.write_exclusive(args.destination/"challenge.json",raw)
    except BaseException:
        shutil.rmtree(args.destination)
        raise
    print("Fresh recovery challenge SHA-256: "+core.sha(raw))
    print("Independently communicate the challenge pin. Trusted verifier must not disclose plaintext challenges.")
    return core.sha(raw)


def answer_recovery_challenge(args,checkpoint,outer):
    manifest=read_challenge(args,checkpoint)
    core.require(type(args.pair) is int and 0<=args.pair<3)
    pair=manifest["pairs"][args.pair]
    if outer:
        raw=core.read_regular(args.challenge/("pair-%d.gpg"%args.pair),MAX_CHALLENGE_CIPHER)
        output=with_cipher(raw,args.gpg_home,pair["outer"],False,MAX_CHALLENGE_CIPHER)
        core.require(core.sha(output)==pair["innerHash"])
    else:
        raw=core.read_regular(args.input,MAX_CHALLENGE_CIPHER)
        core.require(core.sha(raw)==pair["innerHash"])
        output=with_cipher(raw,args.gpg_home,pair["inner"],False,MAX_CHALLENGE)
        validate_challenge_response(output,manifest,pair)
    core.write_exclusive(args.destination,output)
    print("Verified challenge layer processed. No institutional recovery or authority activation claimed.")


def validate_challenge_response(raw,manifest,pair):
    core.require(core.sha(raw)==pair["responseHash"])
    response=core.parse_json(raw)
    core.require(type(response) is dict and core.digest(response.get("nonce"))
                 and response==challenge_payload(manifest,pair,response["nonce"]))


def recovery_challenge_evidence(args,checkpoint):
    record=challenge_current(args,checkpoint)
    manifest=read_challenge(args,checkpoint)
    core.require(manifest["keys"]==record["keys"] and manifest["custodyHash"]==args.custody_hash
                 and manifest["publicationHash"]==args.publication_hash
                 and manifest["signingPolicyHash"]==args.signing_policy_hash
                 and manifest["exerciseRef"]==args.exercise_ref)
    core.require_directory(args.responses,{"response-0.json","response-1.json","response-2.json"})
    responses=[]
    for pair in manifest["pairs"]:
        raw=core.read_regular(args.responses/("response-%d.json"%pair["index"]),MAX_CHALLENGE)
        validate_challenge_response(raw,manifest,pair)
        responses.append(raw)
    challenge_current(args,checkpoint)
    receipt=core.json_bytes({"version":"1.0.0","status":"synthetic_recovery_challenge_matched",
                "checkpoint":checkpoint_pin(checkpoint),"challengeHash":args.challenge_hash,
                "challengeId":manifest["challengeId"],"exerciseRef":args.exercise_ref,
                "custodyHash":args.custody_hash,"publicationHash":args.publication_hash,
                "signingPolicyHash":args.signing_policy_hash,"keys":record["keys"],
                "verifiedPairCount":3,"responseHashes":[pair["responseHash"] for pair in manifest["pairs"]],
                "actualArchiveRecovered":False,"independentHumanCustodyVerified":False,
                "trustedTimestampVerified":False,"externalFreshnessVerified":False,
                "institutionalAuthorityVerified":False,"authorityActivated":False})
    return receipt,manifest,responses


def verify_recovery_challenge(args,checkpoint):
    receipt,_,_=recovery_challenge_evidence(args,checkpoint)
    core.write_exclusive(args.destination,receipt)
    print("All three synthetic pair challenges matched. Independent governance review required.")
    return core.sha(receipt)


EXERCISE_DDL=(
    "CREATE TABLE IF NOT EXISTS recovery_exercises (sequence INTEGER PRIMARY KEY CHECK(sequence BETWEEN 1 AND 1000), decision_hash TEXT NOT NULL UNIQUE, challenge_hash TEXT NOT NULL UNIQUE, challenge_id TEXT NOT NULL UNIQUE, exercise_ref TEXT NOT NULL UNIQUE, raw BLOB NOT NULL, evidence BLOB NOT NULL, evidence_hash TEXT NOT NULL)",
    "CREATE TRIGGER IF NOT EXISTS recovery_exercises_no_update BEFORE UPDATE ON recovery_exercises BEGIN SELECT RAISE(ABORT,'immutable exercise'); END",
    "CREATE TRIGGER IF NOT EXISTS recovery_exercises_no_delete BEFORE DELETE ON recovery_exercises BEGIN SELECT RAISE(ABORT,'immutable exercise'); END",
)
MAX_EXERCISE_EVIDENCE=2*1024*1024


def exercise_decision_fields(raw,checkpoint):
    decision=core.parse_json(raw)
    core.require(core.exact(decision,"version purpose checkpoint sequence previousDecisionHash publicationHash signingPolicyHash custodyHash challengeHash challengeId exerciseRef receiptHash authorityRef reviewEvidenceRef scope")
                 and decision["version"]=="1.0.0" and decision["purpose"]=="oci-recovery-exercise-acceptance"
                 and decision["checkpoint"]==checkpoint_pin(checkpoint)
                 and type(decision["sequence"]) is int and 1<=decision["sequence"]<=1000
                 and all(core.digest(decision[field]) for field in ("previousDecisionHash","publicationHash",
                       "signingPolicyHash","custodyHash","challengeHash","challengeId","receiptHash"))
                 and all(core.ref(decision[field]) for field in ("exerciseRef","authorityRef","reviewEvidenceRef"))
                 and decision["scope"]=="synthetic-three-pair-capability-only")
    return decision


def exercise_register_head(conn,checkpoint,expected):
    core.require(core.digest(expected))
    last=custody_publication.ZERO;sequence=0
    for seq,digest,challenge,challenge_id,exercise,raw,evidence,evidence_hash in conn.execute(
                 "SELECT sequence,decision_hash,challenge_hash,challenge_id,exercise_ref,raw,evidence,evidence_hash FROM recovery_exercises ORDER BY sequence"):
        core.require(seq==sequence+1 and seq<=1000 and core.sha(raw)==digest
                     and type(evidence) is bytes and 0<len(evidence)<=MAX_EXERCISE_EVIDENCE
                     and core.sha(evidence)==evidence_hash)
        decision=exercise_decision_fields(raw,checkpoint)
        core.require(decision["sequence"]==seq and decision["previousDecisionHash"]==last
                     and decision["challengeHash"]==challenge and decision["challengeId"]==challenge_id
                     and decision["exerciseRef"]==exercise)
        sequence=seq;last=digest
    core.require(last==expected)
    return sequence


def exercise_acceptance(args,checkpoint,inspect_only=False):
    # Reconstruct the receipt from exact challenge and response evidence,
    # not from an externally supplied success declaration.
    receipt,manifest,responses=recovery_challenge_evidence(args,checkpoint)
    raw=core.read_regular(args.decision,core.MAX_CHECKPOINT)
    core.require(core.digest(args.decision_hash) and core.sha(raw)==args.decision_hash)
    decision=exercise_decision_fields(raw,checkpoint)
    core.require(decision["receiptHash"]==core.sha(receipt)
                 and decision["publicationHash"]==args.publication_hash
                 and decision["signingPolicyHash"]==args.signing_policy_hash
                 and decision["custodyHash"]==args.custody_hash
                 and decision["challengeHash"]==args.challenge_hash
                 and decision["challengeId"]==manifest["challengeId"]
                 and decision["exerciseRef"]==args.exercise_ref)
    conn=custody_publication.connect(core,args.publication_store)
    try:
        if inspect_only:
            conn.execute("PRAGMA query_only=ON");conn.execute("BEGIN")
        else:
            conn.execute("BEGIN IMMEDIATE")
        custody_publication.require_operational(core,conn)
        state=custody_publication.read_current(core,conn,args.publication_hash,checkpoint_pin(checkpoint),
                                            args.signing_policy_hash,history_commitment)
        core.require(state["record"] is not None and state["record"]["custodyHead"]==args.custody_hash)
        # Retained terminal evidence is mandatory. Recheck current policy
        # using its pinned bytes, not an independent caller-selected keyring.
        row=conn.execute("SELECT evidence,evidence_hash FROM publication_evidence WHERE digest=?",
                         (args.publication_hash,)).fetchone()
        core.require(row is not None and type(row[0]) is bytes and core.sha(row[0])==row[1])
        files=core.parse_json(row[0])
        policy=base64.b64decode(files["current/policy.json"],validate=True)
        public=base64.b64decode(files["current/public.gpg"],validate=True)
        core.require(type(args.acceptance_signature) is list and 2<=len(args.acceptance_signature)<=3)
        sigs=[core.read_regular(path,custody_signatures.MAX_SIGNATURE) for path in args.acceptance_signature]
        record=read_pinned_record(args.custody_record,args.custody_hash,checkpoint)
        with tempfile.TemporaryDirectory(prefix="oci-exercise-acceptance-") as directory:
            root=Path(directory)
            core.write_exclusive(root/"policy.json",policy);core.write_exclusive(root/"public.gpg",public)
            signers,keys=custody_signatures.load_policy(core,fingerprint,checkpoint_pin,
                       SimpleNamespace(signing_policy=root/"policy.json",signing_policy_hash=args.signing_policy_hash,
                                       signing_public_keys=root/"public.gpg"),checkpoint,record["keys"]+record["retiredKeys"])
            identities=custody_signatures.merge_identities(core,custody_signatures.public_identities(core,keys),
                            custody_signatures.recovery_identities(core,record))
            custody_signatures.require_separate_identities(core,identities,signers,record["keys"]+record["retiredKeys"])
            signature_paths=[]
            for i,sig in enumerate(sigs):
                path=root/("signature-%d.sig"%i);core.write_exclusive(path,sig);signature_paths.append(path)
            custody_signatures.verify_detached(core,keys,signers,raw,signature_paths)
        # Retain exact exercise bytes, including synthetic responses and
        # ciphertexts, with the review signature proof. Do not record secrets.
        evidence_files={"receipt.json":receipt,"custody.json":core.read_regular(args.custody_record,MAX_RECORD),
                        "challenge.json":core.json_bytes(manifest),"policy.json":policy,"public.gpg":public}
        core.require(core.sha(evidence_files["custody.json"])==args.custody_hash)
        # Retain the exact original manifest, not a reserialization.
        evidence_files["challenge.json"]=core.read_regular(args.challenge/"challenge.json",MAX_CHALLENGE)
        core.require(core.sha(evidence_files["challenge.json"])==args.challenge_hash)
        for i,response in enumerate(responses):
            cipher=core.read_regular(args.challenge/("pair-%d.gpg"%i),MAX_CHALLENGE_CIPHER)
            core.require(core.sha(cipher)==manifest["pairs"][i]["outerHash"])
            evidence_files["pair-%d.gpg"%i]=cipher
            evidence_files["response-%d.json"%i]=response
        for i,sig in enumerate(sigs):evidence_files["signature-%d.sig"%i]=sig
        evidence=core.json_bytes({name:base64.b64encode(data).decode("ascii") for name,data in sorted(evidence_files.items())})
        core.require(len(evidence)<=MAX_EXERCISE_EVIDENCE)
        if not inspect_only:
            for statement in EXERCISE_DDL:conn.execute(statement)
        sequence=exercise_register_head(conn,checkpoint,args.expected_previous_decision)
        if inspect_only:
            core.require(args.decision_hash==args.expected_previous_decision and sequence==decision["sequence"])
            stored=conn.execute("SELECT raw,evidence,evidence_hash FROM recovery_exercises WHERE decision_hash=?",
                                (args.decision_hash,)).fetchone()
            core.require(stored is not None and stored[0]==raw and stored[1]==evidence and stored[2]==core.sha(evidence))
        else:
            core.require(decision["sequence"]==sequence+1 and decision["previousDecisionHash"]==args.expected_previous_decision)
            core.require(conn.execute("SELECT 1 FROM recovery_exercises WHERE challenge_hash=? OR challenge_id=? OR exercise_ref=?",
                         (args.challenge_hash,manifest["challengeId"],args.exercise_ref)).fetchone() is None)
            conn.execute("INSERT INTO recovery_exercises VALUES(?,?,?,?,?,?,?,?)",
                         (decision["sequence"],args.decision_hash,args.challenge_hash,manifest["challengeId"],
                          args.exercise_ref,raw,evidence,core.sha(evidence)))
            core.require(conn.execute("PRAGMA page_count").fetchone()[0]*conn.execute("PRAGMA page_size").fetchone()[0]<=custody_publication.MAX_DB)
        conn.commit()
    finally:
        conn.close()
    print("Current local synthetic exercise acceptance SHA-256: "+args.decision_hash)
    print("Not actual archive recovery, independent human custody, trusted time or institutional operational acceptance.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="mode", required=True)
    for mode in ("create", "unwrap", "recover", "record"):
        sub = commands.add_parser(mode)
        sub.add_argument("--checkpoint", required=True, type=Path)
        sub.add_argument("--destination", required=True, type=Path)
        if mode != "record":
            sub.add_argument("--gpg-home", required=True, type=Path)
        if mode == "create":
            sub.add_argument("--bundle", required=True, type=Path)
            sub.add_argument("--recipient", required=True, action="append")
        elif mode == "record":
            sub.add_argument("--archive", required=True, type=Path)
            sub.add_argument("--catalog-hash", required=True)
            sub.add_argument("--change", required=True, choices=CHANGES)
            sub.add_argument("--authority-ref", required=True)
            sub.add_argument("--previous-record", type=Path)
            sub.add_argument("--previous-hash")
            sub.add_argument("--recovery-public-keys",type=Path)
        else:
            sub.add_argument("--catalog", required=True, type=Path)
            sub.add_argument("--catalog-hash", required=True)
            sub.add_argument("--pair", required=True, type=int, choices=range(3))
            sub.add_argument("--input", required=True, type=Path)
            sub.add_argument("--custody-record", type=Path)
            sub.add_argument("--custody-hash")
            add_lineage_arguments(sub)
            add_signature_arguments(sub)
            sub.add_argument("--publication-store",type=Path)
    lineage = commands.add_parser("inspect-lineage")
    lineage.add_argument("--checkpoint", required=True, type=Path)
    lineage.add_argument("--custody-hash", required=True)
    add_lineage_arguments(lineage)
    add_signature_arguments(lineage)
    init=commands.add_parser("init-publication-store")
    init.add_argument("--destination",required=True,type=Path)
    publish=commands.add_parser("publish")
    publish.add_argument("--checkpoint",required=True,type=Path)
    publish.add_argument("--custody-hash",required=True)
    publish.add_argument("--publication-store",required=True,type=Path)
    publish.add_argument("--expected-previous-publication",required=True)
    add_lineage_arguments(publish)
    add_signature_arguments(publish)
    publish.add_argument("--previous-signing-policy",type=Path)
    publish.add_argument("--previous-signing-policy-hash")
    publish.add_argument("--previous-signing-public-keys",type=Path)
    publish.add_argument("--previous-publication-signature",type=Path,action="append")
    for role in ("emergency","successor"):
        publish.add_argument("--"+role+"-signing-policy",type=Path)
        publish.add_argument("--"+role+"-signing-policy-hash")
        publish.add_argument("--"+role+"-signing-public-keys",type=Path)
        publish.add_argument("--"+role+"-publication-signature",type=Path,action="append")
    replay=commands.add_parser("replay-publications")
    replay.add_argument("--checkpoint",required=True,type=Path)
    replay.add_argument("--transport",required=True,type=Path)
    replay.add_argument("--transport-hash",required=True)
    replay.add_argument("--genesis-policy-hash",required=True)
    replay.add_argument("--final-policy-hash",required=True)
    replay.add_argument("--final-publication-hash",required=True)
    replay.add_argument("--destination",required=True,type=Path)
    replay.add_argument("--local-store",type=Path)
    replay.add_argument("--local-publication-hash")
    replay.add_argument("--local-policy-hash")
    export=commands.add_parser("export-publications")
    export.add_argument("--checkpoint",required=True,type=Path)
    export.add_argument("--publication-store",required=True,type=Path)
    export.add_argument("--final-policy-hash",required=True)
    export.add_argument("--final-publication-hash",required=True)
    export.add_argument("--destination",required=True,type=Path)
    for mode in ("release-transport-digest","release-decision","encrypt-release"):
        sub=commands.add_parser(mode)
        sub.add_argument("--checkpoint",required=True,type=Path)
        sub.add_argument("--publication-store",required=True,type=Path)
        sub.add_argument("--final-policy-hash",required=True)
        sub.add_argument("--final-publication-hash",required=True)
        sub.add_argument("--transport",type=Path,required=mode in ("release-transport-digest","encrypt-release"))
        if mode in ("release-decision","encrypt-release"):
            if mode=="release-decision":
                sub.add_argument("--action",choices=("register","revoke","inspect"),required=True)
            else:
                sub.set_defaults(action="inspect")
                sub.add_argument("--recipient-public-key",required=True,type=Path)
                sub.add_argument("--destination",required=True,type=Path)
            sub.add_argument("--decision",type=Path,required=True)
            sub.add_argument("--decision-hash",required=True)
            sub.add_argument("--history",type=Path,required=True)
            sub.add_argument("--resolution",type=Path)
            sub.add_argument("--signing-policy",type=Path,required=True)
            sub.add_argument("--signing-policy-hash",required=True)
            sub.add_argument("--signing-public-keys",type=Path,required=True)
            sub.add_argument("--publication-signature",type=Path,action="append",required=True)
            sub.add_argument("--recipient-ref")
            sub.add_argument("--recipient-key")
            sub.add_argument("--purpose-ref")
    for mode in ("open-release","open-current-release"):
        opened=commands.add_parser(mode)
        opened.add_argument("--checkpoint",required=True,type=Path)
        opened.add_argument("--ciphertext",required=True,type=Path)
        opened.add_argument("--ciphertext-hash",required=True)
        opened.add_argument("--gpg-home",required=True,type=Path)
        for name in ("recipient-key","recipient-ref","purpose-ref","grant-hash","genesis-policy-hash","final-policy-hash","final-publication-hash"):
            opened.add_argument("--"+name,required=True)
        opened.add_argument("--destination",required=True,type=Path)
        opened.add_argument("--local-store",type=Path)
        opened.add_argument("--local-publication-hash")
        opened.add_argument("--local-policy-hash")
        if mode=="open-current-release":
            opened.add_argument("--revocation-checkpoint",required=True,type=Path)
            opened.add_argument("--revocation-hash",required=True)
            opened.add_argument("--revocation-signature",required=True,type=Path,action="append")
            opened.add_argument("--previous-revocation-checkpoint",type=Path)
            opened.add_argument("--previous-revocation-hash")
    prepare=commands.add_parser("prepare-revocation-checkpoint")
    prepare.add_argument("--checkpoint",required=True,type=Path)
    prepare.add_argument("--publication-store",required=True,type=Path)
    prepare.add_argument("--final-publication-hash",required=True)
    prepare.add_argument("--final-policy-hash",required=True)
    prepare.add_argument("--sequence",required=True,type=int)
    prepare.add_argument("--previous-revocation-checkpoint",type=Path)
    prepare.add_argument("--previous-revocation-hash")
    prepare.add_argument("--destination",required=True,type=Path)
    for mode in ("adjudicate-fork","converge-fork","create-authority-epoch","replay-authority-epoch"):
        fork=commands.add_parser(mode)
        fork.add_argument("--checkpoint",required=True,type=Path)
        fork.add_argument("--genesis-policy-hash",required=True)
        for side in ("left","right"):
            fork.add_argument("--"+side+"-transport",required=True,type=Path)
            for suffix in ("index-hash","publication-hash","policy-hash"):
                fork.add_argument("--"+side+"-"+suffix,required=True)
        fork.add_argument("--decision",required=True,type=Path)
        fork.add_argument("--decision-hash",required=True)
        fork.add_argument("--mandate-ref",required=True)
        fork.add_argument("--adjudicator-policy",required=True,type=Path)
        fork.add_argument("--adjudicator-policy-hash",required=True)
        fork.add_argument("--adjudicator-public-keys",required=True,type=Path)
        fork.add_argument("--adjudicator-signature",required=True,type=Path,action="append")
        fork.add_argument("--destination",required=True,type=Path)
        if mode in ("converge-fork","create-authority-epoch","replay-authority-epoch"):
            for side in ("left","right"):
                fork.add_argument("--"+side+"-revocation-checkpoint",required=True,type=Path)
                fork.add_argument("--"+side+"-revocation-hash",required=True)
                fork.add_argument("--"+side+"-revocation-signature",required=True,type=Path,action="append")
                fork.add_argument("--"+side+"-previous-revocation-checkpoint",type=Path)
                fork.add_argument("--"+side+"-previous-revocation-hash")
            fork.add_argument("--convergence",required=True,type=Path)
            fork.add_argument("--convergence-hash",required=True)
            fork.add_argument("--convergence-adjudicator-signature",required=True,type=Path,action="append")
            fork.add_argument("--new-policy",required=True,type=Path)
            fork.add_argument("--new-policy-hash",required=True)
            fork.add_argument("--new-public-keys",required=True,type=Path)
            fork.add_argument("--new-signature",required=True,type=Path,action="append")
        if mode=="create-authority-epoch":
            fork.add_argument("--epoch-genesis",required=True,type=Path)
            fork.add_argument("--epoch-genesis-hash",required=True)
        if mode=="replay-authority-epoch":
            fork.add_argument("--epoch-transport",required=True,type=Path)
            for name in ("epoch-index-hash","epoch-genesis-hash","epoch-final-publication-hash","epoch-final-policy-hash"):
                fork.add_argument("--"+name,required=True)
            fork.add_argument("--epoch-local-store",type=Path)
            fork.add_argument("--epoch-local-publication-hash")
            fork.add_argument("--epoch-local-policy-hash")
    epoch_export=commands.add_parser("export-authority-epoch")
    epoch_export.add_argument("--checkpoint",required=True,type=Path)
    epoch_export.add_argument("--publication-store",required=True,type=Path)
    for name in ("convergence-hash","epoch-genesis-hash","epoch-final-publication-hash","epoch-final-policy-hash"):
        epoch_export.add_argument("--"+name,required=True)
    epoch_export.add_argument("--destination",required=True,type=Path)
    for mode in ("prepare-recovery-challenge","unwrap-recovery-challenge","respond-recovery-challenge","verify-recovery-challenge"):
        sub=commands.add_parser(mode)
        sub.add_argument("--checkpoint",required=True,type=Path)
        sub.add_argument("--destination",required=True,type=Path)
        if mode!="prepare-recovery-challenge":
            sub.add_argument("--challenge",required=True,type=Path)
            sub.add_argument("--challenge-hash",required=True)
        if mode in ("prepare-recovery-challenge","verify-recovery-challenge"):
            sub.add_argument("--custody-record",required=True,type=Path)
            sub.add_argument("--custody-hash",required=True)
            sub.add_argument("--publication-store",required=True,type=Path)
            sub.add_argument("--publication-hash",required=True)
            sub.add_argument("--signing-policy-hash",required=True)
            sub.add_argument("--exercise-ref",required=True)
        else:
            sub.add_argument("--gpg-home",required=True,type=Path)
            sub.add_argument("--pair",required=True,type=int,choices=range(3))
        if mode=="respond-recovery-challenge":sub.add_argument("--input",required=True,type=Path)
        if mode=="verify-recovery-challenge":sub.add_argument("--responses",required=True,type=Path)
    for mode in ("accept-recovery-exercise","inspect-recovery-exercise"):
        sub=commands.add_parser(mode)
        for name in ("checkpoint","custody-record","publication-store","challenge","responses","decision"):
            sub.add_argument("--"+name,required=True,type=Path)
        for name in ("custody-hash","publication-hash","signing-policy-hash","challenge-hash","exercise-ref",
                     "decision-hash","expected-previous-decision"):
            sub.add_argument("--"+name,required=True)
        sub.add_argument("--acceptance-signature",required=True,type=Path,action="append")
    args = parser.parse_args()
    os.umask(0o077)
    try:
        if args.mode == "init-publication-store":
            custody_publication.initialize(core,args.destination)
            print("Empty local candidate publication journal initialized.")
            return 0
        checkpoint = core.load(args.checkpoint, core.MAX_CHECKPOINT)
        if args.mode == "create":
            create(args, checkpoint)
        elif args.mode == "record":
            prepare_record(args, checkpoint)
        elif args.mode == "replay-publications":
            replay_publications(args,checkpoint)
        elif args.mode == "export-publications":
            export_publications(args,checkpoint)
        elif args.mode == "release-transport-digest":
            print("Exact candidate transport SHA-256: "+release_transport_digest(args,checkpoint))
        elif args.mode == "release-decision":
            release_decision(args,checkpoint)
        elif args.mode == "encrypt-release":
            release_decision(args,checkpoint,encrypt=True)
        elif args.mode == "open-release":
            open_release(args,checkpoint)
        elif args.mode == "open-current-release":
            open_release(args,checkpoint,require_revocation=True)
        elif args.mode == "prepare-revocation-checkpoint":
            prepare_revocation_checkpoint(args,checkpoint)
        elif args.mode == "adjudicate-fork":
            adjudicate_fork(args,checkpoint)
        elif args.mode == "converge-fork":
            adjudicate_fork(args,checkpoint,converge=True)
        elif args.mode == "create-authority-epoch":
            adjudicate_fork(args,checkpoint,converge=True,activate=True)
        elif args.mode == "replay-authority-epoch":
            adjudicate_fork(args,checkpoint,converge=True,activate=True,replay_epoch=True)
        elif args.mode == "export-authority-epoch":
            export_epoch(args,checkpoint)
        elif args.mode == "prepare-recovery-challenge":
            prepare_recovery_challenge(args,checkpoint)
        elif args.mode == "unwrap-recovery-challenge":
            answer_recovery_challenge(args,checkpoint,outer=True)
        elif args.mode == "respond-recovery-challenge":
            answer_recovery_challenge(args,checkpoint,outer=False)
        elif args.mode == "verify-recovery-challenge":
            verify_recovery_challenge(args,checkpoint)
        elif args.mode == "accept-recovery-exercise":
            exercise_acceptance(args,checkpoint)
        elif args.mode == "inspect-recovery-exercise":
            exercise_acceptance(args,checkpoint,inspect_only=True)
        elif args.mode == "publish":
            core.require(args.history is not None and all(getattr(args,name,None) is not None for name in SIGNATURE_OPTIONS))
            digest=publish_with_evidence(args,checkpoint)
            print("Committed local candidate publication SHA-256: "+digest)
            print("Independent current-anchor distribution and institutional authority remain required.")
        elif args.mode == "inspect-lineage":
            core.require(args.history is not None)
            check_lineage_arguments(args, checkpoint)
            print("Pinned custody lineage structurally consistent. Institutional authority remains unverified.")
        else:
            operate(args, checkpoint)
    except (OSError, ValueError, TypeError, RecursionError, subprocess.TimeoutExpired, sqlite3.Error, binascii.Error):
        print("Quorum operation refused or incomplete. No verified recovery claimed.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
