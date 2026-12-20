#!/usr/bin/env python3
"""OCI candidate two-of-three offline recovery. No new cryptographic primitive."""
import argparse
import importlib.util
from itertools import combinations
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

# Use the reviewed sibling file even under Python isolated mode.
spec = importlib.util.spec_from_file_location("oci_offline_restore",
                                               Path(__file__).resolve().with_name("offline-restore.py"))
core = importlib.util.module_from_spec(spec)
spec.loader.exec_module(core)
MAX_OUTER = core.MAX_CIPHERTEXT + 2 * 1024 * 1024
MAX_CATALOG = 32 * 1024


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


def operate(args, checkpoint):
    core.require(core.digest(args.catalog_hash))
    data = core.read_regular(args.catalog, MAX_CATALOG)
    core.require(core.sha(data) == args.catalog_hash)
    pairs = inspect_catalog(core.parse_json(data), checkpoint)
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="mode", required=True)
    for mode in ("create", "unwrap", "recover"):
        sub = commands.add_parser(mode)
        sub.add_argument("--checkpoint", required=True, type=Path)
        sub.add_argument("--destination", required=True, type=Path)
        sub.add_argument("--gpg-home", required=True, type=Path)
        if mode == "create":
            sub.add_argument("--bundle", required=True, type=Path)
            sub.add_argument("--recipient", required=True, action="append")
        else:
            sub.add_argument("--catalog", required=True, type=Path)
            sub.add_argument("--catalog-hash", required=True)
            sub.add_argument("--pair", required=True, type=int, choices=range(3))
            sub.add_argument("--input", required=True, type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    try:
        checkpoint = core.load(args.checkpoint, core.MAX_CHECKPOINT)
        if args.mode == "create":
            create(args, checkpoint)
        else:
            operate(args, checkpoint)
    except (OSError, ValueError, TypeError, RecursionError, subprocess.TimeoutExpired):
        print("Quorum operation refused or incomplete. No verified recovery claimed.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
