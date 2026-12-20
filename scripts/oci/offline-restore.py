#!/usr/bin/env python3
"""OCI candidate standalone byte restoration. Python standard library only.

Requires an independently held checkpoint and an authorized, private local
destination. Does not authenticate the checkpoint, decrypt, authorize export,
verify semantics, or establish operational continuity.
"""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import selectors
import subprocess
import time

KINDS = frozenset(("readme", "decision_history", "evidence_index",
                   "dependency_map", "exercise_records", "stabilization_records",
                   "governing_instruments"))
MAX_ENTRY = 20 * 1024 * 1024
MAX_TOTAL = 50 * 1024 * 1024
MAX_BUNDLE = 72 * 1024 * 1024
MAX_CHECKPOINT = 16 * 1024
MAX_CIPHERTEXT = 74 * 1024 * 1024
MAX_GPG_STATUS = 256 * 1024
GPG_TIMEOUT = 120


class InvalidArchive(ValueError):
    """A generic bounded validation failure."""


def require(condition):
    if not condition:
        raise InvalidArchive("archive or checkpoint does not meet the contract")


def pairs(items):
    result = {}
    for key, value in items:
        require(key not in result)
        result[key] = value
    return result


def reject_constant(_):
    raise InvalidArchive("nonfinite JSON value")


def load(path, limit):
    require(path.is_file())
    with path.open("rb") as stream:
        raw = stream.read(limit + 1)
    require(len(raw) <= limit)
    return parse_json(raw)


def parse_json(raw):
    return json.loads(raw.decode("utf-8"), object_pairs_hook=pairs,
                      parse_constant=reject_constant)


def exact(obj, keys):
    return type(obj) is dict and set(obj) == set(keys.split())


def ref(value):
    return type(value) is str and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", value) is not None


def digest(value):
    return type(value) is str and re.fullmatch(r"[a-f0-9]{64}", value) is not None


def safe_path(value):
    if type(value) is not str or len(value) > 240:
        return False
    for part in value.split("/"):
        if (not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,63}", part)
                or part.endswith(".")
                or re.match(r"^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)", part)):
            return False
    return True


def sha(data):
    return hashlib.sha256(data).hexdigest()


def verify_manifest(manifest, checkpoint):
    require(exact(checkpoint, "institutionId workbookId manifestHash requiredKinds"))
    require(ref(checkpoint["institutionId"]) and ref(checkpoint["workbookId"])
            and digest(checkpoint["manifestHash"]))
    kinds = checkpoint["requiredKinds"]
    require(type(kinds) is list and 0 < len(kinds) <= len(KINDS)
            and all(type(k) is str and k in KINDS for k in kinds)
            and len(set(kinds)) == len(kinds))
    require(exact(manifest, "version institutionId workbookId entries"))
    require(manifest["version"] == "1.0.0"
            and manifest["institutionId"] == checkpoint["institutionId"]
            and manifest["workbookId"] == checkpoint["workbookId"])
    entries = manifest["entries"]
    require(type(entries) is list and 0 < len(entries) <= 500)
    by_path, total = {}, 0
    for entry in entries:
        require(exact(entry, "path kind byteLength sha256"))
        path, kind, size = entry["path"], entry["kind"], entry["byteLength"]
        require(safe_path(path) and path not in by_path
                and type(kind) is str and kind in KINDS
                and type(size) is int and 0 < size <= MAX_ENTRY
                and digest(entry["sha256"]))
        total += size
        require(total <= MAX_TOTAL)
        by_path[path] = entry
    for path in by_path:
        parts = path.split("/")
        require(not any("/".join(parts[:i]) in by_path for i in range(1, len(parts))))
    # All tuple strings are validated ASCII, so this encoding matches the
    # original TypeScript JSON.stringify fixed-field manifest commitment.
    packed = ["1.0.0", "manifest", manifest["version"], manifest["institutionId"],
              manifest["workbookId"],
              [[e["path"], e["kind"], e["byteLength"], e["sha256"]] for e in entries]]
    manifest_hash = sha(json.dumps(packed, separators=(",", ":"), ensure_ascii=True).encode("ascii"))
    require(manifest_hash == checkpoint["manifestHash"])
    require(set(kinds) <= {e["kind"] for e in entries})
    return by_path, manifest_hash, total


def verify(bundle, checkpoint):
    require(exact(bundle, "manifest payloads"))
    manifest = bundle["manifest"]
    by_path, manifest_hash, total = verify_manifest(manifest, checkpoint)
    entries = manifest["entries"]
    payloads = bundle["payloads"]
    require(type(payloads) is list and len(payloads) == len(entries))
    decoded = {}
    for payload in payloads:
        require(exact(payload, "path base64"))
        path, encoded = payload["path"], payload["base64"]
        require(safe_path(path) and path in by_path and path not in decoded)
        entry = by_path[path]
        require(type(encoded) is str and len(encoded) == 4 * ((entry["byteLength"] + 2) // 3))
        raw = base64.b64decode(encoded, validate=True)
        require(base64.b64encode(raw).decode("ascii") == encoded
                and len(raw) == entry["byteLength"] and sha(raw) == entry["sha256"])
        decoded[path] = raw
    return manifest, decoded, manifest_hash, total


def write_exclusive(path, raw):
    # A private, newly created output root and trusted local parent are
    # required. Never follow an existing file or overwrite a prior restore.
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "wb") as stream:
        stream.write(raw)
        stream.flush()
        os.fsync(stream.fileno())


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=True, indent=2) + "\n").encode("utf-8")


def restore(bundle_path, checkpoint_path, destination):
    require(not os.path.samefile(bundle_path, checkpoint_path))
    manifest, decoded, manifest_hash, total = verify(
        load(bundle_path, MAX_BUNDLE), load(checkpoint_path, MAX_CHECKPOINT))
    restore_verified(manifest, decoded, manifest_hash, total, destination)


def restore_verified(manifest, decoded, manifest_hash, total, destination):
    # Validation completes before any output is created. An interrupted write
    # may leave an incomplete private directory; no receipt is written until
    # all copied bytes are reread. Never delete arbitrary destination contents.
    destination.mkdir(mode=0o700, parents=False, exist_ok=False)
    payload_root = destination / "payloads"
    payload_root.mkdir(mode=0o700)
    for path, raw in decoded.items():
        target = payload_root / path
        target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        write_exclusive(target, raw)
    for entry in manifest["entries"]:
        raw = (payload_root / entry["path"]).read_bytes()
        require(len(raw) == entry["byteLength"] and sha(raw) == entry["sha256"])
    write_exclusive(destination / "manifest.json", json_bytes(manifest))
    write_exclusive(destination / "restore-receipt.json", json_bytes(expected_receipt(manifest_hash, len(decoded), total)))


def expected_receipt(manifest_hash, count, total):
    return {
        "version": "1.0.0",
        "status": "restored_bytes_match",
        "manifestHash": manifest_hash,
        "artifactCount": count,
        "totalBytes": total,
        "semanticRestorationVerified": False,
        "operationalContinuityVerified": False,
        "independentReview": False,
        "exportAuthorized": False,
    }
def require_directory(path, names):
    # This is a quiescent, trusted-local-filesystem check, not a defense
    # against concurrent hostile path replacement.
    require(stat.S_ISDIR(path.lstat().st_mode))
    # Stop as soon as an unexpected entry appears; never traverse it.
    remaining = set(names)
    with os.scandir(path) as entries:
        for entry in entries:
            require(entry.name in remaining)
            remaining.remove(entry.name)
    require(not remaining)


def read_regular(path, limit):
    metadata = path.lstat()
    require(stat.S_ISREG(metadata.st_mode) and metadata.st_size <= limit)
    with path.open("rb") as stream:
        raw = stream.read(limit + 1)
    require(len(raw) <= limit)
    return raw


def read_json_regular(path, limit):
    return json.loads(read_regular(path, limit).decode("utf-8"),
                      object_pairs_hook=pairs, parse_constant=reject_constant)


def verify_restored(checkpoint_path, destination):
    require_directory(destination, {"payloads", "manifest.json", "restore-receipt.json"})
    checkpoint = load(checkpoint_path, MAX_CHECKPOINT)
    manifest = read_json_regular(destination / "manifest.json", 1024 * 1024)
    by_path, manifest_hash, total = verify_manifest(manifest, checkpoint)
    root = destination / "payloads"
    expected_dirs = {(): set()}
    for path in by_path:
        parts = tuple(path.split("/"))
        for index, name in enumerate(parts):
            expected_dirs.setdefault(parts[:index], set()).add(name)
    for directory, names in expected_dirs.items():
        require_directory(root.joinpath(*directory), names)
    for path, entry in by_path.items():
        raw = read_regular(root / path, entry["byteLength"])
        require(len(raw) == entry["byteLength"] and sha(raw) == entry["sha256"])
    receipt = read_json_regular(destination / "restore-receipt.json", MAX_CHECKPOINT)
    expected = expected_receipt(manifest_hash, len(by_path), total)
    # JSON serialization, not Python equality (False == 0), preserves types.
    require(json.dumps(receipt, sort_keys=True) == json.dumps(expected, sort_keys=True))

def run_gpg(source, home, fingerprint, encrypt, output_limit=None):
    # POSIX, locally installed trusted GnuPG. Pin a full encryption-key
    # fingerprint, not an email, name, short key ID, or downloaded key.
    require(os.name == "posix" and re.fullmatch(r"[0-9A-F]{40}", fingerprint) is not None)
    require(stat.S_ISDIR(home.lstat().st_mode))
    status_read, status_write = os.pipe()
    command = ["gpg", "--no-options", "--homedir", str(home.resolve()),
               "--batch", "--no-tty", "--disable-dirmngr", "--auto-key-locate", "local",
               "--no-auto-key-retrieve", "--no-auto-key-import", "--status-fd", str(status_write),
               "--output", "-"]
    if encrypt:
        command += ["--rfc4880", "--trust-model", "always", "--cipher-algo", "AES256",
                    "--no-compress", "--recipient", fingerprint + "!", "--encrypt"]
    else:
        command += ["--decrypt"]
    limit = output_limit if output_limit is not None else (MAX_CIPHERTEXT if encrypt else MAX_BUNDLE)
    require(type(limit) is int and 0 < limit <= MAX_CIPHERTEXT + 2 * 1024 * 1024)
    output, statuses = bytearray(), bytearray()
    proc = None
    try:
        try:
            proc = subprocess.Popen(command, stdin=source, stdout=subprocess.PIPE,
                                    stderr=subprocess.DEVNULL, pass_fds=(status_write,))
        finally:
            os.close(status_write)
        with selectors.DefaultSelector() as sel:
            sel.register(proc.stdout, selectors.EVENT_READ, (output, limit))
            sel.register(status_read, selectors.EVENT_READ, (statuses, MAX_GPG_STATUS))
            deadline = time.monotonic() + GPG_TIMEOUT
            while sel.get_map():
                remaining = deadline - time.monotonic()
                require(remaining > 0)
                events = sel.select(remaining)
                require(bool(events))
                for key, _ in events:
                    chunk = os.read(key.fd, 65536)
                    if not chunk:
                        sel.unregister(key.fileobj)
                        continue
                    buffer, bound = key.data
                    require(len(buffer) + len(chunk) <= bound)
                    buffer.extend(chunk)
            require(proc.wait(timeout=max(0.01, deadline - time.monotonic())) == 0)
        records = [line[9:].split() for line in statuses.decode("ascii", errors="strict").splitlines()
                   if line.startswith("[GNUPG:] ") and len(line) > 9]
        tags = [record[0] for record in records if record]
        require(bool(output))
        if encrypt:
            require(tags.count("END_ENCRYPTION") == 1)
        else:
            # Deliberately accept only the single-recipient MDC-protected
            # OpenPGP profile produced here. No symmetric/plaintext fallback.
            keys = [record[1] for record in records if record and record[0] == "DECRYPTION_KEY"
                    and len(record) >= 3]
            require(keys == [fingerprint] and tags.count("ENC_TO") == 1
                    and tags.count("DECRYPTION_OKAY") == 1 and tags.count("GOODMDC") == 1
                    and tags.count("END_DECRYPTION") == 1
                    and not any(tag in tags for tag in ("BADMDC", "ERRMDC", "DECRYPTION_FAILED",
                                                        "NODATA", "ERROR", "FAILURE")))
        return bytes(output)
    finally:
        os.close(status_read)
        if proc is not None:
            if proc.poll() is None:
                proc.kill()
                proc.wait()
            proc.stdout.close()


def encrypted_custody(source_path, checkpoint_path, destination, home, fingerprint, encrypt):
    require(not os.path.samefile(source_path, checkpoint_path))
    checkpoint = load(checkpoint_path, MAX_CHECKPOINT)
    metadata = source_path.lstat()
    limit = MAX_BUNDLE if encrypt else MAX_CIPHERTEXT
    require(stat.S_ISREG(metadata.st_mode) and 0 < metadata.st_size <= limit)
    # Both input and keyring must be quiescent and under local trusted custody.
    # The already-open regular input is reused after validation; no plaintext
    # temporary file is created. Concurrent filesystem attacks are out of scope.
    with source_path.open("rb") as source:
        require(0 < os.fstat(source.fileno()).st_size <= limit)
        if encrypt:
            raw = source.read(limit + 1)
            require(len(raw) <= limit)
            verify(parse_json(raw), checkpoint)
            source.seek(0)
            cipher = run_gpg(source, home, fingerprint, True)
            write_exclusive(destination, cipher)
        else:
            raw = run_gpg(source, home, fingerprint, False)
            manifest, decoded, manifest_hash, total = verify(parse_json(raw), checkpoint)
            restore_verified(manifest, decoded, manifest_hash, total, destination)



def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--bundle", type=Path)
    modes.add_argument("--verify-restored", action="store_true")
    modes.add_argument("--encrypt-bundle", type=Path)
    modes.add_argument("--decrypt-bundle", type=Path)
    parser.add_argument("--gpg-home", type=Path)
    parser.add_argument("--recipient")
    parser.add_argument("--checkpoint", required=True, type=Path)
    parser.add_argument("--destination", required=True, type=Path)
    args = parser.parse_args()

    encrypted = args.encrypt_bundle is not None or args.decrypt_bundle is not None
    if encrypted and (args.gpg_home is None or args.recipient is None):
        parser.error("encrypted custody requires an explicit local GnuPG home and recipient fingerprint")
    if not encrypted and (args.gpg_home is not None or args.recipient is not None):
        parser.error("GnuPG options are only valid for encrypted custody")
    os.umask(0o077)
    try:

        if args.encrypt_bundle is not None:
            encrypted_custody(args.encrypt_bundle, args.checkpoint, args.destination,
                              args.gpg_home, args.recipient, True)
        elif args.decrypt_bundle is not None:
            encrypted_custody(args.decrypt_bundle, args.checkpoint, args.destination,
                              args.gpg_home, args.recipient, False)
        elif args.verify_restored:
            verify_restored(args.checkpoint, args.destination)
        else:
            restore(args.bundle, args.checkpoint, args.destination)
    except (OSError, ValueError, TypeError, RecursionError, subprocess.TimeoutExpired):
        # No institutional identifiers, paths, raw data, or exception payloads
        # are emitted. An operator may inspect the private destination locally.
        print("Restore refused or incomplete. No verified restoration claimed.", file=sys.stderr)
        return 1
    if args.encrypt_bundle is not None:
        print("Encrypted candidate archive written for the pinned recipient. Custody and authorization remain unverified.")
    elif args.verify_restored:
        print("Existing restored bytes and receipt match the supplied commitment. Semantic and operational verification remain required.")
    else:
        print("Restored bytes match the supplied commitment. Semantic and operational verification remain required.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
