# OCI offline restoration — candidate operator procedure

Internal engineering candidate, not an approved institutional export or a replacement for OCI Data Handling.

The institution retains a separately authenticated manifest checkpoint and the authorized archive bundle, in private custody. Obtain the standalone restore program from the reviewed source revision before the outage. Verify its integrity through the institution's own trusted distribution procedure. The script requires Python 3.9+ and its standard library only; it does not call Nzila, Azure, identity providers, AI services or a package registry.

The bundle is a UTF-8 JSON object with exactly two keys: `manifest` (the existing institutional manifest version 1.0.0) and `payloads` (array of objects with `path` and canonical standard-base64 `base64`). The independent checkpoint is a separate JSON object with `institutionId`, `workbookId`, `manifestHash`, and `requiredKinds`. Do not derive the expected commitment from the archive you are attempting to verify. Independently establish scope, provenance, coverage and authorization first. This is a plaintext transport format; store and transfer it only using the institution's approved encrypted custody and access controls. No export generator or production disclosure path is authorized by this candidate.

Use a private local directory on a trusted filesystem, with an output parent controlled by the institution, not a shared or adversarial directory. The destination must not exist. For example:

```sh
python3 -I offline-restore.py --bundle institution-bundle.json --checkpoint separately-held-checkpoint.json --destination restored
```

The output contains `payloads/`, `manifest.json` and, only after successful copying and readback, `restore-receipt.json`. The process returns nonzero on refusal or incomplete restoration. Preserve any incomplete directory privately for authorized investigation or disposal; start again with a fresh destination. Do not assume that absence of a receipt is the only possible failure indicator: require a successful exit, exact receipt parsing and a separate readback during operational qualification. Do not treat a receipt from another run as evidence.

The script enforces the existing 500-file, 20 MiB/file and 50 MiB total payload bounds, plus bounded JSON input. It refuses unsafe portable paths and duplicate keys. File permissions are restrictive on POSIX; institution-managed OS ACLs and disk encryption are still required. No hostile local filesystem concurrency, crash durability of directory entries, encrypted archive format, or semantic compatibility claim is qualified.

After byte restoration, the institution must independently reconstruct the decisions and applicable governing instruments, inspect evidence and access restrictions, run its essential processes without the excluded provider/steward, and record any gaps and refusals. Use the succession exercise and closure/deferral mechanisms where applicable. Byte equality does not prove an authentic export, valid governance decision, usable service or independent operational continuity.

## Later independent readback (candidate)

Retain the separately authenticated checkpoint independently of the restored files.
On a quiescent trusted local filesystem, a different custodian can repeat the byte
verification without the original bundle and without writing any receipt or
modifying the restored directory:

```sh
python3 -I offline-restore.py --verify-restored --checkpoint separately-held-checkpoint.json --destination restored
```

Require a zero exit status. The command revalidates the manifest against the
separate commitment, exact directory membership, every bounded payload and the
complete receipt shape and values. It refuses missing/extra entries, symbolic
links at checked destination paths, wrong scope, changed bytes and forged
receipt fields. It does not authenticate the original checkpoint, prove when a
restore occurred, protect against concurrent hostile filesystem mutation,
establish custody or validate the meaning of any document. A malicious actor who
can replace the independent checkpoint can still create an internally consistent
archive. Do not derive the checkpoint from the restored manifest. No production
export or encryption authority is added.
