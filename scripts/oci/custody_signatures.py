"""Verify detached institutional custody checkpoint signatures; no signing or authority issuance."""
import os
import re
from functools import lru_cache
from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace

MAX_KEYRING = 256 * 1024
MAX_SIGNATURE = 64 * 1024
MAX_STATUS = 256 * 1024


def identity_rows(core,listing):
    """Parse GnuPG machine-readable public identities, not display names."""
    entries=[];owner=None;kind=None;finger=None
    for row in listing.splitlines():
        fields=row.split(b":")
        tag=fields[0]
        if tag in (b"sec",b"ssb"):
            raise ValueError("secret key material")
        if tag in (b"pub",b"sub"):
            core.require(kind is None and (tag==b"pub" or owner is not None))
            kind=tag;finger=None
        elif tag==b"fpr":
            core.require(kind is not None and finger is None and len(fields)>9
                         and re.fullmatch(rb"[0-9A-F]{40}",fields[9]) is not None)
            finger=fields[9].decode("ascii")
            if kind==b"pub":owner=finger
        elif tag==b"grp":
            core.require(kind is not None and finger is not None and owner is not None
                         and len(fields)>9 and re.fullmatch(rb"[0-9A-F]{40}",fields[9]) is not None)
            entries.append((owner,finger,fields[9].decode("ascii")))
            core.require(len(entries)<=2048)
            kind=None;finger=None
    core.require(kind is None and bool(entries))
    return merge_identities(core,(),entries)


def merge_identities(core,*inventories):
    # One underlying public-key grip may not appear under two OpenPGP
    # fingerprints or owners. Fingerprint and owner mappings are immutable
    # across independently supplied bundles. Identical repeated rows are OK.
    by_fingerprint={};by_grip={}
    for entries in inventories:
        for owner,finger,grip in entries:
            entry=(owner,finger,grip)
            core.require(finger not in by_fingerprint or by_fingerprint[finger]==entry)
            core.require(grip not in by_grip or by_grip[grip]==entry)
            by_fingerprint[finger]=entry;by_grip[grip]=entry
            core.require(len(by_fingerprint)<=12000)
    core.require(all(owner in by_fingerprint and by_fingerprint[owner][0]==owner for owner,_,_ in by_fingerprint.values()))
    return tuple(sorted(by_fingerprint.values()))


def identity_owners(core,inventory,keys,require_primary=False):
    indexed={finger:owner for owner,finger,_ in inventory}
    if require_primary:
        core.require(all(indexed.get(key)==key for key in keys))
    return {indexed.get(key,key) for key in keys}


def require_separate_identities(core,inventory,*groups):
    seen=set()
    for keys in groups:
        owners=identity_owners(core,inventory,keys)
        core.require(not seen.intersection(owners))
        seen.update(owners)


def recovery_identities(core,record):
    if record["version"]=="1.0.0":return ()
    core.require(record["version"]=="2.0.0")
    encoded=record.get("recoveryPublicKeys")
    limit=128*1024
    core.require(type(encoded) is str and len(encoded)<=4*((limit+2)//3))
    import base64
    public=base64.b64decode(encoded,validate=True)
    core.require(0<len(public)<=limit)
    identities=public_identities(core,public)
    known={finger for _,finger,_ in identities}
    all_keys=set(record["keys"])|set(record["retiredKeys"])
    core.require(all_keys.issubset(known))
    core.require(len(identity_owners(core,identities,record["keys"]))==3)
    require_separate_identities(core,identities,record["keys"],record["retiredKeys"])
    core.require({owner for owner,_,_ in identities}==identity_owners(core,identities,all_keys))
    return identities


@lru_cache(maxsize=24)
def public_identities(core,public_keys):
    core.require(type(public_keys) is bytes and 0<len(public_keys)<=MAX_KEYRING)
    with tempfile.TemporaryDirectory(prefix="oci-key-identities-") as directory:
        home=Path(directory)
        path=home/"keys.gpg";path.write_bytes(public_keys)
        cmd=["gpg","--no-options","--homedir",str(home),"--batch","--no-tty",
             "--disable-dirmngr","--no-auto-key-retrieve","--no-auto-key-import"]
        def run(*options):
            result=subprocess.run(cmd+list(options),stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=30,check=False)
            core.require(result.returncode==0 and len(result.stdout)<=MAX_STATUS)
            return result.stdout
        listing=run("--with-colons","--import-options","show-only","--dry-run","--import",str(path))
        core.require(not any(line.startswith((b"sec:",b"ssb:")) for line in listing.splitlines()))
        run("--import",str(path))
        core.require(not any(line.startswith((b"sec:",b"ssb:")) for line in run("--with-colons","--list-secret-keys").splitlines()))
        return identity_rows(core,run("--with-colons","--with-keygrip","--fingerprint","--fingerprint","--list-keys"))


def load_policy(core,fingerprint,checkpoint_pin,args,checkpoint,recovery_keys):
    policy_bytes = core.read_regular(args.signing_policy, core.MAX_CHECKPOINT)
    core.require(core.sha(policy_bytes) == args.signing_policy_hash)
    policy = core.parse_json(policy_bytes)
    core.require(core.exact(policy, "version checkpoint signers publicKeysHash threshold")
                 and policy["version"] == "1.0.0"
                 and policy["checkpoint"] == checkpoint_pin(checkpoint)
                 and type(policy["threshold"]) is int and policy["threshold"] == 2
                 and core.digest(policy["publicKeysHash"]))
    signers = policy["signers"]
    core.require(type(signers) is list and len(signers) == 3
                 and all(fingerprint(key) for key in signers)
                 and len(set(signers)) == 3 and signers == sorted(signers)
                 and not set(signers).intersection(recovery_keys))
    public_keys = core.read_regular(args.signing_public_keys, MAX_KEYRING)
    core.require(core.sha(public_keys) == policy["publicKeysHash"])
    identities=public_identities(core,public_keys)
    identity_owners(core,identities,signers,require_primary=True)
    require_separate_identities(core,identities,signers,recovery_keys)
    return signers, public_keys


def verify_detached(core,public_keys,signers,publication,signature_paths,verified_time=None):
    return _verify_detached(core,public_keys,signers,publication,signature_paths,verified_time,2)


def verify_replica_signature(core,public_keys,replica_key,publication,signature_path):
    # This is possession evidence ONLY. Never use a single replica
    # signature as an institutional quorum.
    core.require(type(replica_key) is str and re.fullmatch(r"[0-9A-F]{40}",replica_key))
    identities=public_identities(core,public_keys)
    core.require({owner for owner,_,_ in identities}=={replica_key})
    identity_owners(core,identities,[replica_key],require_primary=True)
    return _verify_detached(core,public_keys,[replica_key],publication,[signature_path],None,1)


def _verify_detached(core,public_keys,signers,publication,signature_paths,verified_time,minimum):
    # Copy the exact validated public metadata to a private, fresh GPG home.
    # Never import any secret keys from an externally supplied key bundle.
    core.require(type(signature_paths) is list and minimum in (1,2) and minimum <= len(signature_paths) <= 3
                 and (minimum==2 or len(signature_paths)==len(signers)==1))
    signatures = [core.read_regular(p, MAX_SIGNATURE) for p in signature_paths]
    with tempfile.TemporaryDirectory(prefix="oci-public-signatures-") as directory:
        home = Path(directory)
        cmd = ["gpg","--no-options","--homedir",str(home),"--batch","--no-tty",
               "--disable-dirmngr","--no-auto-key-retrieve","--no-auto-key-import","--status-fd","1"]
        if verified_time is not None:
            core.require(type(verified_time) is int and 946684800<=verified_time<=4102444800)
            cmd+=["--faked-system-time",str(verified_time)]
        def run(*options):
            result = subprocess.run(cmd+list(options), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                    timeout=30, check=False)
            core.require(result.returncode == 0 and len(result.stdout) <= MAX_STATUS)
            return result.stdout
        pub = home/"public.gpg";pub.write_bytes(public_keys)
        # Show-only inspection before import; only primary signing keys are
        # accepted as signers, never two subkeys of a single primary.
        listing = run("--with-colons","--import-options","show-only","--dry-run","--import",str(pub))
        rows = [line.split(b":") for line in listing.splitlines() if b":" in line]
        core.require(not any(row[0] in (b"sec",b"ssb") for row in rows))
        run("--import",str(pub))
        secret = run("--with-colons","--list-secret-keys")
        core.require(not any(line.startswith((b"sec:",b"ssb:")) for line in secret.splitlines()))
        data = home/"publication.json";data.write_bytes(publication)
        verified = set()
        for i, signature in enumerate(signatures):
            path = home/("signature-"+str(i));path.write_bytes(signature)
            status = run("--verify",str(path),str(data))
            lines = [line.decode("ascii",errors="replace").split() for line in status.splitlines()
                     if line.startswith(b"[GNUPG:] ")]
            valid = [line for line in lines if len(line)>1 and line[1]=="VALIDSIG"]
            bad = {"BADSIG","ERRSIG","NO_PUBKEY","EXPSIG","EXPKEYSIG","REVKEYSIG",
                   "KEYEXPIRED","SIGEXPIRED","KEYREVOKED","FAILURE","ERROR","NODATA"}
            core.require(len(valid)==1 and sum(line[1]=="GOODSIG" for line in lines if len(line)>1)==1
                         and not any(line[1] in bad for line in lines if len(line)>1))
            row=valid[0]
            # VALIDSIG: fingerprint, date, timestamp, expiry, version,
            # reserved, public-key algorithm, hash algorithm, class, primary.
            core.require(len(row)==12 and row[2]==row[11] and row[2] in signers
                         and row[9] in ("8","9","10") and row[10]=="00"
                         and row[2] not in verified)
            if verified_time is not None:core.require(row[4].isdigit() and int(row[4])<=verified_time)
            verified.add(row[2])
        core.require(len(verified)>=minimum)
    return verified


def verify(core, fingerprint, checkpoint_pin, args, checkpoint, recovery_keys, outgoing=False, role=None):
    # A trusted independent policy pin, not a policy supplied by the archive,
    # anchors this candidate. The caller must establish institutional authority.
    core.require(core.digest(args.signing_policy_hash) and core.digest(args.publication_hash))
    signers, public_keys = load_policy(core,fingerprint,checkpoint_pin,args,checkpoint,recovery_keys)
    publication = core.read_regular(args.publication, core.MAX_CHECKPOINT)
    core.require(core.sha(publication) == args.publication_hash)
    record = core.parse_json(publication)
    fields = "version purpose checkpoint signingPolicyHash custodyHead historyHash resolutionHash authorityRef"
    if type(record) is dict and record.get("version") in ("2.0.0", "3.0.0", "4.0.0", "5.0.0","6.0.0","7.0.0","8.0.0"):
        fields += " sequence previousPublicationHash"
        core.require(type(record.get("sequence")) is int and 1 <= record["sequence"] <= 1000
                     and core.digest(record.get("previousPublicationHash")))
        if record["version"] in ("3.0.0", "5.0.0"):
            fields += " previousSigningPolicyHash"
            core.require(core.digest(record.get("previousSigningPolicyHash"))
                         and record["previousSigningPolicyHash"] != record.get("signingPolicyHash")
                         and record["sequence"] >= 2)
        if record["version"] == "4.0.0":
            fields += " emergencySigningPolicyHash successorSigningPolicyHash mandateRef trigger"
            core.require(core.digest(record.get("emergencySigningPolicyHash"))
                         and core.digest(record.get("successorSigningPolicyHash"))
                         and len({record["emergencySigningPolicyHash"],record["successorSigningPolicyHash"],record.get("signingPolicyHash")})==3
                         and core.ref(record.get("mandateRef")) and record.get("trigger")=="permanent_quorum_loss"
                         and record["sequence"]>=2)
        if record["version"] == "5.0.0":
            fields += " emergencySigningPolicyHash mandatePublicationHash trigger triggerEvidenceRef"
            core.require(core.digest(record.get("emergencySigningPolicyHash"))
                         and core.digest(record.get("mandatePublicationHash"))
                         and record["mandatePublicationHash"]==record["previousPublicationHash"]
                         and len({record["emergencySigningPolicyHash"],record["previousSigningPolicyHash"],record.get("signingPolicyHash")})==3
                         and record.get("trigger")=="permanent_quorum_loss"
                         and core.ref(record.get("triggerEvidenceRef")) and record["sequence"]>=3)
    if type(record) is dict and record.get("version") in ("6.0.0","7.0.0","8.0.0"):
        if record["version"]=="6.0.0":
            fields+=" emergencySigningPolicyHash successorSigningPolicyHash mandateRef trigger previousStandingMandateHash expiresAtSequence"
            core.require(core.digest(record.get("emergencySigningPolicyHash"))
                         and core.digest(record.get("successorSigningPolicyHash"))
                         and core.digest(record.get("signingPolicyHash"))
                         and len({record["emergencySigningPolicyHash"],record["successorSigningPolicyHash"],record["signingPolicyHash"]})==3
                         and core.ref(record.get("mandateRef")) and record.get("trigger")=="permanent_quorum_loss"
                         and (record.get("previousStandingMandateHash") is None or core.digest(record["previousStandingMandateHash"]))
                         and type(record.get("sequence")) is int and type(record.get("expiresAtSequence")) is int
                         and record["sequence"]<record["expiresAtSequence"]<=min(1000,record["sequence"]+32))
        elif record["version"]=="7.0.0":
            fields+=" standingMandateHash mandateAction actionEvidenceRef"
            core.require(core.digest(record.get("standingMandateHash"))
                         and record.get("mandateAction") in ("suspend","revoke")
                         and core.ref(record.get("actionEvidenceRef")))
        elif record["version"]=="8.0.0":
            fields+=" previousSigningPolicyHash emergencySigningPolicyHash mandatePublicationHash trigger triggerEvidenceRef"
            core.require(core.digest(record.get("previousSigningPolicyHash"))
                         and core.digest(record.get("emergencySigningPolicyHash"))
                         and core.digest(record.get("mandatePublicationHash"))
                         and core.digest(record.get("signingPolicyHash"))
                         and len({record["emergencySigningPolicyHash"],record["previousSigningPolicyHash"],record["signingPolicyHash"]})==3
                         and record.get("trigger")=="permanent_quorum_loss"
                         and core.ref(record.get("triggerEvidenceRef")))
    core.require(not outgoing or (type(record) is dict and record.get("version") == "3.0.0"))
    core.require(role is None or (not outgoing and role in ("emergency","successor") and
                 record.get("version") in (("4.0.0","5.0.0","6.0.0","8.0.0") if role=="emergency" else ("4.0.0","6.0.0"))))
    policy_field = "previousSigningPolicyHash" if outgoing else ({"emergency":"emergencySigningPolicyHash","successor":"successorSigningPolicyHash"}.get(role,"signingPolicyHash"))
    core.require(core.exact(record, fields)
                 and record["version"] in ("1.0.0", "2.0.0", "3.0.0", "4.0.0", "5.0.0","6.0.0","7.0.0","8.0.0") and record["purpose"] == "oci-custody-publication"
                 and record["checkpoint"] == checkpoint_pin(checkpoint)
                 and record[policy_field] == args.signing_policy_hash
                 and record["custodyHead"] == args.custody_hash
                 and record["historyHash"] == args.history_hash
                 and record["resolutionHash"] == args.resolution_hash
                 and core.ref(record["authorityRef"]))
    verified = verify_detached(core,public_keys,signers,publication,args.publication_signature)
    return {"verifiedSignatureCount":len(verified),"keyIdentities":public_identities(core,public_keys),"institutionalAuthorityVerified":False,
            "freshnessVerified":False,"publicationBytes":publication,"policySigners":signers}


def verify_transition(core, fingerprint, checkpoint_pin, args, checkpoint, recovery_keys):
    current = verify(core,fingerprint,checkpoint_pin,args,checkpoint,recovery_keys)
    record = core.parse_json(current["publicationBytes"])
    core.require(record["version"] == "3.0.0")
    prior = SimpleNamespace(**vars(args))
    prior.signing_policy = args.previous_signing_policy
    prior.signing_policy_hash = args.previous_signing_policy_hash
    prior.signing_public_keys = args.previous_signing_public_keys
    prior.publication_signature = args.previous_publication_signature
    outgoing = verify(core,fingerprint,checkpoint_pin,prior,checkpoint,recovery_keys,outgoing=True)
    core.require(outgoing["publicationBytes"] == current["publicationBytes"]
                 and set(outgoing["policySigners"]) != set(current["policySigners"]))
    identities=merge_identities(core,current["keyIdentities"],outgoing["keyIdentities"])
    require_separate_identities(core,identities,set(current["policySigners"])|set(outgoing["policySigners"]),recovery_keys)
    return {**current,"keyIdentities":identities,"previousPolicyHash":prior.signing_policy_hash}



def verify_emergency(core, fingerprint, checkpoint_pin, args, checkpoint, recovery_keys):
    current=verify(core,fingerprint,checkpoint_pin,args,checkpoint,recovery_keys)
    record=core.parse_json(current["publicationBytes"])
    core.require(record["version"] in ("4.0.0","5.0.0","6.0.0","8.0.0"))
    def verify_role(role):
        prior=SimpleNamespace(**vars(args))
        prior.signing_policy=getattr(args,role+"_signing_policy")
        prior.signing_policy_hash=getattr(args,role+"_signing_policy_hash")
        prior.signing_public_keys=getattr(args,role+"_signing_public_keys")
        prior.publication_signature=getattr(args,role+"_publication_signature")
        proof=verify(core,fingerprint,checkpoint_pin,prior,checkpoint,recovery_keys,role=role)
        core.require(proof["publicationBytes"]==current["publicationBytes"])
        return proof
    emergency=verify_role("emergency")
    seen=set(current["policySigners"])
    core.require(not seen.intersection(emergency["policySigners"]))
    seen.update(emergency["policySigners"])
    identities=merge_identities(core,current["keyIdentities"],emergency["keyIdentities"])
    groups=[current["policySigners"],emergency["policySigners"],recovery_keys]
    result={**current,"emergencyPolicyHash":record["emergencySigningPolicyHash"]}
    if record["version"] in ("4.0.0","6.0.0"):
        successor=verify_role("successor")
        core.require(not seen.intersection(successor["policySigners"]))
        result["successorPolicyHash"]=record["successorSigningPolicyHash"]
        identities=merge_identities(core,identities,successor["keyIdentities"])
        groups.append(successor["policySigners"])
    require_separate_identities(core,identities,*groups)
    result["keyIdentities"]=identities
    return result
