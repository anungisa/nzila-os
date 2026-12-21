"""Actual GnuPG detached signatures on synthetic institutional publications."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace
import unittest

script=Path(__file__).resolve().with_name("offline-quorum.py")
spec=importlib.util.spec_from_file_location("quorum",script)
q=importlib.util.module_from_spec(spec);spec.loader.exec_module(q)
core=q.core
PIN={"institutionId":"fictional","workbookId":"workbook","manifestHash":"a"*64,"requiredKinds":["readme"]}
RECOVERY=["%040X"%i for i in range(1,4)]


class SignatureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp=tempfile.TemporaryDirectory(prefix="oci-signers-");cls.addClassCleanup(tmp.cleanup)
        cls.root=Path(tmp.name);cls.homes={}
        for i in range(18):
            home=cls.root/str(i);home.mkdir(mode=0o700)
            def cleanup(h):
                subprocess.run(["gpgconf","--homedir",str(h),"--kill","all"],
                               stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=False)
            cls.addClassCleanup(cleanup,home)
            cls.gpg(home,"--pinentry-mode","loopback","--passphrase","","--quick-generate-key",
                    "signer"+str(i)+"@example.invalid","rsa2048","sign","1d")
            rows=cls.gpg(home,"--with-colons","--list-keys").decode().splitlines()
            key=next(row.split(":")[9] for row in rows if row.startswith("fpr:"))
            cls.homes[key]=home
        cls.keys=sorted(cls.homes)
        cls.public=b"".join(cls.gpg(cls.homes[k],"--export",k) for k in cls.keys)
    @staticmethod
    def gpg(home,*args):
        return subprocess.run(["gpg","--no-options","--homedir",str(home),"--batch","--no-tty",
                               "--disable-dirmngr",*args],capture_output=True,check=True,timeout=30).stdout
    def setUp(self):
        tmp=tempfile.TemporaryDirectory(dir=self.root);self.addCleanup(tmp.cleanup)
        self.dir=Path(tmp.name);self.pub=self.dir/"public.gpg";self.pub.write_bytes(self.public)
        self.policy=self.dir/"policy.json";self.publication=self.dir/"publication.json"
        self.p={"version":"1.0.0","checkpoint":PIN,"signers":self.keys[:3],
                "publicKeysHash":core.sha(self.public),"threshold":2}
        self.r={"version":"1.0.0","purpose":"oci-custody-publication","checkpoint":PIN,
                "custodyHead":"b"*64,"historyHash":"c"*64,"resolutionHash":None,"authorityRef":"minute-1"}
        self.args=SimpleNamespace(signing_policy=self.policy,signing_public_keys=self.pub,
                                  publication=self.publication,custody_hash=self.r["custodyHead"],
                                  history_hash=self.r["historyHash"],resolution_hash=None)
        self.save()
    def save(self):
        self.policy.write_bytes(core.json_bytes(self.p));self.args.signing_policy_hash=core.sha(self.policy.read_bytes())
        self.r["signingPolicyHash"]=self.args.signing_policy_hash
        self.publication.write_bytes(core.json_bytes(self.r));self.args.publication_hash=core.sha(self.publication.read_bytes())
    def sign(self,keys):
        paths=[]
        for i,key in enumerate(keys):
            path=self.dir/("s"+str(i));path.unlink(missing_ok=True)
            self.gpg(self.homes[key],"--pinentry-mode","loopback","--passphrase","","--local-user",key+"!",
                     "--digest-algo","SHA256","--output",str(path),"--detach-sign",str(self.publication))
            paths.append(path)
        self.args.publication_signature=paths
    def verify(self,recovery=None):
        return q.custody_signatures.verify(core,q.fingerprint,q.checkpoint_pin,self.args,PIN,
                                          RECOVERY if recovery is None else recovery)
    def test_recursive_workspace_is_flat_private_and_same_filesystem(self):
        import os
        import sqlite3
        from contextlib import ExitStack
        from unittest.mock import patch
        paths=[]
        output=self.dir/"workspace-output";output.mkdir(mode=0o700)
        # A deeply nested replay is allowed to publish only to its own
        # requested output; the next staging workspace is a sibling, not
        # a descendant of the increasingly long intermediate paths.
        with ExitStack() as stack:
            root=Path(stack.enter_context(q.private_workspace(output)))
            paths.append(root)
            previous=root
            for _ in range(32):
                parent=previous/("intermediate-"+"x"*48);parent.mkdir(mode=0o700)
                current=Path(stack.enter_context(q.private_workspace(parent)))
                paths.append(current)
                self.assertEqual(current.parent,root)
                self.assertEqual(current.stat().st_dev,output.stat().st_dev)
                self.assertEqual(current.stat().st_mode&0o777,0o700)
                self.assertLess(len(os.fsencode(current/"journal.sqlite")),256)
                store=current/"journal.sqlite"
                conn=sqlite3.connect(store)
                try:
                    conn.execute("CREATE TABLE evidence (value TEXT)")
                    conn.execute("INSERT INTO evidence VALUES ('retained')")
                    conn.commit()
                finally:conn.close()
                target=parent/"published.sqlite"
                os.link(store,target)
                self.assertEqual(store.stat().st_ino,target.stat().st_ino)
                with self.assertRaises(FileExistsError):os.link(store,target)
                previous=current
            independent=self.dir/"independent-output";independent.mkdir()
            with q.private_workspace(independent) as directory:
                self.assertEqual(Path(directory).parent,independent)
            self.assertEqual(q._workspace_root.get(),root)
        self.assertTrue(all(not path.exists() for path in paths))
        self.assertIsNone(q._workspace_root.get())
        with self.assertRaises(RuntimeError):
            with q.private_workspace(output) as directory:
                failed=Path(directory)
                raise RuntimeError("synthetic failed replay")
        self.assertFalse(failed.exists())
        self.assertIsNone(q._workspace_root.get())

    def test_two_distinct_authorized_signatures(self):
        self.sign(self.keys[:2]);result=self.verify()
        self.assertEqual(result["verifiedSignatureCount"],2)
        self.assertFalse(result["institutionalAuthorityVerified"])
        self.assertFalse(result["freshnessVerified"])
    def test_three_authorized_signatures(self):
        self.sign(self.keys[:3]);self.assertEqual(self.verify()["verifiedSignatureCount"],3)
    def test_one_signature_refused(self):
        self.sign(self.keys[:1])
        with self.assertRaises(ValueError):self.verify()
    def test_duplicate_signer_refused(self):
        self.sign([self.keys[0]]*2)
        with self.assertRaises(ValueError):self.verify()
    def test_unapproved_signer_refused_even_when_public_key_known(self):
        self.sign([self.keys[0],self.keys[3]])
        with self.assertRaises(ValueError):self.verify()
    def test_recovery_signing_key_overlap_refused(self):
        self.sign(self.keys[:2])
        with self.assertRaises(ValueError):self.verify([self.keys[0],*RECOVERY])
    def test_tampered_publication_refused_even_with_updated_hash(self):
        self.sign(self.keys[:2]);self.r["authorityRef"]="other";self.save()
        with self.assertRaises(ValueError):self.verify()
    def test_wrong_scope_refused(self):
        self.r["checkpoint"]={**PIN,"institutionId":"other"};self.save();self.sign(self.keys[:2])
        with self.assertRaises(ValueError):self.verify()
    def test_stale_head_and_history_refused(self):
        self.sign(self.keys[:2]);self.args.custody_hash="d"*64
        with self.assertRaises(ValueError):self.verify()
        self.args.custody_hash=self.r["custodyHead"];self.args.history_hash="e"*64
        with self.assertRaises(ValueError):self.verify()
    def test_wrong_resolution_refused(self):
        self.sign(self.keys[:2]);self.args.resolution_hash="f"*64
        with self.assertRaises(ValueError):self.verify()
    def test_policy_substitution_refused(self):
        self.sign(self.keys[:2]);self.policy.write_bytes(self.policy.read_bytes()+b" ")
        with self.assertRaises(ValueError):self.verify()
    def test_public_key_bundle_substitution_refused(self):
        self.sign(self.keys[:2]);self.pub.write_bytes(self.pub.read_bytes()+b"x")
        with self.assertRaises(ValueError):self.verify()
    def test_wrong_threshold_refused(self):
        self.p["threshold"]=1;self.save();self.sign(self.keys[:2])
        with self.assertRaises(ValueError):self.verify()
    def test_sequence_bound_v2_publication_signatures(self):
        self.r.update(version="2.0.0",sequence=1,previousPublicationHash="0"*64)
        self.save();self.sign(self.keys[:2])
        self.assertEqual(self.verify()["publicationBytes"],self.publication.read_bytes())
    def test_sequence_tampering_refused_even_with_new_hash(self):
        self.r.update(version="2.0.0",sequence=1,previousPublicationHash="0"*64)
        self.save();self.sign(self.keys[:2]);self.r["sequence"]=2;self.save()
        with self.assertRaises(ValueError):self.verify()
    def test_boolean_sequence_refused(self):
        self.r.update(version="2.0.0",sequence=True,previousPublicationHash="0"*64)
        self.save();self.sign(self.keys[:2])
        with self.assertRaises(ValueError):self.verify()
    def transition(self):
        old_policy=self.dir/"old-policy.json"
        old_policy.write_bytes(self.policy.read_bytes())
        old_hash=core.sha(old_policy.read_bytes())
        self.p["signers"]=self.keys[1:4]
        self.r.update(version="3.0.0",sequence=2,previousPublicationHash="d"*64,
                      previousSigningPolicyHash=old_hash)
        self.save()
        self.sign(self.keys[:2])
        old_sigs=[]
        for i,path in enumerate(self.args.publication_signature):
            copy=self.dir/("old-sig-"+str(i));copy.write_bytes(path.read_bytes());old_sigs.append(copy)
        self.sign(self.keys[1:3])
        self.args.previous_signing_policy=old_policy
        self.args.previous_signing_policy_hash=old_hash
        self.args.previous_signing_public_keys=self.pub
        self.args.previous_publication_signature=old_sigs
    def verify_transition(self):
        return q.custody_signatures.verify_transition(core,q.fingerprint,q.checkpoint_pin,self.args,PIN,RECOVERY)
    def test_outgoing_and_incoming_signatures_bind_same_transition(self):
        self.transition()
        result=self.verify_transition()
        self.assertEqual(result["previousPolicyHash"],self.args.previous_signing_policy_hash)
        self.assertEqual(result["publicationBytes"],self.publication.read_bytes())
    def test_missing_outgoing_signature_refused(self):
        self.transition();self.args.previous_publication_signature=self.args.previous_publication_signature[:1]
        with self.assertRaises(ValueError):self.verify_transition()
    def test_incoming_signer_not_authorized_by_old_policy_refused(self):
        self.transition();self.sign([self.keys[0],self.keys[1]])
        with self.assertRaises(ValueError):self.verify_transition()
    def test_wrong_outgoing_pin_refused(self):
        self.transition();self.args.previous_signing_policy_hash="e"*64
        with self.assertRaises(ValueError):self.verify_transition()
    def test_changed_transition_after_outgoing_signatures_refused(self):
        self.transition();self.r["authorityRef"]="changed";self.save();self.sign(self.keys[1:3])
        with self.assertRaises(ValueError):self.verify_transition()
    def test_policy_change_without_signer_change_refused(self):
        self.transition()
        self.p["signers"]=self.keys[:3]
        new_public=self.dir/"new-public.gpg";new_public.write_bytes(self.public+b"\n")
        self.args.signing_public_keys=new_public
        self.p["publicKeysHash"]=core.sha(new_public.read_bytes())
        self.save();self.sign(self.keys[:2])
        # Both policies sign these exact bytes; signer sets still match.
        old_sigs=[]
        for i,path in enumerate(self.args.publication_signature):
            copy=self.dir/("same-signer-"+str(i));copy.write_bytes(path.read_bytes());old_sigs.append(copy)
        self.args.previous_publication_signature=old_sigs
        with self.assertRaises(ValueError):self.verify_transition()
    def make_role(self,name,keys):
        path=self.dir/(name+".json")
        path.write_bytes(core.json_bytes({**self.p,"signers":keys}))
        return path,core.sha(path.read_bytes())
    def role_sign(self,name,keys):
        self.sign(keys);paths=[]
        for i,path in enumerate(self.args.publication_signature):
            copy=self.dir/(name+"-"+str(i));copy.write_bytes(path.read_bytes());paths.append(copy)
        return paths
    def emergency_fixture(self,activation=False,overlap=False):
        emergency_keys=self.keys[2:5] if overlap else self.keys[3:6]
        successor_keys=self.keys[6:9]
        ep,eh=self.make_role("emergency",emergency_keys)
        sp,sh=self.make_role("successor",successor_keys)
        old_hash=self.args.signing_policy_hash
        if activation:
            self.p["signers"]=successor_keys
            self.r.update(version="5.0.0",sequence=3,previousPublicationHash="d"*64,
                          previousSigningPolicyHash=old_hash,emergencySigningPolicyHash=eh,
                          mandatePublicationHash="d"*64,trigger="permanent_quorum_loss",
                          triggerEvidenceRef="attestation-1")
        else:
            self.r.update(version="4.0.0",sequence=2,previousPublicationHash="d"*64,
                          emergencySigningPolicyHash=eh,successorSigningPolicyHash=sh,
                          mandateRef="constitution-1",trigger="permanent_quorum_loss")
        self.save()
        self.args.emergency_signing_policy=ep
        self.args.emergency_signing_policy_hash=eh
        self.args.emergency_signing_public_keys=self.pub
        self.args.emergency_publication_signature=self.role_sign("emergency",emergency_keys[:2])
        self.args.successor_signing_policy=sp if not activation else None
        self.args.successor_signing_policy_hash=sh if not activation else None
        self.args.successor_signing_public_keys=self.pub if not activation else None
        self.args.successor_publication_signature=self.role_sign("successor",successor_keys[:2]) if not activation else None
        self.sign(successor_keys[:2] if activation else self.keys[:2])
    def verify_emergency(self):
        return q.custody_signatures.verify_emergency(core,q.fingerprint,q.checkpoint_pin,self.args,PIN,RECOVERY)
    def test_mandate_three_distinct_policy_quorums(self):
        self.emergency_fixture()
        result=self.verify_emergency()
        self.assertEqual(result["successorPolicyHash"],self.r["successorSigningPolicyHash"])
    def test_activation_emergency_and_predesignated_successor_signatures(self):
        self.emergency_fixture(activation=True)
        result=self.verify_emergency()
        self.assertEqual(result["emergencyPolicyHash"],self.r["emergencySigningPolicyHash"])
    def test_mandate_overlap_refused(self):
        self.emergency_fixture(overlap=True)
        with self.assertRaises(ValueError):self.verify_emergency()
    def test_mandate_missing_successor_acknowledgment_refused(self):
        self.emergency_fixture();self.args.successor_publication_signature=self.args.successor_publication_signature[:1]
        with self.assertRaises(ValueError):self.verify_emergency()
    def test_activation_missing_emergency_quorum_refused(self):
        self.emergency_fixture(activation=True);self.args.emergency_publication_signature=self.args.emergency_publication_signature[:1]
        with self.assertRaises(ValueError):self.verify_emergency()
    def test_emergency_policy_substitution_refused(self):
        self.emergency_fixture();self.args.emergency_signing_policy_hash="0"*64
        with self.assertRaises(ValueError):self.verify_emergency()
    def test_mandate_tampering_refused_even_with_current_signatures(self):
        self.emergency_fixture();self.r["mandateRef"]="changed";self.save();self.sign(self.keys[:2])
        with self.assertRaises(ValueError):self.verify_emergency()
    def standing_fixture(self,activation=False):
        self.emergency_fixture(activation=activation)
        if activation:
            self.r.update(version="8.0.0",mandatePublicationHash="e"*64)
        else:
            self.r.update(version="6.0.0",previousStandingMandateHash=None,expiresAtSequence=20)
        self.save()
        self.args.emergency_publication_signature=self.role_sign("standing-emergency",self.keys[3:5])
        if not activation:
            self.args.successor_publication_signature=self.role_sign("standing-successor",self.keys[6:8])
        self.sign(self.keys[6:8] if activation else self.keys[:2])
    def test_standing_registration_requires_three_quorums(self):
        self.standing_fixture()
        self.assertEqual(self.verify_emergency()["successorPolicyHash"],self.r["successorSigningPolicyHash"])
    def test_standing_activation_can_reference_earlier_mandate(self):
        self.standing_fixture(activation=True)
        self.assertEqual(self.verify_emergency()["emergencyPolicyHash"],self.r["emergencySigningPolicyHash"])
    def test_standing_expiry_tamper_refused(self):
        self.standing_fixture();self.r["expiresAtSequence"]=21;self.save();self.sign(self.keys[:2])
        with self.assertRaises(ValueError):self.verify_emergency()
    def test_standing_control_is_ordinary_signed_event(self):
        self.r.update(version="7.0.0",sequence=3,previousPublicationHash="d"*64,
                      standingMandateHash="e"*64,mandateAction="suspend",actionEvidenceRef="minute-2")
        self.save();self.sign(self.keys[:2])
        self.assertEqual(self.verify()["verifiedSignatureCount"],2)
        self.r["mandateAction"]="resume";self.save();self.sign(self.keys[:2])
        with self.assertRaises(ValueError):self.verify()
    def replay_fixture(self,complete=False,recovery_material=None):
        root=self.dir/"transport";root.mkdir()
        self.checkpoint=self.dir/"checkpoint.json";self.checkpoint.write_bytes(core.json_bytes(PIN))
        history={"version":"1.0.0","checkpoint":PIN,"generation":1,"previousRecordHash":None,
                 "catalogHash":"a"*64,"keys":RECOVERY,"retiredKeys":[],"change":"initialize","authorityRef":"minute-1"}
        if complete or recovery_material is not None:
            import base64
            recovery=self.keys[12:15] if recovery_material is None else recovery_material[0]
            public=(b"".join(self.gpg(self.homes[key],"--export",key) for key in recovery)
                    if recovery_material is None else recovery_material[1])
            history.update(version="2.0.0",keys=recovery,recoveryPublicKeys=base64.b64encode(public).decode("ascii"))
        raw=core.json_bytes(history);head=core.sha(raw)
        self.r.update(version="2.0.0",sequence=1,previousPublicationHash="0"*64,
                      custodyHead=head,historyHash=q.history_commitment([head]))
        self.args.custody_hash=head;self.args.history_hash=self.r["historyHash"]
        self.save();self.sign(self.keys[:2])
        first=self.args.publication_hash;genesis=self.args.signing_policy_hash
        def event(n,roles):
            directory=root/("%04d"%n);directory.mkdir()
            (directory/"publication.json").write_bytes(self.publication.read_bytes())
            hist=directory/"history";hist.mkdir();(hist/(head+".json")).write_bytes(raw)
            for name,policy,pub,sigs in roles:
                role=directory/name;role.mkdir()
                (role/"policy.json").write_bytes(policy.read_bytes())
                (role/"public.gpg").write_bytes(pub.read_bytes())
                for i,sig in enumerate(sigs,1):(role/("signature-%d.sig"%i)).write_bytes(sig.read_bytes())
        event(1,[("current",self.policy,self.pub,self.args.publication_signature)])
        self.transition()
        self.r["previousPublicationHash"]=first;self.save()
        old_sigs=self.role_sign("replay-old",self.keys[:2]);self.sign(self.keys[1:3])
        event(2,[("current",self.policy,self.pub,self.args.publication_signature),
                 ("previous",self.args.previous_signing_policy,self.pub,old_sigs)])
        final=self.args.publication_hash
        index=core.json_bytes({"version":"1.0.0","purpose":"oci-publication-transport",
                               "checkpoint":PIN,"publications":[first,final]})
        (root/"index.json").write_bytes(index)
        return SimpleNamespace(transport=root,transport_hash=core.sha(index),genesis_policy_hash=genesis,
                 final_policy_hash=self.args.signing_policy_hash,final_publication_hash=final,
                 destination=self.dir/"replayed.sqlite",local_store=None,local_publication_hash=None,local_policy_hash=None)
    def test_portable_replay_real_signatures_and_policy_succession(self):
        args=self.replay_fixture();q.replay_publications(args,PIN)
        state=q.custody_publication.inspect(core,args.destination,args.final_publication_hash,PIN,
                                           args.final_policy_hash,q.history_commitment)
        self.assertEqual(state["sequence"],2)
    def test_portable_replay_tampered_signature_leaves_no_destination(self):
        args=self.replay_fixture();(args.transport/"0002"/"previous"/"signature-1.sig").write_bytes(b"bad")
        with self.assertRaises(ValueError):q.replay_publications(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_portable_replay_wrong_genesis_refused(self):
        args=self.replay_fixture();args.genesis_policy_hash="f"*64
        with self.assertRaises(ValueError):q.replay_publications(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_portable_replay_wrong_final_anchor_refused(self):
        args=self.replay_fixture();args.final_publication_hash="f"*64
        with self.assertRaises(ValueError):q.replay_publications(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_portable_replay_existing_destination_untouched(self):
        args=self.replay_fixture();args.destination.write_bytes(b"keep")
        with self.assertRaises(OSError):q.replay_publications(args,PIN)
        self.assertEqual(args.destination.read_bytes(),b"keep")
    def test_portable_replay_unexpected_entry_refused(self):
        args=self.replay_fixture();(args.transport/"0002"/"extra").write_bytes(b"extra")
        with self.assertRaises(ValueError):q.replay_publications(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_portable_replay_divergent_local_refused(self):
        args=self.replay_fixture()
        p=q.custody_publication;local=self.dir/"local.sqlite";p.initialize(core,local)
        head="1"*64
        raw=core.json_bytes({"version":"2.0.0","purpose":"oci-custody-publication","checkpoint":PIN,
             "signingPolicyHash":args.genesis_policy_hash,"custodyHead":head,"historyHash":q.history_commitment([head]),
             "resolutionHash":None,"authorityRef":"rival","sequence":1,"previousPublicationHash":"0"*64})
        anchor=p.append_verified(core,local,"0"*64,raw,core.sha(raw),PIN,args.genesis_policy_hash,
                 {"recordHashes":[head],"selectedAncestors":[head]},q.history_commitment)
        args.local_store=local;args.local_publication_hash=anchor;args.local_policy_hash=args.genesis_policy_hash
        before=local.read_bytes()
        with self.assertRaises(ValueError):q.replay_publications(args,PIN)
        self.assertFalse(args.destination.exists());self.assertEqual(local.read_bytes(),before)
    def test_portable_replay_cli(self):
        args=self.replay_fixture()
        command=["python3","-I",str(script),"replay-publications","--checkpoint",str(self.checkpoint),
                 "--transport",str(args.transport),"--transport-hash",args.transport_hash,
                 "--genesis-policy-hash",args.genesis_policy_hash,"--final-policy-hash",args.final_policy_hash,
                 "--final-publication-hash",args.final_publication_hash,"--destination",str(args.destination)]
        result=subprocess.run(command,capture_output=True,timeout=60)
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertTrue(args.destination.exists())
    def export_args(self,args):
        return SimpleNamespace(publication_store=args.destination,final_publication_hash=args.final_publication_hash,
                               final_policy_hash=args.final_policy_hash,destination=self.dir/"exported")
    def test_evidence_roundtrip_without_original_transport(self):
        import shutil
        args=self.replay_fixture();q.replay_publications(args,PIN)
        shutil.rmtree(args.transport)
        export=self.export_args(args);pin=q.export_publications(export,PIN)
        args.transport=export.destination;args.transport_hash=pin;args.destination=self.dir/"second.sqlite"
        q.replay_publications(args,PIN)
        self.assertTrue(args.destination.exists())
    def test_evidence_tamper_blocks_export(self):
        import sqlite3
        args=self.replay_fixture();q.replay_publications(args,PIN)
        with sqlite3.connect(args.destination) as conn:
            conn.execute("DROP TRIGGER evidence_no_update")
            conn.execute("UPDATE publication_evidence SET evidence=?",(b"{}",))
        export=self.export_args(args)
        with self.assertRaises(ValueError):q.export_publications(export,PIN)
        self.assertFalse(export.destination.exists())
    def test_evidence_is_immutable(self):
        import sqlite3
        args=self.replay_fixture();q.replay_publications(args,PIN)
        with sqlite3.connect(args.destination) as conn:
            with self.assertRaises(sqlite3.DatabaseError):conn.execute("DELETE FROM publication_evidence")
            with self.assertRaises(sqlite3.DatabaseError):conn.execute("UPDATE publication_evidence SET evidence=?",(b"{}",))
    def test_export_existing_destination_refused(self):
        args=self.replay_fixture();q.replay_publications(args,PIN)
        export=self.export_args(args);export.destination.mkdir()
        (export.destination/"keep").write_bytes(b"keep")
        with self.assertRaises(OSError):q.export_publications(export,PIN)
        self.assertEqual((export.destination/"keep").read_bytes(),b"keep")
    def test_missing_legacy_evidence_refused(self):
        args=self.replay_fixture();q.replay_publications(args,PIN)
        import sqlite3
        with sqlite3.connect(args.destination) as conn:
            conn.execute("DROP TRIGGER evidence_no_delete");conn.execute("DELETE FROM publication_evidence")
        export=self.export_args(args)
        with self.assertRaises(ValueError):q.export_publications(export,PIN)
        self.assertFalse(export.destination.exists())
    def test_evidence_path_traversal_refused(self):
        target=self.dir/"materialized"
        raw=core.json_bytes({"publication.json":"e30=","../escape":"e30="})
        with self.assertRaises(ValueError):q.materialize_evidence(target,raw,b"{}")
        self.assertFalse(target.exists())
    def test_normal_publish_cli_preserves_evidence(self):
        args=self.replay_fixture();root=args.transport/"0001"
        raw=core.parse_json((root/"publication.json").read_bytes())
        digest=core.sha((root/"publication.json").read_bytes())
        store=self.dir/"normal.sqlite";q.custody_publication.initialize(core,store)
        command=["python3","-I",str(script),"publish","--checkpoint",str(self.checkpoint),
                 "--custody-hash",raw["custodyHead"],"--history",str(root/"history"),"--history-hash",raw["historyHash"],
                 "--publication-store",str(store),"--expected-previous-publication","0"*64,
                 "--publication",str(root/"publication.json"),"--publication-hash",digest,
                 "--signing-policy",str(root/"current"/"policy.json"),"--signing-policy-hash",raw["signingPolicyHash"],
                 "--signing-public-keys",str(root/"current"/"public.gpg"),
                 "--publication-signature",str(root/"current"/"signature-1.sig"),
                 "--publication-signature",str(root/"current"/"signature-2.sig")]
        result=subprocess.run(command,capture_output=True,timeout=60)
        self.assertEqual(result.returncode,0,result.stderr)
        entries=q.custody_publication.evidence_snapshot(core,store,digest,PIN,raw["signingPolicyHash"],q.history_commitment)
        self.assertEqual(len(entries),1)
        self.assertEqual(entries[0][0],digest)
    def test_evidence_failed_insert_rolls_back_publication(self):
        import sqlite3
        args=self.replay_fixture();root=args.transport/"0001"
        store=self.dir/"blocked.sqlite";q.custody_publication.initialize(core,store)
        with sqlite3.connect(store) as conn:
            conn.execute("CREATE TRIGGER block_evidence BEFORE INSERT ON publication_evidence BEGIN SELECT RAISE(ABORT,'test'); END")
        digest=core.sha((root/"publication.json").read_bytes())
        with self.assertRaises(sqlite3.DatabaseError):
            q.transport_event(root,digest,PIN,store,"0"*64)
        state=q.custody_publication.inspect(core,store,"0"*64,PIN,args.genesis_policy_hash,q.history_commitment)
        self.assertEqual(state["sequence"],0)
    def release_fixture(self):
        replay=self.replay_fixture();q.replay_publications(replay,PIN)
        root=replay.transport/"0002";current=root/"current"
        args=SimpleNamespace(publication_store=replay.destination,final_publication_hash=replay.final_publication_hash,
                 final_policy_hash=replay.final_policy_hash,transport=replay.transport,action="register",
                 history=root/"history",resolution=None,signing_policy=current/"policy.json",
                 signing_policy_hash=replay.final_policy_hash,signing_public_keys=current/"public.gpg",
                 recipient_ref="recipient-1",recipient_key=self.keys[8],purpose_ref="continuity-review",
                 decision=self.dir/"release.json")
        decision={"version":"1.0.0","purpose":"oci-release-authorization","checkpoint":PIN,
                  "signingPolicyHash":args.final_policy_hash,"publicationHash":args.final_publication_hash,
                  "authorityRef":"release-minute","transportHash":q.release_transport_digest(args,PIN),
                  "recipientRef":args.recipient_ref,"recipientKey":args.recipient_key,
                  "purposeRef":args.purpose_ref,"scope":"complete-publication-history","releaseId":"release-1"}
        self.sign_release(args,decision)
        return args,decision
    def sign_release(self,args,decision,keys=None):
        args.decision.write_bytes(core.json_bytes(decision));args.decision_hash=core.sha(args.decision.read_bytes())
        sigs=[]
        for i,key in enumerate(keys or self.keys[1:3]):
            path=self.dir/("release-sig-"+str(i));path.unlink(missing_ok=True)
            self.gpg(self.homes[key],"--pinentry-mode","loopback","--passphrase","","--local-user",key+"!",
                     "--digest-algo","SHA256","--output",str(path),"--detach-sign",str(args.decision))
            sigs.append(path)
        args.publication_signature=sigs
    def test_release_registration_and_inspection(self):
        args,_=self.release_fixture();q.release_decision(args,PIN)
        args.action="inspect";q.release_decision(args,PIN)
    def test_release_unregistered_refused(self):
        import sqlite3
        args,_=self.release_fixture();args.action="inspect"
        with self.assertRaises((ValueError,sqlite3.Error)):q.release_decision(args,PIN)
    def test_release_wrong_recipient_refused(self):
        args,_=self.release_fixture();args.recipient_ref="other"
        with self.assertRaises(ValueError):q.release_decision(args,PIN)
    def test_release_wrong_purpose_refused(self):
        args,_=self.release_fixture();args.purpose_ref="other"
        with self.assertRaises(ValueError):q.release_decision(args,PIN)
    def test_release_transport_tamper_refused(self):
        args,_=self.release_fixture()
        (args.transport/"0002"/"current"/"signature-1.sig").write_bytes(b"tampered")
        with self.assertRaises(ValueError):q.release_decision(args,PIN)
    def test_release_extra_file_refused(self):
        args,_=self.release_fixture();(args.transport/"extra").write_bytes(b"extra")
        with self.assertRaises(ValueError):q.release_decision(args,PIN)
    def test_release_missing_quorum_refused(self):
        args,_=self.release_fixture();args.publication_signature=args.publication_signature[:1]
        with self.assertRaises(ValueError):q.release_decision(args,PIN)
    def test_release_duplicate_grant_refused(self):
        args,_=self.release_fixture();q.release_decision(args,PIN)
        with self.assertRaises(ValueError):q.release_decision(args,PIN)
    def test_release_revocation_without_transport_blocks_inspection(self):
        args,grant=self.release_fixture();q.release_decision(args,PIN)
        rev=SimpleNamespace(**vars(args));rev.action="revoke";rev.transport=None
        rev.recipient_ref=rev.recipient_key=rev.purpose_ref=None;rev.decision=self.dir/"revocation.json"
        self.sign_release(rev,{"version":"1.0.0","purpose":"oci-release-revocation","checkpoint":PIN,
                   "signingPolicyHash":args.final_policy_hash,"publicationHash":args.final_publication_hash,
                   "authorityRef":"revoke-minute","grantHash":args.decision_hash,"revocationEvidenceRef":"review-1"})
        q.release_decision(rev,PIN)
        self.sign_release(args,grant);args.action="inspect"
        with self.assertRaises(ValueError):q.release_decision(args,PIN)
    def test_release_recipient_signer_overlap_refused(self):
        args,decision=self.release_fixture();args.recipient_key=decision["recipientKey"]=self.keys[1]
        self.sign_release(args,decision)
        with self.assertRaises(ValueError):q.release_decision(args,PIN)
    def encryption_fixture(self):
        args,decision=self.release_fixture()
        home=self.dir/"recipient-home";home.mkdir(mode=0o700)
        self.addCleanup(lambda:subprocess.run(["gpgconf","--homedir",str(home),"--kill","all"],capture_output=True))
        self.gpg(home,"--pinentry-mode","loopback","--passphrase","","--quick-generate-key",
                 "recipient@example.invalid","rsa2048","encr","1d")
        rows=self.gpg(home,"--with-colons","--list-keys").decode().splitlines()
        key=next(row.split(":")[9] for row in rows if row.startswith("fpr:"))
        args.recipient_key=decision["recipientKey"]=key
        args.recipient_public_key=self.dir/"recipient.gpg"
        args.recipient_public_key.write_bytes(self.gpg(home,"--export",key))
        args.destination=self.dir/"release.gpg"
        self.sign_release(args,decision);q.release_decision(args,PIN);args.action="inspect"
        return args,decision,home
    def test_encrypted_release_real_recipient_roundtrip(self):
        args,decision,home=self.encryption_fixture()
        q.release_decision(args,PIN,encrypt=True)
        with args.destination.open("rb") as source:
            envelope=core.parse_json(core.run_gpg(source,home,args.recipient_key,False))
        import base64
        self.assertEqual(envelope["grantHash"],args.decision_hash)
        self.assertEqual(base64.b64decode(envelope["grant"]),args.decision.read_bytes())
        digest,files=q.release_transport_snapshot(args,PIN)
        self.assertEqual(digest,decision["transportHash"])
        self.assertEqual({k:base64.b64decode(v) for k,v in envelope["files"].items()},files)
    def test_encrypted_release_wrong_public_key_refused(self):
        args,_,_=self.encryption_fixture()
        args.recipient_public_key.write_bytes(self.gpg(self.homes[self.keys[0]],"--export",self.keys[0]))
        with self.assertRaises(ValueError):q.release_decision(args,PIN,encrypt=True)
        self.assertFalse(args.destination.exists())
    def test_encrypted_release_secret_key_bundle_refused(self):
        args,_,home=self.encryption_fixture()
        args.recipient_public_key.write_bytes(self.gpg(home,"--pinentry-mode","loopback","--passphrase","","--export-secret-keys",args.recipient_key))
        with self.assertRaises(ValueError):q.release_decision(args,PIN,encrypt=True)
        self.assertFalse(args.destination.exists())
    def test_encrypted_release_existing_destination_untouched(self):
        args,_,_=self.encryption_fixture();args.destination.write_bytes(b"keep")
        with self.assertRaises(OSError):q.release_decision(args,PIN,encrypt=True)
        self.assertEqual(args.destination.read_bytes(),b"keep")
    def test_encrypted_release_revocation_blocks_new_ciphertext(self):
        args,grant,_=self.encryption_fixture()
        rev=SimpleNamespace(**vars(args));rev.action="revoke";rev.transport=None
        rev.recipient_ref=rev.recipient_key=rev.purpose_ref=None;rev.decision=self.dir/"revocation.json"
        self.sign_release(rev,{"version":"1.0.0","purpose":"oci-release-revocation","checkpoint":PIN,
                   "signingPolicyHash":args.final_policy_hash,"publicationHash":args.final_publication_hash,
                   "authorityRef":"revoke-minute","grantHash":args.decision_hash,"revocationEvidenceRef":"review-1"})
        q.release_decision(rev,PIN)
        self.sign_release(args,grant)
        with self.assertRaises(ValueError):q.release_decision(args,PIN,encrypt=True)
        self.assertFalse(args.destination.exists())
    def test_encrypted_release_changed_transport_refused(self):
        args,_,_=self.encryption_fixture()
        (args.transport/"0002"/"current"/"signature-1.sig").write_bytes(b"tampered")
        with self.assertRaises(ValueError):q.release_decision(args,PIN,encrypt=True)
        self.assertFalse(args.destination.exists())
    def open_fixture(self):
        args,grant,home=self.encryption_fixture()
        q.release_decision(args,PIN,encrypt=True)
        genesis=core.parse_json((args.transport/"0001"/"publication.json").read_bytes())["signingPolicyHash"]
        opened=SimpleNamespace(ciphertext=args.destination,ciphertext_hash=core.sha(args.destination.read_bytes()),
                    gpg_home=home,recipient_key=args.recipient_key,recipient_ref=args.recipient_ref,
                    purpose_ref=args.purpose_ref,grant_hash=args.decision_hash,genesis_policy_hash=genesis,
                    final_policy_hash=args.final_policy_hash,final_publication_hash=args.final_publication_hash,
                    destination=self.dir/"recipient.sqlite",local_store=None,local_publication_hash=None,local_policy_hash=None)
        return opened,args
    def test_open_release_independent_recipient_replay(self):
        import shutil
        opened,args=self.open_fixture()
        shutil.rmtree(args.transport);args.publication_store.unlink()
        q.open_release(opened,PIN)
        state=q.custody_publication.inspect(core,opened.destination,opened.final_publication_hash,PIN,
                     opened.final_policy_hash,q.history_commitment)
        self.assertEqual(state["sequence"],2)
    def test_open_release_wrong_recipient_refused(self):
        opened,_=self.open_fixture();opened.recipient_ref="other"
        with self.assertRaises(ValueError):q.open_release(opened,PIN)
        self.assertFalse(opened.destination.exists())
    def test_open_release_wrong_purpose_refused(self):
        opened,_=self.open_fixture();opened.purpose_ref="other"
        with self.assertRaises(ValueError):q.open_release(opened,PIN)
        self.assertFalse(opened.destination.exists())
    def test_open_release_wrong_grant_pin_refused(self):
        opened,_=self.open_fixture();opened.grant_hash="d"*64
        with self.assertRaises(ValueError):q.open_release(opened,PIN)
        self.assertFalse(opened.destination.exists())
    def test_open_release_wrong_genesis_refused(self):
        opened,_=self.open_fixture();opened.genesis_policy_hash="d"*64
        with self.assertRaises(ValueError):q.open_release(opened,PIN)
        self.assertFalse(opened.destination.exists())
    def test_open_release_wrong_ciphertext_pin_refused(self):
        opened,_=self.open_fixture();opened.ciphertext_hash="d"*64
        with self.assertRaises(ValueError):q.open_release(opened,PIN)
        self.assertFalse(opened.destination.exists())
    def test_open_release_existing_destination_untouched(self):
        opened,_=self.open_fixture();opened.destination.write_bytes(b"keep")
        with self.assertRaises(OSError):q.open_release(opened,PIN)
        self.assertEqual(opened.destination.read_bytes(),b"keep")
    def test_open_release_cli(self):
        opened,_=self.open_fixture()
        command=["python3","-I",str(script),"open-release","--checkpoint",str(self.checkpoint)]
        for name in ("ciphertext","ciphertext_hash","gpg_home","recipient_key","recipient_ref","purpose_ref",
                     "grant_hash","genesis_policy_hash","final_policy_hash","final_publication_hash","destination"):
            command.extend(["--"+name.replace("_","-"),str(getattr(opened,name))])
        result=subprocess.run(command,capture_output=True,timeout=60)
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertTrue(opened.destination.exists())
    def revocation_fixture(self):
        opened,args=self.open_fixture()
        prepared=SimpleNamespace(publication_store=args.publication_store,final_publication_hash=args.final_publication_hash,
                      final_policy_hash=args.final_policy_hash,sequence=1,previous_revocation_checkpoint=None,
                      previous_revocation_hash=None,destination=self.dir/"revocation-checkpoint.json")
        q.prepare_revocation_checkpoint(prepared,PIN)
        opened.previous_revocation_checkpoint=None;opened.previous_revocation_hash=None
        self.sign_checkpoint(opened,prepared.destination)
        return opened,args,prepared
    def sign_checkpoint(self,opened,path):
        opened.revocation_checkpoint=path;opened.revocation_hash=core.sha(path.read_bytes())
        sigs=[]
        for i,key in enumerate(self.keys[1:3]):
            dest=self.dir/("checkpoint-sig-%d"%i);dest.unlink(missing_ok=True)
            self.gpg(self.homes[key],"--pinentry-mode","loopback","--passphrase","","--local-user",key+"!",
                     "--digest-algo","SHA256","--output",str(dest),"--detach-sign",str(path))
            sigs.append(dest)
        opened.revocation_signature=sigs
    def test_current_release_independent_checkpoint(self):
        opened,_,_=self.revocation_fixture()
        q.open_release(opened,PIN,require_revocation=True)
        self.assertTrue(opened.destination.exists())
    def test_current_release_wrong_revocation_pin(self):
        opened,_,_=self.revocation_fixture();opened.revocation_hash="d"*64
        with self.assertRaises(ValueError):q.open_release(opened,PIN,require_revocation=True)
        self.assertFalse(opened.destination.exists())
    def test_current_release_missing_checkpoint_quorum(self):
        opened,_,_=self.revocation_fixture();opened.revocation_signature=opened.revocation_signature[:1]
        with self.assertRaises(ValueError):q.open_release(opened,PIN,require_revocation=True)
        self.assertFalse(opened.destination.exists())
    def test_current_release_revoked_after_encryption_refused(self):
        opened,args,prepared=self.revocation_fixture()
        rev=SimpleNamespace(**vars(args));rev.action="revoke";rev.transport=None
        rev.recipient_ref=rev.recipient_key=rev.purpose_ref=None;rev.decision=self.dir/"revocation.json"
        self.sign_release(rev,{"version":"1.0.0","purpose":"oci-release-revocation","checkpoint":PIN,
                    "signingPolicyHash":args.final_policy_hash,"publicationHash":args.final_publication_hash,
                    "authorityRef":"revoke-minute","grantHash":opened.grant_hash,"revocationEvidenceRef":"review-1"})
        q.release_decision(rev,PIN)
        prepared.sequence=2;prepared.previous_revocation_checkpoint=prepared.destination
        prepared.previous_revocation_hash=opened.revocation_hash;prepared.destination=self.dir/"checkpoint-2.json"
        q.prepare_revocation_checkpoint(prepared,PIN)
        opened.previous_revocation_checkpoint=prepared.previous_revocation_checkpoint
        opened.previous_revocation_hash=prepared.previous_revocation_hash
        self.sign_checkpoint(opened,prepared.destination)
        with self.assertRaises(ValueError):q.open_release(opened,PIN,require_revocation=True)
        self.assertFalse(opened.destination.exists())
    def test_current_release_omitted_grant_refused(self):
        opened,_,prepared=self.revocation_fixture()
        record=core.parse_json(prepared.destination.read_bytes());record["grants"]=[]
        candidate=self.dir/"omitted.json";candidate.write_bytes(core.json_bytes(record))
        self.sign_checkpoint(opened,candidate)
        with self.assertRaises(ValueError):q.open_release(opened,PIN,require_revocation=True)
    def test_revocation_checkpoint_cannot_remove_prior_revocation(self):
        opened,_,prepared=self.revocation_fixture()
        prior=core.parse_json(prepared.destination.read_bytes());prior["revoked"]=[opened.grant_hash]
        path=self.dir/"prior.json";path.write_bytes(core.json_bytes(prior))
        record={**prior,"sequence":2,"previousCheckpointHash":core.sha(path.read_bytes()),"revoked":[]}
        with self.assertRaises(ValueError):q.check_revocation_predecessor(record,path,record["previousCheckpointHash"],
                   PIN,opened.final_publication_hash,opened.final_policy_hash)
    def test_revocation_checkpoint_rollback_refused_against_prior_pin(self):
        opened,_,prepared=self.revocation_fixture()
        opened.previous_revocation_checkpoint=prepared.destination;opened.previous_revocation_hash=opened.revocation_hash
        with self.assertRaises(ValueError):q.open_release(opened,PIN,require_revocation=True)
    def fork_fixture(self,complete=False):
        import shutil
        left=self.replay_fixture(complete=complete)
        right=self.dir/"rival";shutil.copytree(left.transport,right)
        self.r["authorityRef"]="rival-minute";self.save()
        old=self.role_sign("rival-old",self.keys[:2]);self.sign(self.keys[1:3])
        terminal=right/"0002"
        (terminal/"publication.json").write_bytes(self.publication.read_bytes())
        for role,sigs in (("previous",old),("current",self.args.publication_signature)):
            for i,sig in enumerate(sigs,1):(terminal/role/("signature-%d.sig"%i)).write_bytes(sig.read_bytes())
        index=core.parse_json((right/"index.json").read_bytes())
        index["publications"][-1]=self.args.publication_hash
        (right/"index.json").write_bytes(core.json_bytes(index))
        policy,policy_hash=self.make_role("adjudicator",self.keys[6:9])
        args=SimpleNamespace(left_transport=left.transport,left_index_hash=left.transport_hash,
                 left_publication_hash=left.final_publication_hash,left_policy_hash=left.final_policy_hash,
                 right_transport=right,right_index_hash=core.sha((right/"index.json").read_bytes()),
                 right_publication_hash=self.args.publication_hash,right_policy_hash=self.args.signing_policy_hash,
                 genesis_policy_hash=left.genesis_policy_hash,adjudicator_policy=policy,
                 adjudicator_policy_hash=policy_hash,adjudicator_public_keys=self.pub,
                 mandate_ref="preexisting-constitution",decision=self.dir/"fork.json",destination=self.dir/"dossier")
        a=q.fork_branch(args,PIN,"left",self.dir/"left-test.sqlite")
        b=q.fork_branch(args,PIN,"right",self.dir/"right-test.sqlite")
        decision={"version":"1.0.0","purpose":"oci-publication-fork-adjudication","checkpoint":PIN,
                  "genesisPolicyHash":args.genesis_policy_hash,"adjudicatorPolicyHash":policy_hash,
                  "mandateRef":args.mandate_ref,"incidentRef":"split-1","authorityRef":"adjudication-minute",
                  "commonSequence":1,"commonAnchor":index["publications"][0],
                  "branches":sorted([a[0],b[0]],key=lambda item:item["publicationHash"]),
                  "selectedPublicationHash":a[0]["publicationHash"]}
        self.sign_fork(args,decision)
        return args,decision
    def sign_fork(self,args,decision,keys=None):
        args.decision.write_bytes(core.json_bytes(decision));args.decision_hash=core.sha(args.decision.read_bytes())
        paths=[]
        for i,key in enumerate(keys or self.keys[6:8]):
            path=self.dir/("fork-sig-%d"%i);path.unlink(missing_ok=True)
            self.gpg(self.homes[key],"--pinentry-mode","loopback","--passphrase","","--local-user",key+"!",
                     "--digest-algo","SHA256","--output",str(path),"--detach-sign",str(args.decision))
            paths.append(path)
        args.adjudicator_signature=paths
    def test_fork_adjudication_preserves_both_branches(self):
        args,decision=self.fork_fixture();q.adjudicate_fork(args,PIN)
        receipt=core.parse_json((args.destination/"receipt.json").read_bytes())
        self.assertFalse(receipt["authorityActivated"])
        self.assertEqual(receipt["selectedPublicationHash"],decision["selectedPublicationHash"])
        self.assertTrue((args.destination/"left.sqlite").exists())
        self.assertTrue((args.destination/"right.sqlite").exists())
    def test_fork_adjudication_missing_branch_refused(self):
        args,decision=self.fork_fixture();decision["branches"]=decision["branches"][:1]
        self.sign_fork(args,decision)
        with self.assertRaises(ValueError):q.adjudicate_fork(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_fork_adjudication_nondivergent_refused(self):
        args,_=self.fork_fixture()
        for suffix in ("transport","index_hash","publication_hash","policy_hash"):
            setattr(args,"right_"+suffix,getattr(args,"left_"+suffix))
        with self.assertRaises(ValueError):q.adjudicate_fork(args,PIN)
    def test_fork_adjudication_wrong_ancestor_refused(self):
        args,decision=self.fork_fixture();decision["commonAnchor"]="d"*64;self.sign_fork(args,decision)
        with self.assertRaises(ValueError):q.adjudicate_fork(args,PIN)
    def test_fork_adjudication_branch_signer_overlap_refused(self):
        args,decision=self.fork_fixture()
        args.adjudicator_policy,args.adjudicator_policy_hash=self.make_role("overlap",self.keys[:3])
        decision["adjudicatorPolicyHash"]=args.adjudicator_policy_hash
        self.sign_fork(args,decision,self.keys[:2])
        with self.assertRaises(ValueError):q.adjudicate_fork(args,PIN)
    def test_fork_adjudication_missing_quorum_refused(self):
        args,_=self.fork_fixture();args.adjudicator_signature=args.adjudicator_signature[:1]
        with self.assertRaises(ValueError):q.adjudicate_fork(args,PIN)
    def test_fork_adjudication_existing_dossier_untouched(self):
        args,_=self.fork_fixture();args.destination.mkdir()
        (args.destination/"keep").write_bytes(b"keep")
        with self.assertRaises(OSError):q.adjudicate_fork(args,PIN)
        self.assertEqual((args.destination/"keep").read_bytes(),b"keep")
    def sign_convergence_bytes(self,path,keys,prefix):
        result=[]
        for i,key in enumerate(keys):
            target=self.dir/(prefix+"-%d.sig"%i);target.unlink(missing_ok=True)
            self.gpg(self.homes[key],"--pinentry-mode","loopback","--passphrase","","--local-user",key+"!",
                     "--digest-algo","SHA256","--output",str(target),"--detach-sign",str(path))
            result.append(target)
        return result
    def convergence_fixture(self,complete=False):
        args,decision=self.fork_fixture(complete=complete)
        descriptors=[];grants=[]
        for i,side in enumerate(("left","right"),1):
            grant="%064x"%i;grants.append(grant)
            anchor=getattr(args,side+"_publication_hash");policy=getattr(args,side+"_policy_hash")
            record={"version":"1.0.0","purpose":"oci-release-revocation-checkpoint","checkpoint":PIN,
                     "publicationHash":anchor,"signingPolicyHash":policy,"sequence":1,
                     "previousCheckpointHash":"0"*64,"grants":[grant],"revoked":[grant] if i==1 else []}
            path=self.dir/(side+"-registry.json");path.write_bytes(core.json_bytes(record))
            digest=core.sha(path.read_bytes())
            setattr(args,side+"_revocation_checkpoint",path);setattr(args,side+"_revocation_hash",digest)
            setattr(args,side+"_revocation_signature",self.sign_convergence_bytes(path,self.keys[1:3],side+"-reg"))
            setattr(args,side+"_previous_revocation_checkpoint",None);setattr(args,side+"_previous_revocation_hash",None)
            descriptors.append({"publicationHash":anchor,"revocationCheckpointHash":digest})
        args.new_policy,args.new_policy_hash=self.make_role("new-epoch",self.keys[9:12])
        args.new_public_keys=self.pub;args.convergence=self.dir/"convergence.json"
        selected=core.parse_json((args.left_transport/"0002"/"publication.json").read_bytes())
        event={"version":"1.0.0","purpose":"oci-post-fork-convergence","checkpoint":PIN,
                 "adjudicationHash":args.decision_hash,"selectedPublicationHash":decision["selectedPublicationHash"],
                 "newSigningPolicyHash":args.new_policy_hash,
                 "registryCheckpoints":sorted(descriptors,key=lambda item:item["publicationHash"]),
                 "invalidatedGrantHashes":sorted(grants),"retiredSigningKeys":self.keys[:4],"retiredRecoveryKeys":[],
                 "custodyHead":selected["custodyHead"],"historyHash":selected["historyHash"],
                 "resolutionHash":selected["resolutionHash"],"mandatesDisposition":"invalidate-all-prior",
                 "releaseDisposition":"invalidate-all-prior","conflictResolutionRef":"conflict-register",
                 "obligationsReviewRef":"obligation-register","authorityRef":"new-epoch-minute"}
        if complete:
            event.update(version="2.0.0",keyIdentities=[list(row) for row in q.custody_signatures.public_identities(core,self.public)])
        self.sign_convergence(args,event)
        return args,event
    def sign_convergence(self,args,event,new_keys=None):
        args.convergence.write_bytes(core.json_bytes(event));args.convergence_hash=core.sha(args.convergence.read_bytes())
        args.convergence_adjudicator_signature=self.sign_convergence_bytes(args.convergence,self.keys[6:8],"conv-adj")
        args.new_signature=self.sign_convergence_bytes(args.convergence,new_keys or self.keys[9:11],"conv-new")
    def test_convergence_preserves_signed_new_epoch_candidate(self):
        args,event=self.convergence_fixture();q.adjudicate_fork(args,PIN,converge=True)
        receipt=core.parse_json((args.destination/"receipt.json").read_bytes())
        self.assertEqual(receipt["status"],"post_fork_convergence_candidate")
        self.assertEqual(receipt["convergence"]["priorGrantCount"],2)
        self.assertFalse(receipt["convergence"]["authorityActivated"])
        self.assertFalse(receipt["convergence"]["obligationsResolved"])
        self.assertEqual((args.destination/"convergence.json").read_bytes(),args.convergence.read_bytes())
        for name in ("left.sqlite","right.sqlite","left-registry.json","right-registry.json","new-policy.json"):
            self.assertTrue((args.destination/name).exists())
    def test_convergence_omitted_grant_refused(self):
        args,event=self.convergence_fixture();event["invalidatedGrantHashes"]=event["invalidatedGrantHashes"][:1]
        self.sign_convergence(args,event)
        with self.assertRaises(ValueError):q.adjudicate_fork(args,PIN,converge=True)
        self.assertFalse(args.destination.exists())
    def test_convergence_inherited_mandate_refused(self):
        args,event=self.convergence_fixture();event["mandatesDisposition"]="retain"
        self.sign_convergence(args,event)
        with self.assertRaises(ValueError):q.adjudicate_fork(args,PIN,converge=True)
    def test_convergence_retired_signer_omission_refused(self):
        args,event=self.convergence_fixture();event["retiredSigningKeys"]=event["retiredSigningKeys"][:-1]
        self.sign_convergence(args,event)
        with self.assertRaises(ValueError):q.adjudicate_fork(args,PIN,converge=True)
    def test_convergence_new_policy_reuses_branch_keys_refused(self):
        args,event=self.convergence_fixture()
        args.new_policy,args.new_policy_hash=self.make_role("reused",self.keys[:3])
        event["newSigningPolicyHash"]=args.new_policy_hash;self.sign_convergence(args,event,self.keys[:2])
        with self.assertRaises(ValueError):q.adjudicate_fork(args,PIN,converge=True)
    def test_convergence_missing_registry_quorum_refused(self):
        args,_=self.convergence_fixture();args.right_revocation_signature=args.right_revocation_signature[:1]
        with self.assertRaises(ValueError):q.adjudicate_fork(args,PIN,converge=True)
    def test_convergence_missing_new_quorum_refused(self):
        args,_=self.convergence_fixture();args.new_signature=args.new_signature[:1]
        with self.assertRaises(ValueError):q.adjudicate_fork(args,PIN,converge=True)
    def test_convergence_missing_adjudicator_quorum_refused(self):
        args,_=self.convergence_fixture();args.convergence_adjudicator_signature=args.convergence_adjudicator_signature[:1]
        with self.assertRaises(ValueError):q.adjudicate_fork(args,PIN,converge=True)
    def epoch_fixture(self,complete=False):
        import shutil
        args,event=self.convergence_fixture(complete=complete)
        genesis=self.dir/"epoch-genesis";genesis.mkdir()
        shutil.copytree(args.left_transport/"0002"/"history",genesis/"history")
        current=genesis/"current";current.mkdir()
        shutil.copyfile(args.new_policy,current/"policy.json")
        shutil.copyfile(args.new_public_keys,current/"public.gpg")
        record={"version":"2.0.0","purpose":"oci-custody-publication","checkpoint":PIN,
                "signingPolicyHash":args.new_policy_hash,"custodyHead":event["custodyHead"],
                "historyHash":event["historyHash"],"resolutionHash":event["resolutionHash"],
                "authorityRef":q.custody_publication.EPOCH_MARKER+args.convergence_hash,
                "sequence":1,"previousPublicationHash":"0"*64}
        args.epoch_genesis=genesis
        self.sign_epoch_genesis(args,record)
        return args,record
    def sign_epoch_genesis(self,args,record):
        path=args.epoch_genesis/"publication.json";path.write_bytes(core.json_bytes(record))
        args.epoch_genesis_hash=core.sha(path.read_bytes())
        for i,sig in enumerate(self.sign_convergence_bytes(path,self.keys[9:11],"epoch"),1):
            (args.epoch_genesis/"current"/("signature-%d.sig"%i)).write_bytes(sig.read_bytes())
    def test_epoch_candidate_creates_separate_guarded_journal(self):
        args,_=self.epoch_fixture();q.adjudicate_fork(args,PIN,converge=True,activate=True)
        receipt=core.parse_json((args.destination/"receipt.json").read_bytes())
        store=args.destination/"epoch.sqlite"
        state=q.custody_publication.inspect(core,store,args.epoch_genesis_hash,PIN,args.new_policy_hash,q.history_commitment)
        self.assertEqual(state["epoch"],args.convergence_hash)
        self.assertIsNone(state["standing"])
        self.assertFalse(receipt["epoch"]["priorGrantsImported"])
        self.assertFalse(receipt["authorityActivated"])
        self.assertTrue((args.destination/"left.sqlite").exists())
        self.assertTrue((args.destination/"right.sqlite").exists())
    def test_epoch_wrong_charter_binding_refused(self):
        args,record=self.epoch_fixture();record["authorityRef"]="oci-epoch:"+"e"*64
        self.sign_epoch_genesis(args,record)
        with self.assertRaises(ValueError):q.adjudicate_fork(args,PIN,converge=True,activate=True)
        self.assertFalse(args.destination.exists())
    def test_epoch_missing_genesis_quorum_refused(self):
        args,_=self.epoch_fixture();(args.epoch_genesis/"current"/"signature-2.sig").unlink()
        with self.assertRaises(ValueError):q.adjudicate_fork(args,PIN,converge=True,activate=True)
        self.assertFalse(args.destination.exists())
    def test_epoch_genesis_plain_journal_refused(self):
        args,_=self.epoch_fixture();store=self.dir/"plain.sqlite";q.custody_publication.initialize(core,store)
        with self.assertRaises(ValueError):q.transport_event(args.epoch_genesis,args.epoch_genesis_hash,PIN,store,"0"*64)
    def test_epoch_boundary_deletion_detected(self):
        import sqlite3
        args,_=self.epoch_fixture();q.adjudicate_fork(args,PIN,converge=True,activate=True)
        store=args.destination/"epoch.sqlite"
        with sqlite3.connect(store) as conn:conn.execute("DROP TABLE authority_epoch")
        with self.assertRaises(ValueError):
            q.custody_publication.inspect(core,store,args.epoch_genesis_hash,PIN,args.new_policy_hash,q.history_commitment)
    def test_epoch_legacy_export_refused(self):
        args,_=self.epoch_fixture();q.adjudicate_fork(args,PIN,converge=True,activate=True)
        export=SimpleNamespace(publication_store=args.destination/"epoch.sqlite",final_publication_hash=args.epoch_genesis_hash,
                               final_policy_hash=args.new_policy_hash,destination=self.dir/"exported")
        with self.assertRaises(ValueError):q.export_publications(export,PIN)
        self.assertFalse(export.destination.exists())
    def test_epoch_retired_signer_rotation_refused(self):
        import shutil
        args,record=self.epoch_fixture();q.adjudicate_fork(args,PIN,converge=True,activate=True)
        second=self.dir/"epoch-second";second.mkdir()
        shutil.copytree(args.epoch_genesis/"history",second/"history")
        old_policy,old_hash=self.make_role("reused-epoch-policy",self.keys[:3])
        record.update(version="3.0.0",sequence=2,previousPublicationHash=args.epoch_genesis_hash,
                      previousSigningPolicyHash=args.new_policy_hash,signingPolicyHash=old_hash,authorityRef="rotation-minute")
        path=second/"publication.json";path.write_bytes(core.json_bytes(record))
        for role,policy,keys in (("current",old_policy,self.keys[:2]),("previous",args.new_policy,self.keys[9:11])):
            folder=second/role;folder.mkdir()
            shutil.copyfile(policy,folder/"policy.json");shutil.copyfile(self.pub,folder/"public.gpg")
            for i,sig in enumerate(self.sign_convergence_bytes(path,keys,"epoch-"+role),1):
                shutil.copyfile(sig,folder/("signature-%d.sig"%i))
        store=args.destination/"epoch.sqlite"
        with self.assertRaises(ValueError):q.transport_event(second,core.sha(path.read_bytes()),PIN,store,args.epoch_genesis_hash)
        state=q.custody_publication.inspect(core,store,args.epoch_genesis_hash,PIN,args.new_policy_hash,q.history_commitment)
        self.assertEqual(state["sequence"],1)
    def test_epoch_new_custody_record_with_retired_signer_refused(self):
        import shutil
        args,record=self.epoch_fixture();q.adjudicate_fork(args,PIN,converge=True,activate=True)
        second=self.dir/"epoch-recovery";shutil.copytree(args.epoch_genesis,second)
        prior=record["custodyHead"]
        custody={"version":"1.0.0","checkpoint":PIN,"generation":2,"previousRecordHash":prior,
                 "catalogHash":"b"*64,"keys":sorted([*RECOVERY[1:],self.keys[0]]),
                 "retiredKeys":[RECOVERY[0]],"change":"planned_replacement","authorityRef":"rotation"}
        raw=core.json_bytes(custody);head=core.sha(raw);(second/"history"/(head+".json")).write_bytes(raw)
        record.update(sequence=2,previousPublicationHash=args.epoch_genesis_hash,custodyHead=head,
                      historyHash=q.history_commitment([prior,head]),authorityRef="rotation")
        path=second/"publication.json";path.write_bytes(core.json_bytes(record))
        for i,sig in enumerate(self.sign_convergence_bytes(path,self.keys[9:11],"epoch-recovery"),1):
            (second/"current"/("signature-%d.sig"%i)).write_bytes(sig.read_bytes())
        store=args.destination/"epoch.sqlite"
        with self.assertRaises(ValueError):q.transport_event(second,core.sha(path.read_bytes()),PIN,store,args.epoch_genesis_hash)
        self.assertEqual(q.custody_publication.inspect(core,store,args.epoch_genesis_hash,PIN,args.new_policy_hash,q.history_commitment)["sequence"],1)
    def portable_epoch_fixture(self,advance=False,complete=False):
        import shutil
        args,record=self.epoch_fixture(complete=complete);q.adjudicate_fork(args,PIN,converge=True,activate=True)
        store=args.destination/"epoch.sqlite"
        final=args.epoch_genesis_hash
        if advance:
            second=self.dir/"epoch-next";shutil.copytree(args.epoch_genesis,second)
            prior=record["custodyHead"]
            custody={"version":"1.0.0","checkpoint":PIN,"generation":2,"previousRecordHash":prior,
                     "catalogHash":"b"*64,"keys":sorted([*RECOVERY[1:],"F"*40]),
                     "retiredKeys":[RECOVERY[0]],"change":"planned_replacement","authorityRef":"rotation"}
            raw=core.json_bytes(custody);head=core.sha(raw);(second/"history"/(head+".json")).write_bytes(raw)
            record.update(sequence=2,previousPublicationHash=args.epoch_genesis_hash,custodyHead=head,
                          historyHash=q.history_commitment([prior,head]),authorityRef="rotation")
            path=second/"publication.json";path.write_bytes(core.json_bytes(record))
            for i,sig in enumerate(self.sign_convergence_bytes(path,self.keys[9:11],"epoch-next"),1):
                (second/"current"/("signature-%d.sig"%i)).write_bytes(sig.read_bytes())
            final=core.sha(path.read_bytes())
            q.transport_event(second,final,PIN,store,args.epoch_genesis_hash)
        export=SimpleNamespace(publication_store=store,convergence_hash=args.convergence_hash,
                  epoch_genesis_hash=args.epoch_genesis_hash,epoch_final_publication_hash=final,
                  epoch_final_policy_hash=args.new_policy_hash,destination=self.dir/"epoch-transport")
        pin=q.export_epoch(export,PIN)
        args.epoch_transport=export.destination;args.epoch_index_hash=pin
        args.epoch_final_publication_hash=final;args.epoch_final_policy_hash=args.new_policy_hash
        args.epoch_local_store=args.epoch_local_publication_hash=args.epoch_local_policy_hash=None
        args.destination=self.dir/"restored-dossier"
        return args,export
    def test_portable_epoch_reconstruction_after_sender_journal_loss(self):
        args,export=self.portable_epoch_fixture(advance=True)
        export.publication_store.unlink()
        q.adjudicate_fork(args,PIN,converge=True,activate=True,replay_epoch=True)
        state=q.custody_publication.inspect(core,args.destination/"epoch.sqlite",args.epoch_final_publication_hash,
                      PIN,args.epoch_final_policy_hash,q.history_commitment)
        self.assertEqual(state["epoch"],args.convergence_hash);self.assertEqual(state["sequence"],2)
        receipt=core.parse_json((args.destination/"receipt.json").read_bytes())
        self.assertTrue(receipt["epoch"]["portableEpochReplayVerified"])
        self.assertFalse(receipt["authorityActivated"])
    def test_portable_epoch_wrong_index_pin_refused(self):
        args,_=self.portable_epoch_fixture();args.epoch_index_hash="d"*64
        with self.assertRaises(ValueError):q.adjudicate_fork(args,PIN,converge=True,activate=True,replay_epoch=True)
        self.assertFalse(args.destination.exists())
    def test_portable_epoch_wrong_terminal_pin_refused(self):
        args,_=self.portable_epoch_fixture();args.epoch_final_publication_hash="d"*64
        with self.assertRaises(ValueError):q.adjudicate_fork(args,PIN,converge=True,activate=True,replay_epoch=True)
    def test_portable_epoch_tampered_signature_refused(self):
        args,_=self.portable_epoch_fixture(advance=True)
        (args.epoch_transport/"0002"/"current"/"signature-1.sig").write_bytes(b"bad")
        with self.assertRaises(ValueError):q.adjudicate_fork(args,PIN,converge=True,activate=True,replay_epoch=True)
        self.assertFalse(args.destination.exists())
    def test_portable_epoch_wrong_boundary_export_refused(self):
        args,export=self.portable_epoch_fixture();export.convergence_hash="d"*64;export.destination=self.dir/"bad"
        with self.assertRaises(ValueError):q.export_epoch(export,PIN)
        self.assertFalse(export.destination.exists())
    def test_portable_epoch_existing_prefix_retained(self):
        args,export=self.portable_epoch_fixture()
        before=export.publication_store.read_bytes()
        args.epoch_local_store=export.publication_store
        args.epoch_local_publication_hash=args.epoch_final_publication_hash
        args.epoch_local_policy_hash=args.epoch_final_policy_hash
        q.adjudicate_fork(args,PIN,converge=True,activate=True,replay_epoch=True)
        self.assertEqual(export.publication_store.read_bytes(),before)
    def test_portable_epoch_legacy_index_refused(self):
        args,_=self.portable_epoch_fixture()
        index=core.parse_json((args.epoch_transport/"index.json").read_bytes())
        raw=core.json_bytes({"version":"1.0.0","purpose":"oci-publication-transport","checkpoint":PIN,
                             "publications":index["publications"]})
        (args.epoch_transport/"index.json").write_bytes(raw)
        legacy=SimpleNamespace(transport=args.epoch_transport,transport_hash=core.sha(raw),
                 genesis_policy_hash=args.new_policy_hash,final_policy_hash=args.epoch_final_policy_hash,
                 final_publication_hash=args.epoch_final_publication_hash,destination=self.dir/"legacy.sqlite",
                 local_store=None,local_publication_hash=None,local_policy_hash=None)
        with self.assertRaises(ValueError):q.replay_publications(legacy,PIN)
        self.assertFalse(legacy.destination.exists())
    def test_portable_epoch_missing_convergence_proof_refused(self):
        args,_=self.portable_epoch_fixture();args.convergence_adjudicator_signature=args.convergence_adjudicator_signature[:1]
        with self.assertRaises(ValueError):q.adjudicate_fork(args,PIN,converge=True,activate=True,replay_epoch=True)
    def epoch_signed_event(self,args,record,label,roles,history=None):
        import shutil
        folder=self.dir/label;folder.mkdir()
        shutil.copytree(history or args.epoch_genesis/"history",folder/"history")
        path=folder/"publication.json";path.write_bytes(core.json_bytes(record))
        for role,policy,keys in roles:
            directory=folder/role;directory.mkdir()
            shutil.copyfile(policy,directory/"policy.json");shutil.copyfile(self.pub,directory/"public.gpg")
            for i,sig in enumerate(self.sign_convergence_bytes(path,keys,label+"-"+role),1):
                shutil.copyfile(sig,directory/("signature-%d.sig"%i))
        return folder,core.sha(path.read_bytes())
    def epoch_rotation_fixture(self):
        args,record=self.epoch_fixture();q.adjudicate_fork(args,PIN,converge=True,activate=True)
        store=args.destination/"epoch.sqlite"
        policy,pin=self.make_role("epoch-next-policy",self.keys[12:15])
        record.update(version="3.0.0",sequence=2,previousPublicationHash=args.epoch_genesis_hash,
                      previousSigningPolicyHash=args.new_policy_hash,signingPolicyHash=pin,authorityRef="rotation")
        folder,digest=self.epoch_signed_event(args,record,"epoch-rotation",
                  [("current",policy,self.keys[12:14]),("previous",args.new_policy,self.keys[9:11])])
        q.transport_event(folder,digest,PIN,store,args.epoch_genesis_hash)
        return args,record,store,policy,pin,digest
    def test_continuous_retirement_accumulates_removed_signers(self):
        args,_,store,_,pin,digest=self.epoch_rotation_fixture()
        state=q.custody_publication.inspect(core,store,digest,PIN,pin,q.history_commitment)
        self.assertTrue(set(self.keys[9:12]).issubset(state["epochKeys"]["retired"]))
        self.assertEqual(state["epochKeys"]["active"],set(self.keys[12:15]))
    def test_continuous_retirement_reissued_policy_refused(self):
        args,record,store,policy,pin,digest=self.epoch_rotation_fixture()
        # A distinct policy hash containing even one retired key is refused.
        reused,rpin=self.make_role("epoch-reissue",sorted([self.keys[9],*self.keys[15:17]]))
        record.update(sequence=3,previousPublicationHash=digest,previousSigningPolicyHash=pin,
                      signingPolicyHash=rpin,authorityRef="reissue")
        folder,attempt=self.epoch_signed_event(args,record,"reissue",
                 [("current",reused,[self.keys[9],self.keys[15]]),("previous",policy,self.keys[12:14])])
        with self.assertRaises(ValueError):q.transport_event(folder,attempt,PIN,store,digest)
        self.assertEqual(q.custody_publication.inspect(core,store,digest,PIN,pin,q.history_commitment)["sequence"],2)
    def test_continuous_retirement_removed_signer_as_recovery_refused(self):
        args,record,store,policy,pin,digest=self.epoch_rotation_fixture()
        import shutil
        history=self.dir/"new-history";shutil.copytree(args.epoch_genesis/"history",history)
        prior=record["custodyHead"]
        custody={"version":"1.0.0","checkpoint":PIN,"generation":2,"previousRecordHash":prior,
                 "catalogHash":"b"*64,"keys":sorted([*RECOVERY[1:],self.keys[9]]),
                 "retiredKeys":[RECOVERY[0]],"change":"planned_replacement","authorityRef":"rotation"}
        raw=core.json_bytes(custody);head=core.sha(raw);(history/(head+".json")).write_bytes(raw)
        record.pop("previousSigningPolicyHash")
        record.update(version="2.0.0",sequence=3,previousPublicationHash=digest,custodyHead=head,
                      historyHash=q.history_commitment([prior,head]),authorityRef="recovery")
        folder,attempt=self.epoch_signed_event(args,record,"retired-recovery",[("current",policy,self.keys[12:14])],history)
        with self.assertRaises(ValueError):q.transport_event(folder,attempt,PIN,store,digest)
    def epoch_mandate_fixture(self):
        args,record=self.epoch_fixture();q.adjudicate_fork(args,PIN,converge=True,activate=True)
        store=args.destination/"epoch.sqlite"
        emergency,epin=self.make_role("epoch-emergency",self.keys[12:15])
        successor,spin=self.make_role("epoch-successor",self.keys[15:18])
        record.update(version="6.0.0",sequence=2,previousPublicationHash=args.epoch_genesis_hash,
                      authorityRef="mandate-minute",emergencySigningPolicyHash=epin,successorSigningPolicyHash=spin,
                      mandateRef="mandate",trigger="permanent_quorum_loss",previousStandingMandateHash=None,expiresAtSequence=5)
        folder,digest=self.epoch_signed_event(args,record,"epoch-mandate",
                 [("current",args.new_policy,self.keys[9:11]),("emergency",emergency,self.keys[12:14]),
                  ("successor",successor,self.keys[15:17])])
        q.transport_event(folder,digest,PIN,store,args.epoch_genesis_hash)
        return args,record,store,emergency,epin,successor,spin,digest
    def test_continuous_retirement_emergency_activation_consumes_reservation(self):
        args,record,store,emergency,epin,successor,spin,digest=self.epoch_mandate_fixture()
        for name in ("successorSigningPolicyHash","mandateRef","previousStandingMandateHash","expiresAtSequence"):
            record.pop(name)
        record.update(version="8.0.0",sequence=3,previousPublicationHash=digest,
                      authorityRef="activation",previousSigningPolicyHash=args.new_policy_hash,
                      signingPolicyHash=spin,mandatePublicationHash=digest,triggerEvidenceRef="loss")
        folder,anchor=self.epoch_signed_event(args,record,"epoch-activation",
                  [("current",successor,self.keys[15:17]),("emergency",emergency,self.keys[12:14])])
        q.transport_event(folder,anchor,PIN,store,digest)
        state=q.custody_publication.inspect(core,store,anchor,PIN,spin,q.history_commitment)
        self.assertTrue(set(self.keys[9:15]).issubset(state["epochKeys"]["retired"]))
        self.assertEqual(state["epochKeys"]["active"],set(self.keys[15:18]))
        self.assertFalse(state["epochKeys"]["reserved"])
    def test_continuous_retirement_revoked_mandate_keys_cannot_return(self):
        args,record,store,emergency,epin,successor,spin,digest=self.epoch_mandate_fixture()
        control={k:v for k,v in record.items() if k not in ("emergencySigningPolicyHash","successorSigningPolicyHash",
                    "mandateRef","trigger","previousStandingMandateHash","expiresAtSequence")}
        control.update(version="7.0.0",sequence=3,previousPublicationHash=digest,authorityRef="revocation",
                       standingMandateHash=digest,mandateAction="revoke",actionEvidenceRef="review")
        folder,anchor=self.epoch_signed_event(args,control,"epoch-revoke",[("current",args.new_policy,self.keys[9:11])])
        q.transport_event(folder,anchor,PIN,store,digest)
        state=q.custody_publication.inspect(core,store,anchor,PIN,args.new_policy_hash,q.history_commitment)
        self.assertTrue(set(self.keys[12:18]).issubset(state["epochKeys"]["retired"]))
        record.update(sequence=4,previousPublicationHash=anchor,previousStandingMandateHash=digest,expiresAtSequence=7)
        folder,attempt=self.epoch_signed_event(args,record,"epoch-reregister",
                  [("current",args.new_policy,self.keys[9:11]),("emergency",emergency,self.keys[12:14]),
                   ("successor",successor,self.keys[15:17])])
        with self.assertRaises(ValueError):q.transport_event(folder,attempt,PIN,store,anchor)
    def test_continuous_retirement_suspended_mandate_reservation_preserved(self):
        args,record,store,_,_,_,_,digest=self.epoch_mandate_fixture()
        control={k:v for k,v in record.items() if k not in ("emergencySigningPolicyHash","successorSigningPolicyHash",
                    "mandateRef","trigger","previousStandingMandateHash","expiresAtSequence")}
        control.update(version="7.0.0",sequence=3,previousPublicationHash=digest,authorityRef="suspension",
                       standingMandateHash=digest,mandateAction="suspend",actionEvidenceRef="review")
        folder,anchor=self.epoch_signed_event(args,control,"epoch-suspend",[("current",args.new_policy,self.keys[9:11])])
        q.transport_event(folder,anchor,PIN,store,digest)
        state=q.custody_publication.inspect(core,store,anchor,PIN,args.new_policy_hash,q.history_commitment)
        self.assertEqual(state["epochKeys"]["reserved"]["emergency"],set(self.keys[12:15]))
        self.assertFalse(set(self.keys[12:18]).intersection(state["epochKeys"]["retired"]))
    def test_identity_inventory_real_public_keys(self):
        entries=q.custody_signatures.public_identities(core,self.public)
        self.assertEqual({finger for owner,finger,grip in entries},set(self.keys))
        self.assertEqual(len({grip for owner,finger,grip in entries}),len(self.keys))
    def test_identity_missing_declared_third_key_refused(self):
        public=b"".join(self.gpg(self.homes[k],"--export",k) for k in self.keys[:2])
        self.pub.write_bytes(public);self.p["publicKeysHash"]=core.sha(public)
        self.save();self.sign(self.keys[:2])
        with self.assertRaises(ValueError):self.verify()
    def test_identity_alias_same_keygrip_distinct_fingerprints_refused(self):
        first=("A"*40,"A"*40,"B"*40);second=("C"*40,"C"*40,"B"*40)
        with self.assertRaises(ValueError):q.custody_signatures.merge_identities(core,[first],[second])
    def test_identity_subkey_reparenting_refused(self):
        a=("A"*40,"A"*40,"B"*40);b=("C"*40,"C"*40,"D"*40)
        with self.assertRaises(ValueError):
            q.custody_signatures.merge_identities(core,[a,("A"*40,"E"*40,"F"*40)],
                                                  [b,("C"*40,"E"*40,"F"*40)])
    def test_identity_real_recovery_subkey_of_signer_refused(self):
        key=self.keys[0];home=self.homes[key]
        self.gpg(home,"--pinentry-mode","loopback","--passphrase","","--quick-add-key",key,"rsa2048","encr","1d")
        lines=self.gpg(home,"--with-colons","--fingerprint","--fingerprint","--list-keys").decode().splitlines()
        fingerprints=[line.split(":")[9] for line in lines if line.startswith("fpr:")]
        subkey=fingerprints[-1];self.assertNotEqual(subkey,key)
        public=self.public+self.gpg(home,"--export",key)
        self.pub.write_bytes(public);self.p["publicKeysHash"]=core.sha(public)
        self.save();self.sign(self.keys[:2])
        with self.assertRaises(ValueError):self.verify([subkey,*RECOVERY[:2]])
    def test_identity_unknown_fingerprint_not_claimed_equivalent(self):
        inventory=q.custody_signatures.public_identities(core,self.public)
        self.assertEqual(q.custody_signatures.identity_owners(core,inventory,RECOVERY),set(RECOVERY))
    def test_recovery_identity_evidence_complete_real_public_material(self):
        args=self.replay_fixture(complete=True)
        q.replay_publications(args,PIN)
        raw=core.parse_json((args.transport/"0002"/"publication.json").read_bytes())
        lineage=q.inspect_lineage(args.transport/"0002"/"history",raw["historyHash"],raw["custodyHead"],PIN)
        self.assertTrue(lineage["recoveryIdentityComplete"])
        self.assertEqual(set(lineage["recoveryKeys"]),set(self.keys[12:15]))
    def test_recovery_identity_evidence_missing_public_key_refused(self):
        import base64
        args=self.replay_fixture(complete=True)
        record=core.parse_json(next((args.transport/"0001"/"history").iterdir()).read_bytes())
        record["recoveryPublicKeys"]=base64.b64encode(self.gpg(self.homes[self.keys[12]],"--export",self.keys[12])).decode("ascii")
        with self.assertRaises(ValueError):q.inspect_record(record,PIN)
    def test_recovery_identity_evidence_downgrade_refused(self):
        args=self.replay_fixture(complete=True)
        record=core.parse_json(next((args.transport/"0001"/"history").iterdir()).read_bytes())
        raw=core.json_bytes(record);child={**record,"version":"1.0.0","generation":2,
                      "previousRecordHash":core.sha(raw),"catalogHash":"b"*64,"keys":sorted([*record["keys"][1:],self.keys[16]]),
                      "retiredKeys":[record["keys"][0]],"change":"planned_replacement"}
        child.pop("recoveryPublicKeys")
        with self.assertRaises(ValueError):q.validate_transition(record,child,core.sha(raw))
    def test_recovery_identity_strict_convergence_refuses_missing_history(self):
        args,event=self.convergence_fixture()
        event.update(version="2.0.0",keyIdentities=[list(row) for row in q.custody_signatures.public_identities(core,self.public)])
        self.sign_convergence(args,event)
        with self.assertRaises(ValueError):q.adjudicate_fork(args,PIN,converge=True)
    def test_recovery_identity_strict_epoch_bound_inventory(self):
        args,_=self.epoch_fixture(complete=True)
        q.adjudicate_fork(args,PIN,converge=True,activate=True)
        state=q.custody_publication.inspect(core,args.destination/"epoch.sqlite",args.epoch_genesis_hash,
                     PIN,args.new_policy_hash,q.history_commitment)
        self.assertEqual(state["epochKeys"]["identities"],q.custody_signatures.public_identities(core,self.public))
        receipt=core.parse_json((args.destination/"receipt.json").read_bytes())
        self.assertTrue(receipt["convergence"]["completeRecoveryIdentityEvidence"])
    def test_recovery_identity_strict_charter_omission_refused(self):
        args,event=self.convergence_fixture(complete=True)
        event["keyIdentities"]=event["keyIdentities"][:-1];self.sign_convergence(args,event)
        with self.assertRaises(ValueError):q.adjudicate_fork(args,PIN,converge=True)
    def challenge_fixture(self,sign_only=False):
        homes={}
        if sign_only:
            keys=self.keys[12:15];homes={k:self.homes[k] for k in keys}
        else:
            for i in range(3):
                home=self.dir/("challenge-home-%d"%i);home.mkdir(mode=0o700)
                self.addCleanup(lambda h=home:subprocess.run(["gpgconf","--homedir",str(h),"--kill","all"],capture_output=True))
                self.gpg(home,"--pinentry-mode","loopback","--passphrase","","--quick-generate-key",
                         "recovery%d@example.invalid"%i,"rsa2048","encr","1d")
                listing=self.gpg(home,"--with-colons","--list-keys").decode().splitlines()
                key=next(row.split(":")[9] for row in listing if row.startswith("fpr:"))
                homes[key]=home
            keys=sorted(homes)
        public=b"".join(self.gpg(homes[key],"--export",key) for key in keys)
        replay=self.replay_fixture(recovery_material=(keys,public));q.replay_publications(replay,PIN)
        record=next((replay.transport/"0002"/"history").iterdir())
        args=SimpleNamespace(custody_record=record,custody_hash=core.sha(record.read_bytes()),
                    publication_store=replay.destination,publication_hash=replay.final_publication_hash,
                    signing_policy_hash=replay.final_policy_hash,exercise_ref="exercise-1",destination=self.dir/"challenge")
        return args,homes
    def challenge_roundtrip(self):
        args,homes=self.challenge_fixture()
        args.challenge_hash=q.prepare_recovery_challenge(args,PIN);args.challenge=args.destination
        manifest=q.read_challenge(args,PIN)
        args.responses=self.dir/"responses";args.responses.mkdir()
        for pair in manifest["pairs"]:
            inner=self.dir/("inner-%d.gpg"%pair["index"])
            unwrap=SimpleNamespace(challenge=args.challenge,challenge_hash=args.challenge_hash,pair=pair["index"],
                           gpg_home=homes[pair["outer"]],destination=inner)
            q.answer_recovery_challenge(unwrap,PIN,outer=True)
            answer=SimpleNamespace(**{**vars(unwrap),"gpg_home":homes[pair["inner"]],"input":inner,
                        "destination":args.responses/("response-%d.json"%pair["index"])})
            q.answer_recovery_challenge(answer,PIN,outer=False)
        args.destination=self.dir/"challenge-receipt.json"
        return args,homes
    def test_recovery_challenge_real_all_three_pairs(self):
        args,_=self.challenge_roundtrip()
        pin=q.verify_recovery_challenge(args,PIN)
        self.assertEqual(pin,core.sha(args.destination.read_bytes()))
        receipt=core.parse_json(args.destination.read_bytes())
        self.assertEqual(receipt["verifiedPairCount"],3)
        self.assertFalse(receipt["actualArchiveRecovered"])
        self.assertFalse(receipt["independentHumanCustodyVerified"])
    def test_recovery_challenge_sign_only_key_refused(self):
        args,_=self.challenge_fixture(sign_only=True)
        with self.assertRaises(ValueError):q.prepare_recovery_challenge(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_recovery_challenge_wrong_outer_key_refused(self):
        args,homes=self.challenge_fixture()
        args.challenge_hash=q.prepare_recovery_challenge(args,PIN);args.challenge=args.destination
        pair=q.read_challenge(args,PIN)["pairs"][0]
        attempt=SimpleNamespace(challenge=args.challenge,challenge_hash=args.challenge_hash,pair=0,
                     gpg_home=homes[pair["inner"]],destination=self.dir/"wrong.gpg")
        with self.assertRaises(ValueError):q.answer_recovery_challenge(attempt,PIN,outer=True)
        self.assertFalse(attempt.destination.exists())
    def test_recovery_challenge_missing_pair_refused(self):
        args,_=self.challenge_roundtrip();(args.responses/"response-2.json").unlink()
        with self.assertRaises(ValueError):q.verify_recovery_challenge(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_recovery_challenge_replayed_response_wrong_pair_refused(self):
        args,_=self.challenge_roundtrip()
        (args.responses/"response-1.json").write_bytes((args.responses/"response-0.json").read_bytes())
        with self.assertRaises(ValueError):q.verify_recovery_challenge(args,PIN)
    def test_recovery_challenge_wrong_publication_pin_refused(self):
        args,_=self.challenge_roundtrip();args.publication_hash="d"*64
        with self.assertRaises(ValueError):q.verify_recovery_challenge(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_recovery_challenge_wrong_session_pin_refused(self):
        args,_=self.challenge_roundtrip();args.challenge_hash="d"*64
        with self.assertRaises(ValueError):q.verify_recovery_challenge(args,PIN)
    def test_recovery_challenge_destination_exclusive(self):
        args,_=self.challenge_roundtrip();args.destination.write_bytes(b"keep")
        with self.assertRaises(OSError):q.verify_recovery_challenge(args,PIN)
        self.assertEqual(args.destination.read_bytes(),b"keep")
    def exercise_acceptance_fixture(self):
        args,_=self.challenge_roundtrip()
        receipt,manifest,_=q.recovery_challenge_evidence(args,PIN)
        args.expected_previous_decision="0"*64
        args.decision=self.dir/"exercise-acceptance.json"
        decision={"version":"1.0.0","purpose":"oci-recovery-exercise-acceptance","checkpoint":PIN,
                  "sequence":1,"previousDecisionHash":"0"*64,"publicationHash":args.publication_hash,
                  "signingPolicyHash":args.signing_policy_hash,"custodyHash":args.custody_hash,
                  "challengeHash":args.challenge_hash,"challengeId":manifest["challengeId"],"exerciseRef":args.exercise_ref,
                  "receiptHash":core.sha(receipt),"authorityRef":"exercise-minute","reviewEvidenceRef":"review-1",
                  "scope":"synthetic-three-pair-capability-only"}
        self.sign_exercise(args,decision)
        return args,decision
    def sign_exercise(self,args,decision):
        args.decision.write_bytes(core.json_bytes(decision));args.decision_hash=core.sha(args.decision.read_bytes())
        args.acceptance_signature=self.sign_convergence_bytes(args.decision,self.keys[1:3],"exercise-accept")
    def test_exercise_acceptance_register_and_current_inspection(self):
        args,_=self.exercise_acceptance_fixture();q.exercise_acceptance(args,PIN)
        args.expected_previous_decision=args.decision_hash
        q.exercise_acceptance(args,PIN,inspect_only=True)
        import sqlite3
        with sqlite3.connect(args.publication_store) as conn:
            self.assertEqual(conn.execute("SELECT count(*) FROM recovery_exercises").fetchone()[0],1)
            with self.assertRaises(sqlite3.Error):conn.execute("DELETE FROM recovery_exercises")
    def test_exercise_acceptance_missing_quorum_refused(self):
        args,_=self.exercise_acceptance_fixture();args.acceptance_signature=args.acceptance_signature[:1]
        with self.assertRaises(ValueError):q.exercise_acceptance(args,PIN)
    def test_exercise_acceptance_forged_receipt_pin_refused(self):
        args,decision=self.exercise_acceptance_fixture();decision["receiptHash"]="d"*64
        self.sign_exercise(args,decision)
        with self.assertRaises(ValueError):q.exercise_acceptance(args,PIN)
    def test_exercise_acceptance_reuse_refused_under_new_decision(self):
        args,decision=self.exercise_acceptance_fixture();q.exercise_acceptance(args,PIN)
        args.expected_previous_decision=args.decision_hash
        decision.update(sequence=2,previousDecisionHash=args.decision_hash,authorityRef="different-minute")
        self.sign_exercise(args,decision)
        with self.assertRaises(ValueError):q.exercise_acceptance(args,PIN)
    def test_exercise_acceptance_wrong_register_anchor_refused(self):
        args,_=self.exercise_acceptance_fixture();args.expected_previous_decision="d"*64
        with self.assertRaises(ValueError):q.exercise_acceptance(args,PIN)
    def test_exercise_acceptance_scope_inflation_refused(self):
        args,decision=self.exercise_acceptance_fixture();decision["scope"]="actual-archive-recovered"
        self.sign_exercise(args,decision)
        with self.assertRaises(ValueError):q.exercise_acceptance(args,PIN)
    def test_exercise_acceptance_changed_response_refused(self):
        args,_=self.exercise_acceptance_fixture();(args.responses/"response-0.json").write_bytes(b"tampered")
        with self.assertRaises(ValueError):q.exercise_acceptance(args,PIN)
    def test_exercise_acceptance_stale_publication_refused(self):
        args,_=self.exercise_acceptance_fixture();q.exercise_acceptance(args,PIN)
        args.expected_previous_decision=args.decision_hash
        args.publication_hash="d"*64
        with self.assertRaises(ValueError):q.exercise_acceptance(args,PIN,inspect_only=True)
    def closeout_module(self):
        spec=importlib.util.spec_from_file_location("oci_closeout_test",script.with_name("continuity-closeout.py"))
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        return module
    def test_closeout_exercise_register_portable_replay(self):
        args,_=self.exercise_acceptance_fixture();q.exercise_acceptance(args,PIN)
        close=self.closeout_module()
        args.exercise_hash=args.decision_hash;args.epoch_hash=args.epoch_genesis_hash=None
        args.destination=self.dir/"exercise-transport"
        args.transport_hash=close.export_exercises(args,PIN);args.transport=args.destination
        args.destination=self.dir/"exercise-register.sqlite"
        result=close.replay_exercises(args,PIN)
        self.assertEqual(result["count"],1)
        self.assertTrue(result["currentPublicationMatch"])
        self.assertTrue(result["sidecarOnly"])
    def test_closeout_exercise_evidence_tamper_refused(self):
        args,_=self.exercise_acceptance_fixture();q.exercise_acceptance(args,PIN)
        close=self.closeout_module();args.exercise_hash=args.decision_hash
        args.epoch_hash=args.epoch_genesis_hash=None;args.destination=self.dir/"exercise-transport"
        args.transport_hash=close.export_exercises(args,PIN);args.transport=args.destination
        (args.transport/"0001"/"evidence.json").write_bytes(b"tampered")
        args.destination=self.dir/"register.sqlite"
        with self.assertRaises(ValueError):close.replay_exercises(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_closeout_segments_roundtrip(self):
        close=self.closeout_module();source=self.dir/"source";source.mkdir()
        (source/"nested").mkdir();(source/"nested"/"evidence.bin").write_bytes(b"A"*(close.CHUNK+1))
        (source/"empty").write_bytes(b"")
        args=SimpleNamespace(source=source,destination=self.dir/"segments")
        args.transport_hash=close.pack_segments(args,PIN);args.transport=args.destination
        args.destination=self.dir/"restored"
        result=close.unpack_segments(args,PIN)
        self.assertEqual(result["fileCount"],2)
        self.assertEqual((args.destination/"nested"/"evidence.bin").read_bytes(),(source/"nested"/"evidence.bin").read_bytes())
        self.assertEqual((args.destination/"empty").read_bytes(),b"")
    def test_closeout_segments_tamper_refused(self):
        close=self.closeout_module();source=self.dir/"source";source.mkdir();(source/"file").write_bytes(b"original")
        args=SimpleNamespace(source=source,destination=self.dir/"segments")
        args.transport_hash=close.pack_segments(args,PIN);args.transport=args.destination
        (args.transport/"segment-000000.bin").write_bytes(b"modified")
        args.destination=self.dir/"restored"
        with self.assertRaises(ValueError):close.unpack_segments(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_closeout_segments_symlink_refused(self):
        close=self.closeout_module();source=self.dir/"source";source.mkdir()
        (source/"link").symlink_to(self.pub)
        with self.assertRaises(ValueError):close.pack_segments(SimpleNamespace(source=source,destination=self.dir/"segments"),PIN)
    def test_closeout_timestamp_wrong_independent_pin_refused(self):
        close=self.closeout_module()
        args=SimpleNamespace(evidence=self.pub,evidence_hash="d"*64)
        with self.assertRaises(ValueError):close.timestamp_verify(args)
    def closeout_epoch_disclosure_fixture(self,complete=False):
        import shutil
        close=self.closeout_module()
        args,export=self.portable_epoch_fixture(complete=complete)
        original=export.publication_store.parent
        package=self.dir/"package";package.mkdir()
        for name,src in (("left",args.left_transport),("right",args.right_transport),("epoch",args.epoch_transport)):
            shutil.copytree(src,package/name)
        proof=package/"proofs";proof.mkdir()
        for path in original.iterdir():
            if path.suffix!=".sqlite" and path.name!="receipt.json":shutil.copyfile(path,proof/path.name)
        raw=core.json_bytes({"version":"1.0.0","purpose":"oci-complete-epoch-evidence","checkpoint":PIN,
                "pins":{name:getattr(args,name) for name in close.EPOCH_PINS},"mandateRef":args.mandate_ref,
                "previousRegistryPins":{"left":None,"right":None}})
        (package/"package.json").write_bytes(raw)
        home=self.dir/"closeout-recipient";home.mkdir(mode=0o700)
        self.addCleanup(lambda:subprocess.run(["gpgconf","--homedir",str(home),"--kill","all"],capture_output=True))
        self.gpg(home,"--pinentry-mode","loopback","--passphrase","","--quick-generate-key","closeout@example.invalid","rsa2048","encr","1d")
        key=next(line.split(":")[9] for line in self.gpg(home,"--with-colons","--list-keys").decode().splitlines() if line.startswith("fpr:"))
        public=self.dir/"recipient-public.gpg";public.write_bytes(self.gpg(home,"--export",key))
        packed=SimpleNamespace(source=package,destination=self.dir/"segments")
        digest=close.pack_segments(packed,PIN)
        grant={"version":"1.0.0","purpose":"oci-epoch-disclosure-authorization","checkpoint":PIN,
               "epochHash":args.convergence_hash,"publicationHash":args.epoch_final_publication_hash,
               "signingPolicyHash":args.epoch_final_policy_hash,"packageHash":core.sha(raw),"transportHash":digest,
               "recipientKey":key,"recipientRef":"recipient","purposeRef":"review","authorityRef":"release-minute",
               "scope":"complete-epoch-evidence"}
        path=self.dir/"epoch-grant.json";path.write_bytes(core.json_bytes(grant));grant_hash=core.sha(path.read_bytes())
        rev={"version":"1.0.0","purpose":"oci-release-revocation-checkpoint","checkpoint":PIN,
             "publicationHash":args.epoch_final_publication_hash,"signingPolicyHash":args.epoch_final_policy_hash,
             "sequence":1,"previousCheckpointHash":"0"*64,"grants":[grant_hash],"revoked":[]}
        revpath=self.dir/"epoch-revocation.json";revpath.write_bytes(core.json_bytes(rev))
        seal=SimpleNamespace(transport=packed.destination,transport_hash=digest,package_hash=core.sha(raw),
                grant=path,grant_hash=grant_hash,grant_signature=self.sign_convergence_bytes(path,self.keys[9:11],"epoch-disclosure"),
                revocation=revpath,revocation_hash=core.sha(revpath.read_bytes()),
                revocation_signature=self.sign_convergence_bytes(revpath,self.keys[9:11],"epoch-disclosure-reg"),
                previous_revocation=None,previous_revocation_hash=None,recipient_key=key,recipient_ref="recipient",
                purpose_ref="review",recipient_public_key=public,destination=self.dir/"sealed",gpg_home=home)
        seal.previous_journal=export.publication_store
        seal.previous_epoch_args=args
        return close,seal,rev
    def test_closeout_epoch_disclosure_real_roundtrip(self):
        close,args,_=self.closeout_epoch_disclosure_fixture()
        args.sealed_hash=close.seal_epoch(args,PIN);args.sealed=args.destination
        args.destination=self.dir/"opened"
        receipt=close.open_epoch(args,PIN)
        self.assertFalse(receipt["authorityActivated"])
        self.assertTrue((args.destination/"verified"/"epoch.sqlite").exists())
    def test_closeout_epoch_disclosure_revoked_grant_refused(self):
        close,args,rev=self.closeout_epoch_disclosure_fixture()
        rev["revoked"]=[args.grant_hash];args.revocation.write_bytes(core.json_bytes(rev))
        args.revocation_hash=core.sha(args.revocation.read_bytes())
        args.revocation_signature=self.sign_convergence_bytes(args.revocation,self.keys[9:11],"epoch-disclosure-reg")
        with self.assertRaises(ValueError):close.seal_epoch(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_closeout_epoch_disclosure_wrong_purpose_refused(self):
        close,args,_=self.closeout_epoch_disclosure_fixture();args.purpose_ref="different"
        with self.assertRaises(ValueError):close.seal_epoch(args,PIN)
        self.assertFalse(args.destination.exists())
    def timestamp_fixture(self,evidence):
        root=self.dir/"tsa";root.mkdir()
        def run(*args):
            return subprocess.run(["openssl",*args],cwd=root,capture_output=True,check=True,timeout=30)
        run("req","-x509","-newkey","rsa:2048","-nodes","-keyout","ca.key","-out","ca.pem","-days","2",
            "-subj","/CN=OCI-Synthetic-CA","-addext","basicConstraints=critical,CA:TRUE",
            "-addext","keyUsage=critical,keyCertSign,cRLSign")
        run("req","-new","-newkey","rsa:2048","-nodes","-keyout","tsa.key","-out","tsa.csr","-subj","/CN=OCI-Synthetic-TSA")
        (root/"extensions").write_text("basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=critical,timeStamping\n")
        run("x509","-req","-in","tsa.csr","-CA","ca.pem","-CAkey","ca.key","-CAcreateserial","-out","tsa.pem","-days","2","-extfile","extensions")
        (root/"serial").write_text("01\n")
        (root/"ts.cnf").write_text("[ tsa ]\ndefault_tsa = tsa_config\n[ tsa_config ]\nserial = serial\nsigner_cert = tsa.pem\ncerts = ca.pem\nsigner_key = tsa.key\nsigner_digest = sha256\ndefault_policy = 1.2.3.4.1\ndigests = sha256\naccuracy = secs:1\nordering = yes\ntsa_name = yes\ness_cert_id_chain = no\ness_cert_id_alg = sha256\n")
        run("ts","-query","-data",str(evidence),"-sha256","-cert","-out","query.tsq")
        run("ts","-reply","-config","ts.cnf","-queryfile","query.tsq","-out","response.tsr")
        return SimpleNamespace(evidence=evidence,evidence_hash=core.sha(evidence.read_bytes()),
                   timestamp=root/"response.tsr",timestamp_hash=core.sha((root/"response.tsr").read_bytes()),
                   tsa_ca=root/"ca.pem",tsa_ca_hash=core.sha((root/"ca.pem").read_bytes()))
    def test_closeout_timestamp_real_rfc3161(self):
        close=self.closeout_module();args=self.timestamp_fixture(self.publication)
        self.assertGreater(close.timestamp_verify(args),946684800)
    def test_closeout_timestamped_signature_set_real_verification(self):
        close=self.closeout_module();self.sign(self.keys[:2])
        evidence=self.dir/"timestamped.json"
        evidence.write_bytes(core.json_bytes({"version":"1.0.0","purpose":"oci-timestamped-signature-evidence",
            "checkpoint":PIN,"eventHash":core.sha(self.publication.read_bytes()),"policyHash":core.sha(self.policy.read_bytes()),
            "publicKeysHash":core.sha(self.pub.read_bytes()),"signatureHashes":[core.sha(p.read_bytes()) for p in self.args.publication_signature]}))
        args=self.timestamp_fixture(evidence);args.signed_event=self.publication;args.signing_policy=self.policy
        args.signing_public_keys=self.pub;args.signature=self.args.publication_signature
        result=close.verify_timestamped_signatures(args,PIN)
        self.assertEqual(result["verifiedSignatureCount"],2)
        self.assertFalse(result["historicalCompromiseStatusProven"])
    def test_closeout_three_actual_archive_restorations(self):
        import base64
        close=self.closeout_module()
        _,homes=self.challenge_fixture()
        keys=sorted(homes);public=b"".join(self.gpg(homes[k],"--export",k) for k in keys)
        public_home=self.dir/"archive-public";public_home.mkdir(mode=0o700)
        self.addCleanup(lambda:subprocess.run(["gpgconf","--homedir",str(public_home),"--kill","all"],capture_output=True))
        pub=self.dir/"archive-public.gpg";pub.write_bytes(public);self.gpg(public_home,"--import",str(pub))
        payload=b"synthetic disconnected archive"
        manifest={"version":"1.0.0","institutionId":"fictional","workbookId":"workbook",
                  "entries":[{"path":"readme.txt","kind":"readme","byteLength":len(payload),"sha256":core.sha(payload)}]}
        packed=["1.0.0","manifest","1.0.0","fictional","workbook",[["readme.txt","readme",len(payload),core.sha(payload)]]]
        checkpoint={**PIN,"manifestHash":core.sha(json.dumps(packed,separators=(",",":")).encode())}
        cp=self.dir/"archive-checkpoint.json";cp.write_bytes(core.json_bytes(checkpoint))
        bundle=self.dir/"archive-bundle.json";bundle.write_bytes(core.json_bytes({"manifest":manifest,
                   "payloads":[{"path":"readme.txt","base64":base64.b64encode(payload).decode("ascii")}]}))
        archive=self.dir/"archive"
        q.create(SimpleNamespace(recipient=keys,bundle=bundle,checkpoint=cp,destination=archive,gpg_home=public_home),checkpoint)
        bundle.unlink()
        catalog=archive/"catalog.json";catalog_hash=core.sha(catalog.read_bytes())
        record={"version":"2.0.0","checkpoint":checkpoint,"generation":1,"previousRecordHash":None,"catalogHash":catalog_hash,
                "keys":keys,"retiredKeys":[],"change":"initialize","authorityRef":"archive-minute",
                "recoveryPublicKeys":base64.b64encode(public).decode("ascii")}
        raw=core.json_bytes(record);head=core.sha(raw);recordpath=self.dir/"archive-custody.json";recordpath.write_bytes(raw)
        folder=self.dir/"archive-event";folder.mkdir();(folder/"history").mkdir()
        (folder/"history"/(head+".json")).write_bytes(raw)
        self.p["checkpoint"]=checkpoint;self.p["signers"]=self.keys[:3]
        self.r={"version":"2.0.0","purpose":"oci-custody-publication","checkpoint":checkpoint,"custodyHead":head,
                "historyHash":q.history_commitment([head]),"resolutionHash":None,"authorityRef":"archive-minute",
                "sequence":1,"previousPublicationHash":"0"*64}
        self.save();self.sign(self.keys[:2])
        import shutil
        shutil.copyfile(self.publication,folder/"publication.json")
        current=folder/"current";current.mkdir()
        shutil.copyfile(self.policy,current/"policy.json");shutil.copyfile(self.pub,current/"public.gpg")
        for i,sig in enumerate(self.args.publication_signature,1):shutil.copyfile(sig,current/("signature-%d.sig"%i))
        store=self.dir/"archive-journal.sqlite";q.custody_publication.initialize(core,store)
        publication_hash=q.transport_event(folder,self.args.publication_hash,checkpoint,store,"0"*64)
        restorations=self.dir/"restorations";restorations.mkdir()
        for pair in core.parse_json(catalog.read_bytes())["pairs"]:
            inner=self.dir/("archive-inner-%d.gpg"%pair["index"])
            args=SimpleNamespace(mode="unwrap",catalog=catalog,catalog_hash=catalog_hash,custody_record=None,custody_hash=None,
                          pair=pair["index"],input=archive/pair["path"],destination=inner,gpg_home=homes[pair["outer"]])
            q.operate(args,checkpoint)
            args.mode="recover";args.input=inner;args.gpg_home=homes[pair["inner"]]
            args.destination=restorations/("pair-%d"%pair["index"])
            q.operate(args,checkpoint)
        args=SimpleNamespace(checkpoint=cp,custody_record=recordpath,custody_hash=head,publication_store=store,
                   publication_hash=publication_hash,signing_policy_hash=self.args.signing_policy_hash,archive=archive,
                   restorations=restorations,exercise_ref="synthetic-archive",destination=self.dir/"actual-archive-receipt.json")
        close.verify_archive_exercise(args,checkpoint)
        receipt=core.parse_json(args.destination.read_bytes())
        self.assertEqual(receipt["verifiedRestorationCount"],3)
        self.assertFalse(receipt["disconnectedOperationsObserved"])
    def closeout_adoption_fixture(self):
        import shutil
        args,_=self.exercise_acceptance_fixture()
        close=self.closeout_module()
        # Capture pre-exercise destination before adding a source exercise.
        candidate=self.dir/"before-exercise.sqlite";shutil.copyfile(args.publication_store,candidate)
        q.exercise_acceptance(args,PIN)
        args.exercise_hash=args.decision_hash;args.epoch_hash=args.epoch_genesis_hash=None
        args.destination=self.dir/"exercise-transport"
        args.transport_hash=close.export_exercises(args,PIN);args.transport=args.destination
        args.publication_store=candidate;args.previous_exercise_hash="0"*64
        args.adoption=self.dir/"adoption.json";args.destination=self.dir/"adopted.sqlite"
        record={"version":"1.0.0","purpose":"oci-exercise-register-adoption","checkpoint":PIN,
                "publicationHash":args.publication_hash,"signingPolicyHash":args.signing_policy_hash,
                "epochHash":None,"previousExerciseHash":args.previous_exercise_hash,"exerciseHash":args.exercise_hash,
                "transportHash":args.transport_hash,"authorityRef":"adoption-minute","scope":"verified-exercise-register-only"}
        args.adoption.write_bytes(core.json_bytes(record));args.adoption_hash=core.sha(args.adoption.read_bytes())
        args.adoption_signature=self.sign_convergence_bytes(args.adoption,self.keys[1:3],"adoption")
        return close,args
    def test_closeout_signed_exercise_adoption_exclusive_journal(self):
        close,args=self.closeout_adoption_fixture()
        before=args.publication_store.read_bytes()
        result=close.adopt_exercises(args,PIN)
        self.assertEqual(args.publication_store.read_bytes(),before)
        self.assertTrue(result["localRegisterReconstructed"])
        args.publication_store=args.destination;args.expected_previous_decision=args.exercise_hash
        q.exercise_acceptance(args,PIN,inspect_only=True)
    def test_closeout_exercise_adoption_missing_quorum_refused(self):
        close,args=self.closeout_adoption_fixture();args.adoption_signature=args.adoption_signature[:1]
        with self.assertRaises(ValueError):close.adopt_exercises(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_closeout_exercise_adoption_wrong_prior_refused(self):
        close,args=self.closeout_adoption_fixture();args.previous_exercise_hash="d"*64
        with self.assertRaises(ValueError):close.adopt_exercises(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_closeout_capacity_report_nonmutating(self):
        close,args=self.closeout_adoption_fixture();before=args.publication_store.read_bytes()
        result=close.capacity_report(args,PIN)
        self.assertEqual(args.publication_store.read_bytes(),before)
        self.assertEqual(result["sequenceRemaining"],998)
        self.assertFalse(result["liveRolloverImplemented"])
    def closeout_revocation_update_fixture(self,revoked=False):
        close,args,rev=self.closeout_epoch_disclosure_fixture()
        args.sealed_hash=close.seal_epoch(args,PIN);args.sealed=args.destination
        args.destination=self.dir/"opened-current"
        args.revocation_updates=self.dir/"updates";args.revocation_updates.mkdir()
        folder=args.revocation_updates/"0001";folder.mkdir()
        rev.update(sequence=2,previousCheckpointHash=args.revocation_hash,revoked=[args.grant_hash] if revoked else [])
        raw=core.json_bytes(rev);path=folder/"checkpoint.json";path.write_bytes(raw)
        args.current_revocation_hash=core.sha(raw)
        for i,sig in enumerate(self.sign_convergence_bytes(path,self.keys[9:11],"updated-revocation"),1):
            (folder/("signature-%d.sig"%i)).write_bytes(sig.read_bytes())
        (args.revocation_updates/"index.json").write_bytes(core.json_bytes({"version":"1.0.0",
                  "purpose":"oci-epoch-revocation-updates","previousHash":args.revocation_hash,
                  "checkpoints":[args.current_revocation_hash]}))
        return close,args
    def test_closeout_current_epoch_newer_active_grant(self):
        close,args=self.closeout_revocation_update_fixture()
        result=close.open_epoch(args,PIN)
        self.assertTrue(result["currentPinnedDispositionVerified"])
        self.assertEqual(result["currentRevocationHash"],args.current_revocation_hash)
        self.assertTrue((args.destination/"disclosure-proof"/"updates"/"0001"/"checkpoint.json").exists())
    def test_closeout_current_epoch_newer_revoked_grant_refused(self):
        close,args=self.closeout_revocation_update_fixture(revoked=True)
        with self.assertRaises(ValueError):close.open_epoch(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_closeout_current_epoch_wrong_latest_pin_refused(self):
        close,args=self.closeout_revocation_update_fixture();args.current_revocation_hash="d"*64
        with self.assertRaises(ValueError):close.open_epoch(args,PIN)
        self.assertFalse(args.destination.exists())
    def rollover_fixture(self):
        import shutil
        close,packed,_=self.closeout_epoch_disclosure_fixture(complete=True)
        previous=packed.previous_epoch_args
        source=packed.previous_journal
        state=q.custody_publication.inspect(core,source,previous.epoch_final_publication_hash,PIN,
                                            previous.epoch_final_policy_hash,q.history_commitment)
        keys=state["epochKeys"];terminal=state["record"]
        event={"version":"2.0.0","purpose":"oci-storage-generation-rollover","checkpoint":PIN,
               "previousEpochHash":previous.convergence_hash,"previousPublicationHash":previous.epoch_final_publication_hash,
               "previousGenesisHash":previous.epoch_genesis_hash,"previousPackageHash":packed.package_hash,
               "previousTransportHash":packed.transport_hash,"previousJournalHash":core.sha(source.read_bytes()),
               "newSigningPolicyHash":previous.epoch_final_policy_hash,
               "custodyHead":terminal["custodyHead"],"historyHash":terminal["historyHash"],"resolutionHash":terminal["resolutionHash"],
               "retiredSigningKeys":sorted(keys["retired"]),"retiredRecoveryKeys":[],
               "keyIdentities":[list(row) for row in keys["identities"]],
               "mandatesDisposition":"invalidate-all-prior","releaseDisposition":"invalidate-all-prior",
               "exerciseDisposition":"invalidate-all-prior","authorityRef":"rollover-minute"}
        args=SimpleNamespace(previous_transport=packed.transport,previous_transport_hash=packed.transport_hash,
                    previous_package_hash=packed.package_hash,previous_journal=source,previous_journal_hash=event["previousJournalHash"],
                    rollover=self.dir/"rollover.json",destination=self.dir/"rollover-dossier",
                    epoch_genesis=self.dir/"rollover-genesis")
        shutil.copytree(previous.epoch_transport/"0001",args.epoch_genesis)
        self.sign_rollover(args,event)
        return close,args,event
    def sign_rollover(self,args,event):
        args.rollover.write_bytes(core.json_bytes(event));args.rollover_hash=core.sha(args.rollover.read_bytes())
        args.rollover_signature=self.sign_convergence_bytes(args.rollover,self.keys[9:11],"rollover")
        record=core.parse_json((args.epoch_genesis/"publication.json").read_bytes())
        record["authorityRef"]=q.custody_publication.EPOCH_MARKER+args.rollover_hash
        self.sign_epoch_genesis(args,record)
    def test_closeout_rollover_preserves_source_and_retirement(self):
        close,args,event=self.rollover_fixture();before=args.previous_journal.read_bytes()
        result=close.rollover_epoch(args,PIN)
        self.assertEqual(args.previous_journal.read_bytes(),before)
        self.assertEqual((args.destination/"prior.sqlite").read_bytes(),before)
        self.assertTrue(result["retirementCarriedForward"])
        state=q.custody_publication.inspect(core,args.destination/"epoch.sqlite",args.epoch_genesis_hash,
                            PIN,event["newSigningPolicyHash"],q.history_commitment)
        self.assertEqual(state["epoch"],args.rollover_hash)
        self.assertEqual(state["sequence"],1)
        self.assertEqual(state["epochKeys"]["retired"],set(event["retiredSigningKeys"]))
        self.assertFalse(result["authorityActivated"])
    def test_closeout_rollover_missing_retirement_refused(self):
        close,args,event=self.rollover_fixture()
        event["retiredSigningKeys"]=event["retiredSigningKeys"][:-1];self.sign_rollover(args,event)
        with self.assertRaises(ValueError):close.rollover_epoch(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_closeout_rollover_wrong_source_hash_refused(self):
        close,args,_=self.rollover_fixture();args.previous_journal_hash="d"*64
        with self.assertRaises(ValueError):close.rollover_epoch(args,PIN)
    def test_closeout_rollover_missing_quorum_refused(self):
        close,args,_=self.rollover_fixture();args.rollover_signature=args.rollover_signature[:1]
        with self.assertRaises(ValueError):close.rollover_epoch(args,PIN)
    def test_closeout_rollover_independent_portable_replay(self):
        close,args,event=self.rollover_fixture();close.rollover_epoch(args,PIN)
        store=args.destination/"epoch.sqlite"
        export=SimpleNamespace(publication_store=store,convergence_hash=args.rollover_hash,
              epoch_genesis_hash=args.epoch_genesis_hash,epoch_final_publication_hash=args.epoch_genesis_hash,
              epoch_final_policy_hash=event["newSigningPolicyHash"],destination=self.dir/"rollover-transport")
        args.epoch_index_hash=q.export_epoch(export,PIN);args.epoch_transport=export.destination
        args.epoch_final_publication_hash=export.epoch_final_publication_hash;args.epoch_final_policy_hash=export.epoch_final_policy_hash
        store.unlink();args.destination=self.dir/"replayed-rollover"
        result=close.rollover_epoch(args,PIN,replay=True)
        self.assertTrue(result["retirementCarriedForward"])
        self.assertTrue((args.destination/"epoch.sqlite").exists())
    def rolled_package_fixture(self):
        import shutil
        close,args,event=self.rollover_fixture();close.rollover_epoch(args,PIN)
        source=args.destination/"epoch.sqlite"
        export=SimpleNamespace(publication_store=source,convergence_hash=args.rollover_hash,
              epoch_genesis_hash=args.epoch_genesis_hash,epoch_final_publication_hash=args.epoch_genesis_hash,
              epoch_final_policy_hash=event["newSigningPolicyHash"],destination=self.dir/"rolled-epoch-transport")
        index_hash=q.export_epoch(export,PIN)
        package=self.dir/"rolled-package";package.mkdir()
        shutil.copytree(args.previous_transport,package/"prior-transport")
        shutil.copyfile(args.previous_journal,package/"prior.sqlite")
        shutil.copytree(export.destination,package/"epoch")
        proof=package/"proofs";proof.mkdir()
        shutil.copyfile(args.rollover,proof/"rollover.json")
        for i,path in enumerate(args.rollover_signature,1):
            shutil.copyfile(path,proof/("rollover-signature-%d.sig"%i))
        pins={name:getattr(args,name) for name in ("previous_package_hash","previous_transport_hash","previous_journal_hash","rollover_hash","epoch_genesis_hash")}
        pins.update(epoch_index_hash=index_hash,epoch_final_publication_hash=export.epoch_final_publication_hash,
                    epoch_final_policy_hash=export.epoch_final_policy_hash)
        raw=core.json_bytes({"version":"1.0.0","purpose":"oci-rolled-epoch-evidence","checkpoint":PIN,"pins":pins})
        (package/"package.json").write_bytes(raw)
        packed=SimpleNamespace(source=package,destination=self.dir/"rolled-segments")
        digest=close.pack_segments(packed,PIN)
        return close,args,event,package,core.sha(raw),packed.destination,digest,source
    def test_closeout_rolled_package_independent_replay(self):
        close,args,event,package,package_hash,_,_,source=self.rolled_package_fixture()
        source.unlink()
        restored,state=close.verify_epoch_package(package,PIN,package_hash,self.dir/"rolled-restored")
        self.assertEqual(restored.convergence_hash,args.rollover_hash)
        self.assertEqual(state["epochKeys"]["retired"],set(event["retiredSigningKeys"]))
        self.assertEqual(state["sequence"],1)
        self.assertFalse(core.parse_json((restored.destination/"receipt.json").read_bytes())["authorityActivated"])
    def test_closeout_repeat_rollover_preserves_retirement(self):
        import shutil
        close,first,event,package,package_hash,transport,digest,source=self.rolled_package_fixture()
        state=q.custody_publication.inspect(core,source,first.epoch_genesis_hash,PIN,event["newSigningPolicyHash"],q.history_commitment)
        second=SimpleNamespace(previous_transport=transport,previous_transport_hash=digest,previous_package_hash=package_hash,
                    previous_journal=source,previous_journal_hash=core.sha(source.read_bytes()),
                    rollover=self.dir/"second-rollover.json",destination=self.dir/"second-rollover",
                    epoch_genesis=self.dir/"second-genesis")
        shutil.copytree(package/"epoch"/"0001",second.epoch_genesis)
        next_event={**event,"previousEpochHash":first.rollover_hash,"previousPublicationHash":first.epoch_genesis_hash,
                    "previousGenesisHash":first.epoch_genesis_hash,"previousPackageHash":package_hash,
                    "previousTransportHash":digest,"previousJournalHash":second.previous_journal_hash,
                    "authorityRef":"second-rollover-minute"}
        self.sign_rollover(second,next_event)
        result=close.rollover_epoch(second,PIN)
        new=q.custody_publication.inspect(core,second.destination/"epoch.sqlite",second.epoch_genesis_hash,PIN,
                    event["newSigningPolicyHash"],q.history_commitment)
        self.assertTrue(result["retirementCarriedForward"])
        self.assertEqual(new["epochKeys"]["retired"],state["epochKeys"]["retired"])
        self.assertEqual((second.destination/"prior.sqlite").read_bytes(),source.read_bytes())
        self.assertTrue((second.destination/"prior-verified"/"prior.sqlite").exists())
    def test_closeout_rolled_package_tampered_prior_archive_refused(self):
        close,_,_,package,package_hash,_,_,_=self.rolled_package_fixture()
        (package/"prior.sqlite").write_bytes(b"tampered")
        destination=self.dir/"tampered-rolled"
        with self.assertRaises(ValueError):close.verify_epoch_package(package,PIN,package_hash,destination)
        self.assertFalse(destination.exists())
    def test_closeout_rolled_package_depth_guard(self):
        close,_,_,package,package_hash,_,_,_=self.rolled_package_fixture()
        with self.assertRaises(ValueError):close.verify_epoch_package(package,PIN,package_hash,self.dir/"too-deep",depth=close.MAX_ROLLOVER_DEPTH)
    def test_closeout_rolled_epoch_encrypted_disclosure(self):
        close,first,event,package,package_hash,transport,digest,source=self.rolled_package_fixture()
        home=self.dir/"rolled-recipient";home.mkdir(mode=0o700)
        self.addCleanup(lambda:subprocess.run(["gpgconf","--homedir",str(home),"--kill","all"],capture_output=True))
        self.gpg(home,"--pinentry-mode","loopback","--passphrase","","--quick-generate-key","rolled@example.invalid","rsa2048","encr","1d")
        key=next(line.split(":")[9] for line in self.gpg(home,"--with-colons","--list-keys").decode().splitlines() if line.startswith("fpr:"))
        public=self.dir/"rolled-recipient.gpg";public.write_bytes(self.gpg(home,"--export",key))
        grant={"version":"1.0.0","purpose":"oci-epoch-disclosure-authorization","checkpoint":PIN,
               "epochHash":first.rollover_hash,"publicationHash":first.epoch_genesis_hash,
               "signingPolicyHash":event["newSigningPolicyHash"],"packageHash":package_hash,"transportHash":digest,
               "recipientKey":key,"recipientRef":"recipient","purposeRef":"review","authorityRef":"rolled-release",
               "scope":"complete-epoch-evidence"}
        path=self.dir/"rolled-grant.json";path.write_bytes(core.json_bytes(grant));grant_hash=core.sha(path.read_bytes())
        rev={"version":"1.0.0","purpose":"oci-release-revocation-checkpoint","checkpoint":PIN,
             "publicationHash":first.epoch_genesis_hash,"signingPolicyHash":event["newSigningPolicyHash"],
             "sequence":1,"previousCheckpointHash":"0"*64,"grants":[grant_hash],"revoked":[]}
        revpath=self.dir/"rolled-revocation.json";revpath.write_bytes(core.json_bytes(rev))
        args=SimpleNamespace(transport=transport,transport_hash=digest,package_hash=package_hash,
                grant=path,grant_hash=grant_hash,grant_signature=self.sign_convergence_bytes(path,self.keys[9:11],"rolled-release"),
                revocation=revpath,revocation_hash=core.sha(revpath.read_bytes()),
                revocation_signature=self.sign_convergence_bytes(revpath,self.keys[9:11],"rolled-registry"),
                previous_revocation=None,previous_revocation_hash=None,recipient_key=key,recipient_ref="recipient",
                purpose_ref="review",recipient_public_key=public,destination=self.dir/"rolled-sealed",gpg_home=home)
        args.sealed_hash=close.seal_epoch(args,PIN);args.sealed=args.destination
        args.current_revocation_hash=args.revocation_hash;args.revocation_updates=None
        args.destination=self.dir/"rolled-open"
        result=close.open_epoch(args,PIN)
        self.assertTrue(result["currentPinnedDispositionVerified"])
        self.assertEqual(result["epochHash"],first.rollover_hash)
        self.assertTrue((args.destination/"verified"/"prior.sqlite").exists())
    def generation_switch_fixture(self):
        import shutil
        close,first,event,package,package_hash,_,_,source=self.rolled_package_fixture()
        old=self.dir/"generation-0.sqlite";new=self.dir/"generation-1.sqlite"
        shutil.copyfile(first.previous_journal,old);shutil.copyfile(source,new)
        record={"version":"1.0.0","purpose":"oci-local-generation-switch","checkpoint":PIN,
                "previousEpochHash":event["previousEpochHash"],"previousGenesisHash":event["previousGenesisHash"],
                "previousPublicationHash":event["previousPublicationHash"],"previousPolicyHash":event["newSigningPolicyHash"],
                "previousJournalHash":core.sha(old.read_bytes()),"successorEpochHash":first.rollover_hash,
                "successorGenesisHash":first.epoch_genesis_hash,"successorPublicationHash":first.epoch_genesis_hash,
                "successorPolicyHash":event["newSigningPolicyHash"],"successorJournalHash":core.sha(new.read_bytes()),
                "successorPackageHash":package_hash,"successorFile":new.name,"authorityRef":"switch-minute"}
        path=self.dir/"switch.json";path.write_bytes(core.json_bytes(record))
        args=SimpleNamespace(previous_journal=old,successor_journal=new,package=package,package_hash=package_hash,
                 switch=path,switch_hash=core.sha(path.read_bytes()),switch_signature=self.sign_convergence_bytes(path,self.keys[9:11],"generation-switch"))
        resolve=SimpleNamespace(root_journal=old,root_epoch_hash=record["previousEpochHash"],root_genesis_hash=record["previousGenesisHash"],
                 epoch_hash=record["successorEpochHash"],epoch_genesis_hash=record["successorGenesisHash"],
                 publication_hash=record["successorPublicationHash"],signing_policy_hash=record["successorPolicyHash"],switch_hash=args.switch_hash)
        return close,args,record,resolve
    def test_closeout_generation_switch_and_resolve(self):
        close,args,event,resolve=self.generation_switch_fixture()
        result=close.switch_generation(args,PIN)
        self.assertTrue(result["previousGenerationFenced"])
        self.assertEqual(close.resolve_generation(resolve,PIN)["activeJournal"],args.successor_journal.name)
        with self.assertRaises(ValueError):
            q.custody_publication.inspect_operational(core,args.previous_journal,event["previousPublicationHash"],PIN,
                        event["previousPolicyHash"],q.history_commitment)
        historic=q.custody_publication.inspect(core,args.previous_journal,event["previousPublicationHash"],PIN,
                        event["previousPolicyHash"],q.history_commitment)
        self.assertEqual(historic["epoch"],event["previousEpochHash"])
        import sqlite3
        with sqlite3.connect(args.previous_journal) as conn:
            with self.assertRaises(sqlite3.Error):
                conn.execute("INSERT INTO publications SELECT 2,'new',raw,inventory FROM publications WHERE sequence=1")
            with self.assertRaises(sqlite3.Error):conn.execute("DELETE FROM generation_successor")
    def test_closeout_generation_switch_missing_quorum_refused(self):
        close,args,_,_=self.generation_switch_fixture();before=args.previous_journal.read_bytes()
        args.switch_signature=args.switch_signature[:1]
        with self.assertRaises(ValueError):close.switch_generation(args,PIN)
        self.assertEqual(args.previous_journal.read_bytes(),before)
    def test_closeout_generation_switch_repeated_refused(self):
        close,args,_,_=self.generation_switch_fixture();close.switch_generation(args,PIN)
        with self.assertRaises(ValueError):close.switch_generation(args,PIN)
    def test_closeout_generation_resolver_stale_terminal_refused(self):
        close,args,event,resolve=self.generation_switch_fixture();close.switch_generation(args,PIN)
        resolve.epoch_hash=event["previousEpochHash"]
        with self.assertRaises(ValueError):close.resolve_generation(resolve,PIN)
    def test_closeout_generation_switch_changed_successor_refused(self):
        close,args,_,_=self.generation_switch_fixture();before=args.previous_journal.read_bytes()
        with args.successor_journal.open("ab") as stream:stream.write(b"changed")
        with self.assertRaises(ValueError):close.switch_generation(args,PIN)
        self.assertEqual(args.previous_journal.read_bytes(),before)
    def test_closeout_historical_exercise_audit(self):
        args,_=self.exercise_acceptance_fixture();q.exercise_acceptance(args,PIN)
        close=self.closeout_module();args.exercise_hash=args.decision_hash;args.epoch_hash=args.epoch_genesis_hash=None
        result=close.audit_historical_exercises(args,PIN)
        self.assertEqual(result["verifiedHistoricalExerciseCount"],1)
        self.assertFalse(result["currentQualificationAsserted"])
    def portable_route_fixture(self):
        close,args,event,resolve=self.generation_switch_fixture()
        close.switch_generation(args,PIN)
        resolve.package=args.package;resolve.package_hash=args.package_hash
        resolve.destination=self.dir/"route.json"
        result=close.export_generation_route(resolve,PIN)
        resolve.route=resolve.destination;resolve.route_hash=result["routeHash"]
        resolve.destination=self.dir/"route-receipt.json"
        return close,args,resolve
    def test_closeout_portable_route_replays_without_live_journals(self):
        close,args,resolve=self.portable_route_fixture()
        args.previous_journal.unlink();args.successor_journal.unlink()
        result=close.verify_generation_route(resolve,PIN)
        self.assertEqual(result["verifiedSwitchCount"],1)
        self.assertTrue(result["successorConstitutionalReplayVerified"])
        self.assertFalse(result["localRoutingActivated"])
    def test_closeout_portable_route_wrong_terminal_pin_refused(self):
        close,_,resolve=self.portable_route_fixture();resolve.switch_hash="d"*64
        with self.assertRaises(ValueError):close.verify_generation_route(resolve,PIN)
        self.assertFalse(resolve.destination.exists())
    def test_closeout_portable_route_tampered_signature_refused(self):
        import base64
        close,_,resolve=self.portable_route_fixture()
        data=core.parse_json(resolve.route.read_bytes())
        proof=core.parse_json(base64.b64decode(data["switches"][0][2]))
        proof[-1]=base64.b64encode(b"not a signature").decode("ascii")
        data["switches"][0][2]=base64.b64encode(core.json_bytes(proof)).decode("ascii")
        resolve.route.write_bytes(core.json_bytes(data));resolve.route_hash=core.sha(resolve.route.read_bytes())
        with self.assertRaises(ValueError):close.verify_generation_route(resolve,PIN)
    def auxiliary_release_fixture(self):
        args,grant=self.release_fixture();q.release_decision(args,PIN)
        rev=SimpleNamespace(**vars(args));rev.action="revoke";rev.transport=None
        rev.recipient_ref=rev.recipient_key=rev.purpose_ref=None;rev.decision=self.dir/"revocation.json"
        self.sign_release(rev,{"version":"1.0.0","purpose":"oci-release-revocation","checkpoint":PIN,
                   "signingPolicyHash":args.final_policy_hash,"publicationHash":args.final_publication_hash,
                   "authorityRef":"revoke-minute","grantHash":args.decision_hash,"revocationEvidenceRef":"review-1"})
        q.release_decision(rev,PIN)
        close=self.closeout_module()
        audit=SimpleNamespace(publication_store=args.publication_store,publication_hash=args.final_publication_hash,
                       signing_policy_hash=args.final_policy_hash,epoch_hash=None,epoch_genesis_hash=None,
                       destination=self.dir/"inventory.json")
        audit.inventory_hash=close.prepare_auxiliary_inventory(audit,PIN)["inventoryHash"]
        audit.destination=self.dir/"auxiliary-audit.json"
        return close,audit
    def test_closeout_audit_historical_grant_and_revocation(self):
        close,args=self.auxiliary_release_fixture();before=args.publication_store.read_bytes()
        result=close.audit_auxiliary_registers(args,PIN)
        self.assertEqual(result["verifiedReleaseGrantCount"],1)
        self.assertEqual(result["verifiedReleaseRevocationCount"],1)
        self.assertFalse(result["authorityActivated"])
        self.assertEqual(args.publication_store.read_bytes(),before)
    def test_closeout_audit_missing_registry_row_refused(self):
        import sqlite3
        close,args=self.auxiliary_release_fixture()
        with sqlite3.connect(args.publication_store) as conn:
            conn.execute("DROP TRIGGER release_no_delete")
            conn.execute("DELETE FROM release_decisions WHERE action='revoke'")
        with self.assertRaises(ValueError):close.audit_auxiliary_registers(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_closeout_audit_rehashed_invalid_signature_refused(self):
        import sqlite3,base64
        close,args=self.auxiliary_release_fixture()
        with sqlite3.connect(args.publication_store) as conn:
            conn.execute("DROP TRIGGER release_no_update")
            proof=core.parse_json(conn.execute("SELECT proof FROM release_decisions WHERE action='grant'").fetchone()[0])
            proof[-1]=base64.b64encode(b"invalid").decode("ascii");raw=core.json_bytes(proof)
            conn.execute("UPDATE release_decisions SET proof=?,proof_hash=? WHERE action='grant'",(raw,core.sha(raw)))
        args.inventory_hash=core.sha(core.json_bytes(close.auxiliary_snapshot(args,PIN)[-1]))
        with self.assertRaises(ValueError):close.audit_auxiliary_registers(args,PIN)
    def test_closeout_audit_exercise_adoption_reconstructs_transport(self):
        close,args=self.closeout_adoption_fixture();close.adopt_exercises(args,PIN)
        args.publication_store=args.destination;args.destination=self.dir/"adoption-inventory.json"
        args.inventory_hash=close.prepare_auxiliary_inventory(args,PIN)["inventoryHash"]
        args.destination=self.dir/"adoption-audit.json"
        result=close.audit_auxiliary_registers(args,PIN)
        self.assertEqual(result["verifiedExerciseCount"],1)
        self.assertEqual(result["verifiedAdoptionCount"],1)
        self.assertFalse(result["currentQualificationAsserted"])
    def replica_observation_fixture(self):
        import base64
        close,_,args=self.portable_route_fixture()
        args.witness=self.dir/"witness.sqlite";close.init_replica_witness(args,PIN)
        args.expected_witness_hash="0"*64
        verified={};close.verify_route_bytes(args,PIN,args.route.read_bytes(),history_out=verified)
        key=self.keys[15]
        args.replica_public=self.dir/"replica-public.gpg";args.replica_public.write_bytes(self.gpg(self.homes[key],"--export",key))
        args.observation=self.dir/"observation.json";args.governance_proof=self.dir/"observation-proof.json"
        args.replica_signature=self.dir/"replica-signature.sig"
        event={"version":"1.0.0","purpose":"oci-replica-observation","checkpoint":PIN,
               "sequence":1,"previousWitnessHash":"0"*64,"packageHash":args.package_hash,"routeHash":args.route_hash,
               "rootEpochHash":args.root_epoch_hash,"rootGenesisHash":args.root_genesis_hash,"epochHash":args.epoch_hash,
               "epochGenesisHash":args.epoch_genesis_hash,"publicationHash":args.publication_hash,
               "signingPolicyHash":args.signing_policy_hash,"switchHash":args.switch_hash,
               "historyHash":core.sha(core.json_bytes(verified["history"])),"replicaRef":"replica-1","replicaKey":key,
               "replicaPublicHash":core.sha(args.replica_public.read_bytes()),"scope":"verified-read-only-replica","authorityRef":"replica-minute"}
        self.sign_observation(args,event,verified)
        return close,args,event,verified
    def sign_observation(self,args,event,verified,governance_keys=None):
        import base64
        args.observation.write_bytes(core.json_bytes(event));args.observation_hash=core.sha(args.observation.read_bytes())
        files=core.parse_json(verified["evidence"])
        proof=[files["current/policy.json"],files["current/public.gpg"]]
        proof.extend(base64.b64encode(path.read_bytes()).decode("ascii") for path in self.sign_convergence_bytes(args.observation,governance_keys or self.keys[9:11],"observation"))
        args.governance_proof.write_bytes(core.json_bytes(proof))
        key=event["replicaKey"]
        args.replica_signature.unlink(missing_ok=True)
        self.gpg(self.homes[key],"--pinentry-mode","loopback","--passphrase","","--local-user",key+"!","--digest-algo","SHA256",
                 "--output",str(args.replica_signature),"--detach-sign",str(args.observation))
    def test_replica_observation_admits_read_only_and_cas(self):
        close,args,event,verified=self.replica_observation_fixture()
        result=close.replica_observation(args,PIN)
        self.assertTrue(result["readOnlyAdmission"])
        self.assertFalse(result["writeAuthorityGranted"])
        with self.assertRaises(ValueError):close.replica_observation(args,PIN)
        args.expected_witness_hash=args.observation_hash
        event.update(sequence=2,previousWitnessHash=args.expected_witness_hash)
        self.sign_observation(args,event,verified)
        before=args.witness.read_bytes()
        comparison=close.replica_observation(args,PIN,commit=False)
        self.assertEqual(comparison["status"],"identical")
        self.assertEqual(args.witness.read_bytes(),before)
        self.assertEqual(close.replica_observation(args,PIN)["status"],"identical")
    def test_replica_observation_forged_replica_signature_refused(self):
        close,args,_,_=self.replica_observation_fixture()
        args.replica_signature.write_bytes(b"invalid")
        with self.assertRaises(ValueError):close.replica_observation(args,PIN)
    def test_replica_observation_inflated_scope_refused(self):
        close,args,event,verified=self.replica_observation_fixture()
        event["scope"]="write-authority";self.sign_observation(args,event,verified)
        with self.assertRaises(ValueError):close.replica_observation(args,PIN)
    def test_replica_observation_wrong_history_commitment_refused(self):
        close,args,event,verified=self.replica_observation_fixture()
        event["historyHash"]="d"*64;self.sign_observation(args,event,verified)
        with self.assertRaises(ValueError):close.replica_observation(args,PIN)
    def test_replica_witness_detects_prefix_and_divergence(self):
        close=self.closeout_module()
        old=[["epoch","a"*64],["publication","b"*64],["publication","c"*64]]
        self.assertEqual(close.witness_relation(old,old[:2])["status"],"stale_prefix")
        self.assertEqual(close.witness_relation(old,old[:2]+[["publication","d"*64]])["status"],"divergent")
        self.assertEqual(close.witness_relation(old,old+[["publication","e"*64]])["status"],"forward_extension")
    def witness_vault(self,args):
        import shutil
        vault=self.dir/"witness-vault"
        (vault/"packages").mkdir(parents=True,exist_ok=True);(vault/"routes").mkdir(exist_ok=True)
        package=vault/"packages"/args.package_hash
        if not package.exists():shutil.copytree(args.package,package)
        (vault/"routes"/(args.route_hash+".json")).write_bytes(args.route.read_bytes())
        args.evidence_vault=vault
    def witness_export_fixture(self):
        close,args,event,verified=self.replica_observation_fixture()
        close.replica_observation(args,PIN);self.witness_vault(args)
        args.expected_witness_hash=args.observation_hash;args.expected_conflict_hash="0"*64
        args.destination=self.dir/"witness-transport"
        result=close.export_replica_witness(args,PIN)
        args.transport=args.destination;args.transport_hash=result["transportHash"]
        args.destination=self.dir/"replayed-witness.sqlite"
        return close,args
    def test_witness_portable_replay_after_original_loss(self):
        close,args=self.witness_export_fixture();args.witness.unlink()
        result=close.replay_replica_witness(args,PIN)
        self.assertTrue(result["historicalProofsReverified"])
        self.assertEqual(result["verifiedObservationCount"],1)
        self.assertFalse(result["writeAuthorityGranted"])
        self.assertTrue(args.destination.exists())
    def test_witness_portable_replay_wrong_independent_head_refused(self):
        close,args=self.witness_export_fixture();args.expected_witness_hash="d"*64
        with self.assertRaises(ValueError):close.replay_replica_witness(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_witness_portable_replay_missing_original_route_refused(self):
        close,args=self.witness_export_fixture()
        (args.evidence_vault/"routes"/(args.route_hash+".json")).unlink()
        with self.assertRaises(OSError):close.replay_replica_witness(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_witness_portable_replay_rehashed_invalid_signature_refused(self):
        import base64
        close,args=self.witness_export_fixture()
        path=args.transport/"0001"/"proof.json"
        proof=core.parse_json(path.read_bytes());proof[-1]=base64.b64encode(b"invalid").decode("ascii")
        path.write_bytes(core.json_bytes(proof))
        index=args.transport/"index.json";data=core.parse_json(index.read_bytes())
        data["observations"][0][2]=core.sha(path.read_bytes());index.write_bytes(core.json_bytes(data))
        args.transport_hash=core.sha(index.read_bytes())
        with self.assertRaises(ValueError):close.replay_replica_witness(args,PIN)
        self.assertFalse(args.destination.exists())
    def witness_divergence_fixture(self):
        import base64
        close,args,event,verified=self.replica_observation_fixture()
        close.replica_observation(args,PIN);self.witness_vault(args)
        args.expected_witness_hash=args.observation_hash
        route=core.parse_json(args.route.read_bytes())
        row=route["switches"][0]
        switch=core.parse_json(base64.b64decode(row[1]));switch["authorityRef"]="competing-switch"
        switch_raw=core.json_bytes(switch);path=self.dir/"competing-switch.json";path.write_bytes(switch_raw)
        proof=core.parse_json(base64.b64decode(row[2]))
        proof[2:]=[base64.b64encode(sig.read_bytes()).decode("ascii") for sig in
                   self.sign_convergence_bytes(path,self.keys[9:11],"competing-switch")]
        row[:]=[core.sha(switch_raw),base64.b64encode(switch_raw).decode("ascii"),base64.b64encode(core.json_bytes(proof)).decode("ascii")]
        route["terminalSwitchHash"]=row[0];args.switch_hash=row[0]
        args.route=self.dir/"competing-route.json";args.route.write_bytes(core.json_bytes(route));args.route_hash=core.sha(args.route.read_bytes())
        verified={};close.verify_route_bytes(args,PIN,args.route.read_bytes(),history_out=verified)
        event.update(sequence=2,previousWitnessHash=args.expected_witness_hash,switchHash=args.switch_hash,routeHash=args.route_hash,
                     historyHash=core.sha(core.json_bytes(verified["history"])))
        self.sign_observation(args,event,verified);self.witness_vault(args)
        return close,args
    def test_witness_signed_divergence_quarantine_and_freeze(self):
        close,args=self.witness_divergence_fixture()
        result=close.replica_observation(args,PIN,commit=False)
        self.assertEqual(result["status"],"divergent")
        with self.assertRaises(ValueError):close.replica_observation(args,PIN)
        result=close.replica_observation(args,PIN,quarantine=True)
        self.assertTrue(result["witnessQuarantined"])
        self.assertFalse(result["readOnlyAdmission"])
        self.assertEqual(result["witnessHead"],args.expected_witness_hash)
        with self.assertRaises(ValueError):close.replica_observation(args,PIN,quarantine=True)
        self.assertTrue(close.replica_observation(args,PIN,commit=False)["witnessQuarantined"])
    def test_witness_quarantine_portable_replay_and_required_pin(self):
        close,args=self.witness_divergence_fixture();close.replica_observation(args,PIN,quarantine=True)
        args.expected_conflict_hash="0"*64;args.destination=self.dir/"quarantine-transport"
        with self.assertRaises(ValueError):close.export_replica_witness(args,PIN)
        args.expected_conflict_hash=args.observation_hash
        result=close.export_replica_witness(args,PIN)
        args.transport=args.destination;args.transport_hash=result["transportHash"]
        args.destination=self.dir/"quarantine-replay.sqlite"
        result=close.replay_replica_witness(args,PIN)
        self.assertTrue(result["witnessQuarantined"])
        self.assertEqual(result["conflictHash"],args.observation_hash)
        self.assertEqual(result["verifiedObservationCount"],1)
    def independent_replica_panel(self,args,keys=None,prefix="independent-panel"):
        if keys is None:
            keys=[]
            for i in range(3):
                home=self.dir/("%s-%d"%(prefix,i));home.mkdir(mode=0o700)
                self.addCleanup(lambda h=home:subprocess.run(["gpgconf","--homedir",str(h),"--kill","all"],capture_output=True))
                self.gpg(home,"--pinentry-mode","loopback","--passphrase","","--quick-generate-key",
                         "panel%d@example.invalid"%i,"rsa2048","sign","1d")
                key=next(line.split(":")[9] for line in self.gpg(home,"--with-colons","--list-keys").decode().splitlines() if line.startswith("fpr:"))
                keys.append((key,home))
        else:keys=[(key,self.homes[key]) for key in keys]
        keys.sort();public=b"".join(self.gpg(home,"--export",key) for key,home in keys)
        args.adjudicator_public_keys=self.dir/(prefix+".gpg");args.adjudicator_public_keys.write_bytes(public)
        args.adjudicator_policy=self.dir/(prefix+".json")
        args.adjudicator_policy.write_bytes(core.json_bytes({"version":"1.0.0","checkpoint":PIN,
            "signers":[key for key,_ in keys],"publicKeysHash":core.sha(public),"threshold":2}))
        args.adjudicator_policy_hash=core.sha(args.adjudicator_policy.read_bytes())
        return keys
    def sign_replica_adjudication(self,args,decision,keys,prefix="independent-decision"):
        args.decision.write_bytes(core.json_bytes(decision));args.decision_hash=core.sha(args.decision.read_bytes())
        paths=[]
        for i,(key,home) in enumerate(keys[:2]):
            path=self.dir/("%s-%d.sig"%(prefix,i));path.unlink(missing_ok=True)
            self.gpg(home,"--pinentry-mode","loopback","--passphrase","","--local-user",key+"!","--digest-algo","SHA256",
                "--output",str(path),"--detach-sign",str(args.decision));paths.append(path)
        args.adjudicator_signature=paths
    def replica_adjudication_fixture(self,overlap=False):
        close,args=self.witness_divergence_fixture();close.replica_observation(args,PIN,quarantine=True)
        args.expected_conflict_hash=args.observation_hash
        args.destination=self.dir/"adjudication-transport"
        result=close.export_replica_witness(args,PIN);args.transport=args.destination;args.transport_hash=result["transportHash"]
        args.destination=self.dir/"adjudication";args.mandate_ref="independent-mandate"
        rows,conflict=close.witness_snapshot(args,PIN)
        facts,_,_=close.adjudication_facts(args,PIN,rows,conflict,self.dir)
        keys=self.independent_replica_panel(args,self.keys[9:12] if overlap else None)
        decision={"version":"1.0.0","purpose":"oci-replica-conflict-adjudication","checkpoint":PIN,
                  "witnessHash":args.expected_witness_hash,"conflictHash":args.expected_conflict_hash,
                  "witnessTransportHash":args.transport_hash,"adjudicatorPolicyHash":args.adjudicator_policy_hash,
                  "mandateRef":args.mandate_ref,"incidentRef":"incident-1","authorityRef":"independent-minute",
                  **facts,"selectedObservationHash":args.expected_witness_hash,
                  "replicaDisposition":"invalidate-all-prior-admissions","scope":"historical-selection-only"}
        args.decision=self.dir/"replica-adjudication.json"
        self.sign_replica_adjudication(args,decision,keys)
        return close,args,decision,keys
    def test_replica_adjudication_preserves_quarantine_and_both_histories(self):
        close,args,decision,_=self.replica_adjudication_fixture();before=args.witness.read_bytes()
        result=close.adjudicate_replica_conflict(args,PIN)
        self.assertEqual(result["classification"],"routing-only")
        self.assertTrue(result["oldWitnessRemainsQuarantined"])
        self.assertFalse(result["writeAuthorityGranted"])
        self.assertEqual(args.witness.read_bytes(),before)
        snapshot=SimpleNamespace(**{**vars(args),"witness":args.destination/"quarantined.sqlite"})
        rows,conflict=close.witness_snapshot(snapshot,PIN)
        self.assertEqual(rows[-1][0],args.expected_witness_hash)
        self.assertEqual(conflict[0],args.expected_conflict_hash)
    def test_replica_adjudication_competing_governance_panel_refused(self):
        close,args,_,_=self.replica_adjudication_fixture(overlap=True)
        with self.assertRaises(ValueError):close.adjudicate_replica_conflict(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_replica_adjudication_changed_common_prefix_refused(self):
        close,args,decision,keys=self.replica_adjudication_fixture()
        decision["commonHistoryHash"]="d"*64;self.sign_replica_adjudication(args,decision,keys)
        with self.assertRaises(ValueError):close.adjudicate_replica_conflict(args,PIN)
    def test_replica_adjudication_missing_quorum_refused(self):
        close,args,_,_=self.replica_adjudication_fixture();args.adjudicator_signature=args.adjudicator_signature[:1]
        with self.assertRaises(ValueError):close.adjudicate_replica_conflict(args,PIN)
    def test_replica_adjudication_no_implicit_write_authority(self):
        close,args,decision,keys=self.replica_adjudication_fixture()
        decision["scope"]="active-writer";self.sign_replica_adjudication(args,decision,keys)
        with self.assertRaises(ValueError):close.adjudicate_replica_conflict(args,PIN)
    def successor_witness_fixture(self,old_key=False):
        import base64
        close,args,decision,panel=self.replica_adjudication_fixture()
        rows,conflict=close.witness_snapshot(args,PIN)
        selected=core.parse_json(rows[-1][1])
        encoded=core.parse_json(rows[-1][3])
        retired=close.signatures.public_identities(core,base64.b64decode(encoded[1]))
        key=selected["replicaKey"] if old_key else self.keys[16]
        args.genesis_replica_public=self.dir/"fresh-replica.gpg"
        args.genesis_replica_public.write_bytes(self.gpg(self.homes[key],"--export",key))
        genesis={**selected,"sequence":1,"previousWitnessHash":"0"*64,
                 "replicaKey":key,"replicaRef":"fresh-replica",
                 "replicaPublicHash":core.sha(args.genesis_replica_public.read_bytes()),"authorityRef":"fresh-admission"}
        args.genesis_observation=self.dir/"fresh-observation.json"
        args.genesis_observation.write_bytes(core.json_bytes(genesis));args.genesis_observation_hash=core.sha(args.genesis_observation.read_bytes())
        oldproof=core.parse_json(base64.b64decode(encoded[0]))
        sigs=self.sign_convergence_bytes(args.genesis_observation,self.keys[9:11],"fresh-governance")
        args.genesis_governance_proof=self.dir/"fresh-governance.json"
        args.genesis_governance_proof.write_bytes(core.json_bytes(oldproof[:2]+[base64.b64encode(path.read_bytes()).decode("ascii") for path in sigs]))
        args.genesis_replica_signature=self.dir/"fresh-replica.sig"
        self.gpg(self.homes[key],"--pinentry-mode","loopback","--passphrase","","--local-user",key+"!","--digest-algo","SHA256",
                 "--output",str(args.genesis_replica_signature),"--detach-sign",str(args.genesis_observation))
        args.succession=self.dir/"succession.json";args.destination=self.dir/"successor"
        boundary={"version":"1.0.0","purpose":"oci-post-adjudication-witness-succession","checkpoint":PIN,
                  "adjudicationHash":args.decision_hash,"predecessorWitnessHash":args.expected_witness_hash,
                  "predecessorConflictHash":args.expected_conflict_hash,"predecessorTransportHash":args.transport_hash,
                  "adjudicatorPolicyHash":args.adjudicator_policy_hash,"selectedObservationHash":rows[-1][0],
                  "selectedHistoryHash":selected["historyHash"],"selectedRouteHash":selected["routeHash"],
                  "selectedPackageHash":selected["packageHash"],"selectedPublicationHash":selected["publicationHash"],
                  "selectedPolicyHash":selected["signingPolicyHash"],"genesisObservationHash":args.genesis_observation_hash,
                  "retiredReplicaKeys":[selected["replicaKey"]],"retiredReplicaIdentities":[list(row) for row in retired],
                  "authorityRef":"succession-minute","scope":"fresh-read-only-witness"}
        self.sign_successor_boundary(args,boundary,panel)
        return close,args,boundary,panel,genesis
    def sign_successor_boundary(self,args,boundary,panel,prefix="successor-signature"):
        args.succession.write_bytes(core.json_bytes(boundary));args.succession_hash=core.sha(args.succession.read_bytes())
        paths=[]
        for i,(key,home) in enumerate(panel[:2]):
            path=self.dir/("%s-%d.sig"%(prefix,i));path.unlink(missing_ok=True)
            self.gpg(home,"--pinentry-mode","loopback","--passphrase","","--local-user",key+"!","--digest-algo","SHA256",
                     "--output",str(path),"--detach-sign",str(args.succession));paths.append(path)
        args.succession_signature=paths
    def test_successor_witness_fresh_admission_preserves_quarantine(self):
        close,args,boundary,_,_=self.successor_witness_fixture();before=args.witness.read_bytes()
        result=close.create_successor_witness(args,PIN)
        self.assertTrue(result["freshReplicaAdmissionVerified"])
        self.assertFalse(result["writeAuthorityGranted"])
        self.assertEqual(args.witness.read_bytes(),before)
        conn=q.custody_publication.connect(core,args.destination/"successor.sqlite")
        try:
            with self.assertRaises(ValueError):close.read_witness(conn,PIN,args.genesis_observation_hash)
            state=close.read_witness(conn,PIN,args.genesis_observation_hash,args.succession_hash)
            self.assertEqual(state[1],1)
            self.assertNotIn(boundary["retiredReplicaKeys"][0],state[5])
        finally:conn.close()
        args.destination=self.dir/"reconstructed-successor"
        self.assertEqual(close.create_successor_witness(args,PIN)["witnessHead"],args.genesis_observation_hash)
    def test_successor_witness_retired_replica_refused(self):
        close,args,_,_,_=self.successor_witness_fixture(old_key=True)
        with self.assertRaises(ValueError):close.create_successor_witness(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_successor_witness_wrong_selected_route_refused(self):
        close,args,boundary,panel,_=self.successor_witness_fixture()
        boundary["selectedRouteHash"]="d"*64;self.sign_successor_boundary(args,boundary,panel)
        with self.assertRaises(ValueError):close.create_successor_witness(args,PIN)
    def test_successor_witness_missing_panel_quorum_refused(self):
        close,args,_,_,_=self.successor_witness_fixture();args.succession_signature=args.succession_signature[:1]
        with self.assertRaises(ValueError):close.create_successor_witness(args,PIN)
    def test_successor_witness_refuses_ordinary_export(self):
        close,args,_,_,_=self.successor_witness_fixture();close.create_successor_witness(args,PIN)
        args.witness=args.destination/"successor.sqlite";args.expected_witness_hash=args.genesis_observation_hash
        args.expected_conflict_hash="0"*64;args.destination=self.dir/"unbound-export"
        with self.assertRaises(ValueError):close.export_replica_witness(args,PIN)
        self.assertFalse(args.destination.exists())
    def successor_transport_fixture(self,extend=True,panel_replica=False):
        import base64
        close,args,boundary,panel,genesis=self.successor_witness_fixture()
        close.create_successor_witness(args,PIN)
        args.successor_witness=args.destination/"successor.sqlite"
        args.successor_head_hash=args.genesis_observation_hash;args.successor_conflict_hash="0"*64
        if extend:
            event={**genesis,"sequence":2,"previousWitnessHash":args.genesis_observation_hash,"authorityRef":"second-observation"}
            replica_public=args.genesis_replica_public
            if panel_replica:
                key,home=panel[0]
                replica_public=self.dir/"panel-replica.gpg"
                replica_public.write_bytes(self.gpg(home,"--export",key))
                event.update(replicaKey=key,replicaRef="adjudication-panel-replica",
                             replicaPublicHash=core.sha(replica_public.read_bytes()))
            observation=self.dir/"second-observation.json";observation.write_bytes(core.json_bytes(event))
            digest=core.sha(observation.read_bytes())
            proof=self.dir/"second-governance.json"
            original=core.parse_json(args.genesis_governance_proof.read_bytes())
            sigs=self.sign_convergence_bytes(observation,self.keys[9:11],"second-governance")
            proof.write_bytes(core.json_bytes(original[:2]+[base64.b64encode(path.read_bytes()).decode("ascii") for path in sigs]))
            signature=self.dir/"second-replica.sig";key=event["replicaKey"]
            signer_home=home if panel_replica else self.homes[key]
            self.gpg(signer_home,"--pinentry-mode","loopback","--passphrase","","--local-user",key+"!","--digest-algo","SHA256",
                     "--output",str(signature),"--detach-sign",str(observation))
            inputs=SimpleNamespace(witness=args.successor_witness,observation=observation,observation_hash=digest,
                 governance_proof=proof,replica_public=replica_public,replica_signature=signature,
                 package=args.evidence_vault/"packages"/event["packageHash"],route=args.evidence_vault/"routes"/(event["routeHash"]+".json"),
                 package_hash=event["packageHash"],route_hash=event["routeHash"],root_epoch_hash=event["rootEpochHash"],
                 root_genesis_hash=event["rootGenesisHash"],epoch_hash=event["epochHash"],epoch_genesis_hash=event["epochGenesisHash"],
                 publication_hash=event["publicationHash"],signing_policy_hash=event["signingPolicyHash"],switch_hash=event["switchHash"],
                 expected_witness_hash=args.genesis_observation_hash,expected_succession_hash=args.succession_hash)
            if panel_replica:
                before=args.successor_witness.read_bytes()
                # Confirm ordinary governance and replica possession are valid;
                # rejection must come from the successor role separation.
                close.verify_observation_inputs(inputs,PIN)
                with self.assertRaises(ValueError):close.replica_observation(inputs,PIN)
                self.assertEqual(args.successor_witness.read_bytes(),before)
                return close,args
            close.replica_observation(inputs,PIN);args.successor_head_hash=digest
        args.destination=self.dir/"successor-transport"
        result=close.export_successor_witness(args,PIN)
        args.successor_transport=args.destination;args.successor_transport_hash=result["transportHash"]
        args.destination=self.dir/"successor-replay.sqlite"
        return close,args
    def test_successor_transport_reconstructs_extended_history(self):
        close,args=self.successor_transport_fixture()
        args.successor_witness.unlink()
        result=close.replay_successor_witness(args,PIN)
        self.assertEqual(result["verifiedObservationCount"],2)
        self.assertTrue(result["historicalProofsReverified"])
        self.assertFalse(result["writeAuthorityGranted"])
        rows,conflict,boundary=close.successor_snapshot(args,PIN,args.destination)
        self.assertEqual(rows[-1][0],args.successor_head_hash)
        self.assertIsNone(conflict)
        self.assertEqual(boundary[0],args.succession_hash)
    def test_successor_panel_cannot_be_admitted_later(self):
        close,args=self.successor_transport_fixture(panel_replica=True)
        rows,conflict,boundary=close.successor_snapshot(args,PIN,args.successor_witness)
        self.assertEqual(len(rows),1)
        self.assertIsNone(conflict)
    def test_successor_transport_wrong_independent_boundary_refused(self):
        close,args=self.successor_transport_fixture(extend=False);args.succession_hash="d"*64
        with self.assertRaises(ValueError):close.replay_successor_witness(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_successor_transport_wrong_independent_terminal_refused(self):
        close,args=self.successor_transport_fixture(extend=False);args.successor_head_hash="d"*64
        with self.assertRaises(ValueError):close.replay_successor_witness(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_successor_transport_changed_boundary_proof_refused(self):
        close,args=self.successor_transport_fixture(extend=False)
        path=args.successor_transport/"index.json";index=core.parse_json(path.read_bytes())
        index["successionProofHash"]="d"*64;path.write_bytes(core.json_bytes(index))
        args.successor_transport_hash=core.sha(path.read_bytes())
        with self.assertRaises(ValueError):close.replay_successor_witness(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_successor_transport_cannot_omit_predecessor_evidence(self):
        close,args=self.successor_transport_fixture(extend=False)
        (args.transport/"index.json").unlink()
        with self.assertRaises(OSError):close.replay_successor_witness(args,PIN)
        self.assertFalse(args.destination.exists())
    def successor_conflict_fixture(self,reuse_panel=False):
        close,args,_,prior_panel,genesis=self.successor_witness_fixture()
        close.create_successor_witness(args,PIN)
        args.successor_witness=args.destination/"successor.sqlite"
        args.successor_head_hash=args.genesis_observation_hash
        # The retained competing route was signed under the same constitution,
        # but its new observation must be signed by the fresh successor replica.
        event=core.parse_json(args.observation.read_bytes())
        event.update(sequence=2,previousWitnessHash=args.genesis_observation_hash,
                     replicaKey=genesis["replicaKey"],replicaRef=genesis["replicaRef"],
                     replicaPublicHash=genesis["replicaPublicHash"])
        inputs=SimpleNamespace(**{**vars(args),"witness":args.successor_witness,
            "expected_witness_hash":args.successor_head_hash,"expected_succession_hash":args.succession_hash,
            "replica_public":args.genesis_replica_public,"observation":self.dir/"successor-conflict.json",
            "governance_proof":self.dir/"successor-conflict-proof.json",
            "replica_signature":self.dir/"successor-conflict.sig"})
        verified={};close.verify_route_bytes(inputs,PIN,inputs.route.read_bytes(),history_out=verified)
        self.sign_observation(inputs,event,verified)
        close.replica_observation(inputs,PIN,quarantine=True)
        args.successor_conflict_hash=inputs.observation_hash
        args.destination=self.dir/"successor-conflict-transport"
        result=close.export_successor_witness(args,PIN)
        args.successor_transport=args.destination;args.successor_transport_hash=result["transportHash"]
        args.destination=self.dir/"second-adjudication"
        next_args=SimpleNamespace(**{**vars(args),"expected_witness_hash":args.successor_head_hash,
            "expected_conflict_hash":args.successor_conflict_hash,"decision":self.dir/"second-decision.json"})
        rows,conflict,_=close.successor_snapshot(args,PIN,args.successor_witness)
        facts,_,_=close.adjudication_facts(next_args,PIN,rows,conflict,self.dir)
        _,excluded=close.successor_exclusions(args.successor_witness,PIN,args.succession_hash)
        if reuse_panel:
            panel=prior_panel
        else:
            panel=self.independent_replica_panel(next_args,prefix="second-panel")
        decision={"version":"2.0.0","purpose":"oci-successor-conflict-adjudication","checkpoint":PIN,
                  "witnessHash":args.successor_head_hash,"conflictHash":args.successor_conflict_hash,
                  "witnessTransportHash":args.successor_transport_hash,"predecessorSuccessionHash":args.succession_hash,
                  "adjudicatorPolicyHash":next_args.adjudicator_policy_hash,"mandateRef":"second-mandate",
                  "incidentRef":"incident-2","authorityRef":"second-minute",**facts,
                  "inheritedExcludedKeys":sorted(excluded),"selectedObservationHash":args.successor_head_hash,
                  "replicaDisposition":"invalidate-all-prior-admissions","scope":"historical-selection-only"}
        self.sign_replica_adjudication(next_args,decision,panel,prefix="second-signature")
        for field in ("decision","decision_hash","adjudicator_policy","adjudicator_policy_hash","adjudicator_public_keys","adjudicator_signature"):
            setattr(args,"next_"+field,getattr(next_args,field))
        args.next_mandate_ref="second-mandate"
        return close,args,decision,panel,next_args
    def test_second_adjudication_replays_full_predecessor(self):
        close,args,decision,_,_=self.successor_conflict_fixture()
        originals=[(path,path.read_bytes()) for path in (args.witness,args.successor_witness)]
        result=close.adjudicate_successor_conflict(args,PIN)
        self.assertTrue(result["fullPredecessorReplayVerified"])
        self.assertEqual(result["inheritedExcludedKeys"],decision["inheritedExcludedKeys"])
        self.assertFalse(result["writeAuthorityGranted"])
        self.assertFalse(result["furtherSuccessionSupported"])
        rows,conflict,_=close.successor_snapshot(args,PIN,args.destination/"quarantined.sqlite")
        self.assertEqual(rows[-1][0],args.successor_head_hash)
        self.assertEqual(conflict[0],args.successor_conflict_hash)
        for path,before in originals:self.assertEqual(path.read_bytes(),before)
    def test_second_adjudication_prior_panel_refused(self):
        close,args,_,_,_=self.successor_conflict_fixture(reuse_panel=True)
        with self.assertRaises(ValueError):close.adjudicate_successor_conflict(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_second_adjudication_signed_exclusion_omission_refused(self):
        close,args,decision,panel,next_args=self.successor_conflict_fixture()
        decision["inheritedExcludedKeys"]=decision["inheritedExcludedKeys"][1:]
        self.sign_replica_adjudication(next_args,decision,panel,prefix="second-signature")
        args.next_decision_hash=next_args.decision_hash
        args.next_adjudicator_signature=next_args.adjudicator_signature
        with self.assertRaises(ValueError):close.adjudicate_successor_conflict(args,PIN)
        self.assertFalse(args.destination.exists())
    def recursive_successor_fixture(self,reuse_old_replica=False):
        import base64
        close,parent,decision,panel,next_args=self.successor_conflict_fixture()
        rows,_,_=close.successor_snapshot(parent,PIN,parent.successor_witness)
        selected=core.parse_json(rows[-1][1]);encoded=core.parse_json(rows[-1][3])
        retired=close.signatures.public_identities(core,base64.b64decode(encoded[1]))
        inherited,excluded=close.successor_exclusions(parent.successor_witness,PIN,parent.succession_hash)
        key=self.keys[15] if reuse_old_replica else self.keys[17]
        args=SimpleNamespace(**{**vars(next_args),"predecessor":parent,
            "transport_hash":parent.successor_transport_hash,"mandate_ref":parent.next_mandate_ref,
            "destination":self.dir/"second-successor","genesis_replica_public":self.dir/"third-replica.gpg",
            "genesis_observation":self.dir/"third-observation.json","genesis_governance_proof":self.dir/"third-governance.json",
            "genesis_replica_signature":self.dir/"third-replica.sig","succession":self.dir/"second-succession.json"})
        args.genesis_replica_public.write_bytes(self.gpg(self.homes[key],"--export",key))
        genesis={**selected,"sequence":1,"previousWitnessHash":"0"*64,"replicaKey":key,
                 "replicaRef":"third-replica","replicaPublicHash":core.sha(args.genesis_replica_public.read_bytes())}
        args.genesis_observation.write_bytes(core.json_bytes(genesis));args.genesis_observation_hash=core.sha(args.genesis_observation.read_bytes())
        proof=core.parse_json(base64.b64decode(encoded[0]))
        sigs=self.sign_convergence_bytes(args.genesis_observation,self.keys[9:11],"third-governance")
        args.genesis_governance_proof.write_bytes(core.json_bytes(proof[:2]+[base64.b64encode(p.read_bytes()).decode("ascii") for p in sigs]))
        self.gpg(self.homes[key],"--pinentry-mode","loopback","--passphrase","","--local-user",key+"!","--digest-algo","SHA256",
                 "--output",str(args.genesis_replica_signature),"--detach-sign",str(args.genesis_observation))
        boundary={"version":"2.0.0","purpose":"oci-post-adjudication-witness-succession","checkpoint":PIN,
                  "generation":2,"predecessorSuccessionHash":parent.succession_hash,
                  "adjudicationHash":args.decision_hash,"predecessorWitnessHash":args.expected_witness_hash,
                  "predecessorConflictHash":args.expected_conflict_hash,"predecessorTransportHash":args.transport_hash,
                  "adjudicatorPolicyHash":args.adjudicator_policy_hash,"selectedObservationHash":rows[-1][0],
                  "selectedHistoryHash":selected["historyHash"],"selectedRouteHash":selected["routeHash"],
                  "selectedPackageHash":selected["packageHash"],"selectedPublicationHash":selected["publicationHash"],
                  "selectedPolicyHash":selected["signingPolicyHash"],"genesisObservationHash":args.genesis_observation_hash,
                  "retiredReplicaKeys":[selected["replicaKey"]],"retiredReplicaIdentities":[list(row) for row in retired],
                  "inheritedExcludedKeys":sorted(excluded),"inheritedExcludedIdentities":[list(row) for row in inherited],
                  "authorityRef":"second-succession","scope":"fresh-read-only-witness"}
        self.sign_successor_boundary(args,boundary,panel,prefix="second-boundary")
        return close,args
    def deep_successor_fixture(self,depth):
        """Build a fresh routing-only succession for every requested generation."""
        import base64
        close,parent=self.recursive_successor_fixture()
        self.assertTrue(2<=depth<=close.MAX_SUCCESSION_DEPTH)
        # The first successor's preserved conflict is the same divergent
        # route throughout this fixture. Each new observation must be
        # authenticated by its own freshly admitted replica.
        root=parent.predecessor
        competing=core.parse_json((root.successor_transport/"conflict"/"observation.json").read_bytes())
        for generation in range(3,depth+1):
            prefix="deep-successor-%d"%generation
            close.create_successor_witness(parent,PIN)
            parent.successor_witness=parent.destination/"successor.sqlite"
            parent.successor_head_hash=parent.genesis_observation_hash
            selected=core.parse_json(parent.genesis_observation.read_bytes())
            event={**competing,"sequence":2,"previousWitnessHash":parent.genesis_observation_hash,
                   "replicaKey":selected["replicaKey"],"replicaRef":selected["replicaRef"],
                   "replicaPublicHash":selected["replicaPublicHash"]}
            inputs=SimpleNamespace(**{**vars(parent),"witness":parent.successor_witness,
                "expected_witness_hash":parent.successor_head_hash,"expected_succession_hash":parent.succession_hash,
                "replica_public":parent.genesis_replica_public,"observation":self.dir/(prefix+"-conflict.json"),
                "governance_proof":self.dir/(prefix+"-conflict-proof.json"),
                "replica_signature":self.dir/(prefix+"-conflict.sig")})
            inputs.package=parent.evidence_vault/"packages"/event["packageHash"]
            inputs.route=parent.evidence_vault/"routes"/(event["routeHash"]+".json")
            for field,name in (("package_hash","packageHash"),("route_hash","routeHash"),
                               ("root_epoch_hash","rootEpochHash"),("root_genesis_hash","rootGenesisHash"),
                               ("epoch_hash","epochHash"),("epoch_genesis_hash","epochGenesisHash"),
                               ("publication_hash","publicationHash"),("signing_policy_hash","signingPolicyHash"),
                               ("switch_hash","switchHash")):
                setattr(inputs,field,event[name])
            verified={};close.verify_route_bytes(inputs,PIN,inputs.route.read_bytes(),history_out=verified)
            self.sign_observation(inputs,event,verified)
            close.replica_observation(inputs,PIN,quarantine=True)
            parent.successor_conflict_hash=inputs.observation_hash
            parent.destination=self.dir/(prefix+"-predecessor-transport")
            result=close.export_successor_witness(parent,PIN)
            parent.successor_transport=parent.destination;parent.successor_transport_hash=result["transportHash"]
            rows,conflict,_=close.successor_snapshot(parent,PIN,parent.successor_witness)
            self.assertIsNotNone(conflict)
            child=SimpleNamespace(**{**vars(parent),"predecessor":parent,
                "expected_witness_hash":parent.successor_head_hash,
                "expected_conflict_hash":parent.successor_conflict_hash,
                "transport":parent.successor_transport,"transport_hash":parent.successor_transport_hash,
                "decision":self.dir/(prefix+"-decision.json"),"mandate_ref":prefix+"-mandate"})
            facts,_,_=close.adjudication_facts(child,PIN,rows,conflict,self.dir)
            self.assertEqual(facts["classification"],"routing-only")
            inherited,excluded=close.successor_exclusions(parent.successor_witness,PIN,parent.succession_hash)
            panel=self.independent_replica_panel(child,prefix=prefix+"-panel")
            decision={"version":"2.0.0","purpose":"oci-successor-conflict-adjudication","checkpoint":PIN,
                      "witnessHash":child.expected_witness_hash,"conflictHash":child.expected_conflict_hash,
                      "witnessTransportHash":child.transport_hash,"predecessorSuccessionHash":parent.succession_hash,
                      "adjudicatorPolicyHash":child.adjudicator_policy_hash,"mandateRef":child.mandate_ref,
                      "incidentRef":prefix+"-incident","authorityRef":prefix+"-minute",**facts,
                      "inheritedExcludedKeys":sorted(excluded),"selectedObservationHash":rows[-1][0],
                      "replicaDisposition":"invalidate-all-prior-admissions","scope":"historical-selection-only"}
            self.sign_replica_adjudication(child,decision,panel,prefix=prefix+"-decision")
            home=self.dir/(prefix+"-replica-home");home.mkdir(mode=0o700)
            self.addCleanup(lambda h=home:subprocess.run(["gpgconf","--homedir",str(h),"--kill","all"],capture_output=True))
            self.gpg(home,"--pinentry-mode","loopback","--passphrase","","--quick-generate-key",
                     prefix+"@example.invalid","rsa2048","sign","1d")
            key=next(line.split(":")[9] for line in self.gpg(home,"--with-colons","--list-keys").decode().splitlines() if line.startswith("fpr:"))
            self.homes={**self.homes,key:home}
            child.genesis_replica_public=self.dir/(prefix+"-replica.gpg")
            child.genesis_replica_public.write_bytes(self.gpg(home,"--export",key))
            genesis={**selected,"sequence":1,"previousWitnessHash":"0"*64,"replicaKey":key,
                     "replicaRef":prefix,"replicaPublicHash":core.sha(child.genesis_replica_public.read_bytes())}
            child.genesis_observation=self.dir/(prefix+"-genesis.json")
            child.genesis_observation.write_bytes(core.json_bytes(genesis))
            child.genesis_observation_hash=core.sha(child.genesis_observation.read_bytes())
            encoded=core.parse_json(rows[-1][3])
            proof=core.parse_json(base64.b64decode(encoded[0]))
            signatures=self.sign_convergence_bytes(child.genesis_observation,self.keys[9:11],prefix+"-governance")
            child.genesis_governance_proof=self.dir/(prefix+"-governance.json")
            child.genesis_governance_proof.write_bytes(core.json_bytes(proof[:2]+[base64.b64encode(path.read_bytes()).decode("ascii") for path in signatures]))
            child.genesis_replica_signature=self.dir/(prefix+"-replica.sig")
            self.gpg(home,"--pinentry-mode","loopback","--passphrase","","--local-user",key+"!","--digest-algo","SHA256",
                     "--output",str(child.genesis_replica_signature),"--detach-sign",str(child.genesis_observation))
            retired=close.signatures.public_identities(core,base64.b64decode(encoded[1]))
            boundary={"version":"2.0.0","purpose":"oci-post-adjudication-witness-succession","checkpoint":PIN,
                      "generation":generation,"predecessorSuccessionHash":parent.succession_hash,
                      "adjudicationHash":child.decision_hash,"predecessorWitnessHash":child.expected_witness_hash,
                      "predecessorConflictHash":child.expected_conflict_hash,"predecessorTransportHash":child.transport_hash,
                      "adjudicatorPolicyHash":child.adjudicator_policy_hash,"selectedObservationHash":rows[-1][0],
                      "selectedHistoryHash":selected["historyHash"],"selectedRouteHash":selected["routeHash"],
                      "selectedPackageHash":selected["packageHash"],"selectedPublicationHash":selected["publicationHash"],
                      "selectedPolicyHash":selected["signingPolicyHash"],"genesisObservationHash":child.genesis_observation_hash,
                      "retiredReplicaKeys":[selected["replicaKey"]],"retiredReplicaIdentities":[list(row) for row in retired],
                      "inheritedExcludedKeys":sorted(excluded),"inheritedExcludedIdentities":[list(row) for row in inherited],
                      "authorityRef":prefix+"-boundary","scope":"fresh-read-only-witness"}
            child.succession=self.dir/(prefix+"-succession.json")
            child.destination=self.dir/(prefix+"-dossier")
            self.sign_successor_boundary(child,boundary,panel,prefix=prefix+"-boundary")
            self.assertEqual(close.succession_depth(child),generation)
            parent=child
        return close,parent

    def recursive_manifest(self,args,mode):
        def rel(path):return str(path.relative_to(self.dir))
        nodes=[];current=args
        while current is not None:nodes.append(current);current=getattr(current,"predecessor",None)
        nodes.reverse();stages=[]
        for i,node in enumerate(nodes):
            stage={name:rel(getattr(node,name)) for name in (
                "decision","adjudicator_policy","adjudicator_public_keys","succession","genesis_observation",
                "genesis_governance_proof","genesis_replica_public","genesis_replica_signature")}
            stage.update({name:getattr(node,name) for name in ("decision_hash","adjudicator_policy_hash",
                         "succession_hash","genesis_observation_hash","mandate_ref")})
            for name in ("adjudicator_signature","succession_signature"):
                stage[name]=[rel(path) for path in getattr(node,name)]
            if i<len(nodes)-1 or mode in ("export","replay"):
                for name in ("successor_head_hash","successor_conflict_hash"):stage[name]=getattr(node,name)
            if i<len(nodes)-1 or mode=="replay":
                stage.update(successor_transport=rel(node.successor_transport),successor_transport_hash=node.successor_transport_hash)
            stages.append(stage)
        root=nodes[0]
        manifest={"version":"1.0.0","purpose":"oci-recursive-witness-chain","checkpoint":PIN,
                  "transport":rel(root.transport),"transport_hash":root.transport_hash,
                  "expected_witness_hash":root.expected_witness_hash,"expected_conflict_hash":root.expected_conflict_hash,
                  "stages":stages}
        path=self.dir/"recursive-chain.json";path.write_bytes(core.json_bytes(manifest))
        return SimpleNamespace(chain=path,chain_hash=core.sha(path.read_bytes()),destination=args.destination,
                               evidence_vault=args.evidence_vault,
                               successor_witness=getattr(args,"successor_witness",None))
    def test_recursive_successor_creation_and_transport(self):
        close,args=self.recursive_successor_fixture()
        prior=args.predecessor.successor_witness.read_bytes()
        result=close.recursive_chain_operation(self.recursive_manifest(args,"create"),PIN,"create")
        self.assertEqual(result["successorGeneration"],2)
        self.assertFalse(result["writeAuthorityGranted"])
        args.successor_witness=args.destination/"successor.sqlite"
        args.successor_head_hash=args.genesis_observation_hash;args.successor_conflict_hash="0"*64
        args.destination=self.dir/"recursive-transport"
        result=close.recursive_chain_operation(self.recursive_manifest(args,"export"),PIN,"export")
        args.successor_transport=args.destination;args.successor_transport_hash=result["transportHash"]
        args.destination=self.dir/"recursive-replay.sqlite"
        args.successor_witness.unlink()
        self.assertTrue(close.recursive_chain_operation(self.recursive_manifest(args,"replay"),PIN,"replay")["historicalProofsReverified"])
        self.assertEqual(args.predecessor.successor_witness.read_bytes(),prior)
        _,excluded=close.successor_exclusions(args.destination,PIN,args.succession_hash)
        self.assertIn(self.keys[15],excluded);self.assertIn(self.keys[16],excluded)
    def test_recursive_successor_original_replica_refused(self):
        close,args=self.recursive_successor_fixture(reuse_old_replica=True)
        with self.assertRaises(ValueError):close.create_successor_witness(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_recursive_manifest_wrong_pin_and_path_escape_refused(self):
        close,args=self.recursive_successor_fixture()
        command=self.recursive_manifest(args,"create")
        valid=command.chain_hash;command.chain_hash="d"*64
        with self.assertRaises(ValueError):close.load_recursive_chain(command,PIN,"create")
        command.chain_hash=valid
        manifest=core.parse_json(command.chain.read_bytes())
        manifest["stages"][1]["decision"]="../second-decision.json"
        command.chain.write_bytes(core.json_bytes(manifest));command.chain_hash=core.sha(command.chain.read_bytes())
        with self.assertRaises(ValueError):close.load_recursive_chain(command,PIN,"create")
        self.assertFalse(command.destination.exists())
    def test_recursive_depth_and_cycle_refused(self):
        close=self.closeout_module();root=SimpleNamespace();parent=root
        for _ in range(close.MAX_SUCCESSION_DEPTH-1):parent=SimpleNamespace(predecessor=parent)
        self.assertEqual(close.succession_depth(parent),close.MAX_SUCCESSION_DEPTH)
        with self.assertRaises(ValueError):close.succession_depth(SimpleNamespace(predecessor=parent))
        root.predecessor=root
        with self.assertRaises(ValueError):close.succession_depth(root)
    def constitutional_conflict_fixture(self,recursive=False):
        import base64,shutil
        parent=None
        if recursive:
            if recursive>=2:
                close,parent=self.deep_successor_fixture(recursive)
                event=core.parse_json(parent.genesis_observation.read_bytes())
            else:
                self.assertEqual(recursive,1)
                close,parent,_,_,event=self.successor_witness_fixture()
            close.create_successor_witness(parent,PIN)
            parent.successor_witness=parent.destination/"successor.sqlite"
            args=SimpleNamespace(**{**vars(parent),"witness":parent.successor_witness,
                "expected_witness_hash":parent.genesis_observation_hash,"expected_succession_hash":parent.succession_hash,
                "replica_public":parent.genesis_replica_public,"observation":self.dir/"recursive-constitution-observation.json",
                "governance_proof":self.dir/"recursive-constitution-proof.json","replica_signature":self.dir/"recursive-constitution-replica.sig"})
            args.package=args.evidence_vault/"packages"/event["packageHash"];args.package_hash=event["packageHash"]
            args.route=args.evidence_vault/"routes"/(event["routeHash"]+".json");args.route_hash=event["routeHash"]
            for field,name in (("root_epoch_hash","rootEpochHash"),("root_genesis_hash","rootGenesisHash"),("epoch_hash","epochHash"),
                               ("epoch_genesis_hash","epochGenesisHash"),("publication_hash","publicationHash"),
                               ("signing_policy_hash","signingPolicyHash"),("switch_hash","switchHash")):
                setattr(args,field,event[name])
        else:close,args,event,verified=self.replica_observation_fixture()
        original_package=args.package;original_route=core.parse_json(args.route.read_bytes())
        # Strict predecessor reserves keys[12:15] for recovery.
        branch_role=SimpleNamespace()
        branch_group=self.independent_replica_panel(branch_role,prefix="divergent-governance")
        self.homes={**self.homes,**dict(branch_group)}
        branch_keys=[key for key,_ in branch_group]
        policy=branch_role.adjudicator_policy;policy_hash=branch_role.adjudicator_policy_hash
        genesis=core.parse_json((original_package/"epoch"/"0001"/"publication.json").read_bytes())
        for i,side in enumerate(("left","right"),1):
            package=self.dir/("constitutional-"+side);shutil.copytree(original_package,package)
            epoch,state=close.verify_epoch_package(original_package,PIN,args.package_hash if i==1 else original_route["packageHash"],
                                                    self.dir/("constitution-source-"+side))
            store=epoch.destination/"epoch.sqlite"
            record={**genesis,"version":"3.0.0","sequence":2,"previousPublicationHash":epoch.epoch_genesis_hash,
                    "previousSigningPolicyHash":genesis["signingPolicyHash"],"signingPolicyHash":policy_hash,
                    "authorityRef":"constitution-"+side}
            folder,digest=self.epoch_signed_event(SimpleNamespace(epoch_genesis=original_package/"epoch"/"0001"),
                record,"constitution-event-"+side,[("current",policy,branch_keys[:2]),
                ("previous",original_package/"epoch"/"0001"/"current"/"policy.json",self.keys[9:11])])
            (folder/"current"/"public.gpg").write_bytes(branch_role.adjudicator_public_keys.read_bytes())
            q.transport_event(folder,digest,PIN,store,epoch.epoch_genesis_hash)
            shutil.rmtree(package/"epoch")
            export=SimpleNamespace(publication_store=store,convergence_hash=epoch.convergence_hash,
                  epoch_genesis_hash=epoch.epoch_genesis_hash,epoch_final_publication_hash=digest,
                  epoch_final_policy_hash=policy_hash,destination=package/"epoch")
            index_hash=q.export_epoch(export,PIN)
            package_index=core.parse_json((package/"package.json").read_bytes())
            package_index["pins"].update(epoch_index_hash=index_hash,epoch_final_publication_hash=digest,epoch_final_policy_hash=policy_hash)
            (package/"package.json").write_bytes(core.json_bytes(package_index))
            args.package=package;args.package_hash=core.sha((package/"package.json").read_bytes())
            args.publication_hash=digest;args.signing_policy_hash=policy_hash
            route={**original_route,"packageHash":args.package_hash,"terminalPublicationHash":digest,"terminalPolicyHash":policy_hash}
            args.route=self.dir/("constitutional-route-"+side+".json");args.route.write_bytes(core.json_bytes(route))
            args.route_hash=core.sha(args.route.read_bytes())
            verified={};close.verify_route_bytes(args,PIN,args.route.read_bytes(),history_out=verified)
            event.update(sequence=i+(1 if recursive else 0),previousWitnessHash=args.expected_witness_hash,packageHash=args.package_hash,
                         routeHash=args.route_hash,publicationHash=digest,signingPolicyHash=policy_hash,
                         historyHash=core.sha(core.json_bytes(verified["history"])))
            self.sign_observation(args,event,verified,branch_keys[:2]);self.witness_vault(args)
            close.replica_observation(args,PIN,quarantine=i==2)
            if i==1:args.expected_witness_hash=args.observation_hash
        args.expected_conflict_hash=args.observation_hash;args.destination=self.dir/"constitutional-transport"
        if parent is None:
            result=close.export_replica_witness(args,PIN)
            rows,conflict=close.witness_snapshot(args,PIN);inherited=();excluded=set()
        else:
            parent.successor_head_hash=args.expected_witness_hash;parent.successor_conflict_hash=args.expected_conflict_hash
            parent.destination=args.destination
            result=close.export_successor_witness(parent,PIN)
            parent.successor_transport=parent.destination;parent.successor_transport_hash=result["transportHash"]
            rows,conflict,_=close.successor_snapshot(parent,PIN,parent.successor_witness)
            inherited,excluded=close.successor_exclusions(parent.successor_witness,PIN,parent.succession_hash)
            args.predecessor=parent
        args.transport=args.destination;args.transport_hash=result["transportHash"]
        args.destination=self.dir/"constitutional-dossier";args.mandate_ref="constitution-mandate"
        facts,identities,blocked=close.adjudication_facts(args,PIN,rows,conflict,self.dir)
        identities=close.signatures.merge_identities(core,identities,inherited);blocked.update(excluded)
        self.assertEqual(facts["classification"],"constitutional-divergence")
        panel=self.independent_replica_panel(args,prefix="constitution-panel")
        decision={"version":"1.0.0","purpose":"oci-replica-conflict-adjudication","checkpoint":PIN,
                  "witnessHash":args.expected_witness_hash,"conflictHash":args.expected_conflict_hash,
                  "witnessTransportHash":args.transport_hash,"adjudicatorPolicyHash":args.adjudicator_policy_hash,
                  "mandateRef":args.mandate_ref,"incidentRef":"constitution-incident","authorityRef":"constitution-minute",
                  **facts,"selectedObservationHash":args.expected_witness_hash,
                  "replicaDisposition":"invalidate-all-prior-admissions","scope":"historical-selection-only"}
        if parent is not None:
            decision.update(version="2.0.0",purpose="oci-successor-conflict-adjudication",
                            predecessorSuccessionHash=parent.succession_hash,inheritedExcludedKeys=sorted(excluded))
        args.decision=self.dir/"constitution-decision.json";self.sign_replica_adjudication(args,decision,panel,prefix="constitutional-decision")
        identities=close.signatures.merge_identities(core,identities,close.signatures.public_identities(core,args.adjudicator_public_keys.read_bytes()))
        blocked.update(key for key,_ in panel);blocked.update(owner for owner,_,_ in identities)
        incoming_args=SimpleNamespace();incoming=self.independent_replica_panel(incoming_args,prefix="incoming-constitution")
        args.incoming_policy=incoming_args.adjudicator_policy;args.incoming_policy_hash=incoming_args.adjudicator_policy_hash
        args.incoming_public_keys=incoming_args.adjudicator_public_keys
        registries=[];grants=[];selected=None
        for i,(side,row) in enumerate((("left",rows[-1]),("right",conflict)),1):
            details={};descriptor,_,_,_=close.adjudication_branch(args,PIN,row,self.dir,details)
            grant="%064x"%i;grants.append(grant)
            registry={"version":"1.0.0","purpose":"oci-release-revocation-checkpoint","checkpoint":PIN,
                      "publicationHash":descriptor["publicationHash"],"signingPolicyHash":descriptor["signingPolicyHash"],
                      "sequence":1,"previousCheckpointHash":"0"*64,"grants":[grant],"revoked":[]}
            path=self.dir/("constitution-registry-"+side+".json");path.write_bytes(core.json_bytes(registry))
            digest=core.sha(path.read_bytes());setattr(args,side+"_registry",path);setattr(args,side+"_registry_hash",digest)
            files=core.parse_json(details["evidence"])
            proof=[files["current/policy.json"],files["current/public.gpg"]]
            proof.extend(base64.b64encode(p.read_bytes()).decode("ascii") for p in self.sign_convergence_bytes(path,branch_keys[:2],side+"-constitution-reg"))
            proof_path=self.dir/("constitution-registry-proof-"+side+".json");proof_path.write_bytes(core.json_bytes(proof))
            setattr(args,side+"_registry_proof",proof_path)
            registries.append({"observationHash":descriptor["observationHash"],"registryHash":digest})
            if side=="left":selected=core.parse_json(details["publication"])
        charter={"version":"1.0.0","purpose":"oci-witness-constitutional-reconvergence","checkpoint":PIN,
                 "adjudicationHash":args.decision_hash,"witnessTransportHash":args.transport_hash,
                 "commonHistoryHash":facts["commonHistoryHash"],"branches":facts["branches"],
                 "selectedObservationHash":args.expected_witness_hash,"selectedPublicationHash":facts["branches"][0]["publicationHash"],
                 "selectedCustodyHead":selected["custodyHead"],"selectedHistoryHash":selected["historyHash"],"selectedResolutionHash":selected["resolutionHash"],
                 "registryCheckpoints":registries,"invalidatedGrantHashes":grants,"excludedPriorKeys":sorted(blocked),
                 "excludedPriorIdentities":[list(row) for row in identities],"incomingPolicyHash":args.incoming_policy_hash,
                 "mandatesDisposition":"invalidate-all-prior","releasesDisposition":"invalidate-all-prior",
                 "exercisesDisposition":"invalidate-all-prior","replicasDisposition":"invalidate-all-prior",
                 "obligationsReviewRef":"obligation-review","authorityRef":"new-constitution","scope":"new-constitution-candidate-only"}
        args.charter=self.dir/"constitution-charter.json";self.sign_constitution_charter(args,charter,panel,incoming)
        return close,args,charter,panel,incoming
    def sign_constitution_charter(self,args,charter,panel,incoming):
        args.charter.write_bytes(core.json_bytes(charter));args.charter_hash=core.sha(args.charter.read_bytes())
        for name,group in (("panel",panel),("incoming",incoming)):
            paths=[]
            for i,(key,home) in enumerate(group[:2]):
                path=self.dir/("charter-"+name+"-%d.sig"%i);path.unlink(missing_ok=True)
                self.gpg(home,"--pinentry-mode","loopback","--passphrase","","--local-user",key+"!","--digest-algo","SHA256",
                    "--output",str(path),"--detach-sign",str(args.charter));paths.append(path)
            setattr(args,"charter_"+name+"_signature",paths)
    def test_constitutional_reconvergence_preserves_both_branches(self):
        close,args,_,_,_=self.constitutional_conflict_fixture()
        before=args.witness.read_bytes()
        result=close.constitutional_reconvergence(args,PIN)
        self.assertTrue(result["bothHistoriesPreserved"])
        self.assertEqual(result["knownGrantInvalidationCount"],2)
        self.assertFalse(result["newEpochCreated"]);self.assertFalse(result["writeAuthorityGranted"])
        self.assertEqual(args.witness.read_bytes(),before)
    def test_constitutional_reconvergence_omitted_grant_refused(self):
        close,args,charter,panel,incoming=self.constitutional_conflict_fixture()
        charter["invalidatedGrantHashes"]=charter["invalidatedGrantHashes"][:1]
        self.sign_constitution_charter(args,charter,panel,incoming)
        with self.assertRaises(ValueError):close.constitutional_reconvergence(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_constitutional_reconvergence_missing_incoming_quorum_refused(self):
        close,args,_,_,_=self.constitutional_conflict_fixture()
        args.charter_incoming_signature=args.charter_incoming_signature[:1]
        with self.assertRaises(ValueError):close.constitutional_reconvergence(args,PIN)
        self.assertFalse(args.destination.exists())
    def reconverged_epoch_fixture(self,bundle=None,recursive=False):
        import base64
        close,args,charter,panel,incoming=self.constitutional_conflict_fixture(recursive=recursive)
        if recursive:rows,conflict,_=close.successor_snapshot(args.predecessor,PIN,args.witness)
        else:rows,conflict=close.witness_snapshot(args,PIN)
        details={};close.adjudication_branch(args,PIN,rows[-1],self.dir,details)
        prior=core.parse_json(details["publication"]);files=core.parse_json(details["evidence"])
        args.epoch_genesis=self.dir/"reconverged-genesis";args.epoch_genesis.mkdir()
        history=args.epoch_genesis/"history";history.mkdir();current=args.epoch_genesis/"current";current.mkdir()
        for name,value in files.items():
            if name.startswith("history/"):(args.epoch_genesis/name).write_bytes(base64.b64decode(value))
        old=core.parse_json((history/(prior["custodyHead"]+".json")).read_bytes())
        fresh=[]
        for i in range(3):
            home=self.dir/("reconverged-recovery-%d"%i);home.mkdir(mode=0o700)
            self.addCleanup(lambda h=home:subprocess.run(["gpgconf","--homedir",str(h),"--kill","all"],capture_output=True))
            self.gpg(home,"--pinentry-mode","loopback","--passphrase","","--quick-generate-key",
                     "reconverged%d@example.invalid"%i,"rsa2048","encr","1d")
            key=next(line.split(":")[9] for line in self.gpg(home,"--with-colons","--list-keys").decode().splitlines() if line.startswith("fpr:"))
            fresh.append((key,home))
        public=base64.b64decode(old["recoveryPublicKeys"])+b"".join(self.gpg(home,"--export",key) for key,home in fresh)
        catalog_hash=core.sha(b"synthetic-new-catalog-commitment")
        if bundle is not None:
            public_home=self.dir/"reconverged-archive-public";public_home.mkdir(mode=0o700)
            self.addCleanup(lambda:subprocess.run(["gpgconf","--homedir",str(public_home),"--kill","all"],capture_output=True))
            public_file=self.dir/"reconverged-archive-public.gpg"
            public_file.write_bytes(b"".join(self.gpg(home,"--export",key) for key,home in fresh))
            self.gpg(public_home,"--import",str(public_file))
            args.archive=self.dir/"reconverged-archive";args.recovery_home=[home for key,home in sorted(fresh)]
            q.create(SimpleNamespace(recipient=sorted(key for key,_ in fresh),bundle=bundle,checkpoint=self.checkpoint,
                destination=args.archive,gpg_home=public_home),PIN)
            catalog_hash=core.sha((args.archive/"catalog.json").read_bytes())
            bundle.unlink()
        record={**old,"generation":old["generation"]+1,"previousRecordHash":prior["custodyHead"],
                "catalogHash":catalog_hash,"keys":sorted(key for key,_ in fresh),
                "retiredKeys":sorted(set(old["keys"])|set(old["retiredKeys"])),"change":"full_rotation",
                "authorityRef":"new-recovery-custody","recoveryPublicKeys":base64.b64encode(public).decode("ascii")}
        raw=core.json_bytes(record);head=core.sha(raw);(history/(head+".json")).write_bytes(raw)
        ids=close.signatures.merge_identities(core,charter["excludedPriorIdentities"],
            close.signatures.public_identities(core,args.incoming_public_keys.read_bytes()),close.signatures.recovery_identities(core,record))
        boundary={"version":"2.0.0","purpose":close.journal.STAGED_EPOCH_PURPOSE,"checkpoint":PIN,
                  "reconvergenceHash":args.charter_hash,"newSigningPolicyHash":args.incoming_policy_hash,
                  "custodyHead":head,"historyHash":q.history_commitment([p.stem for p in history.iterdir()]),"resolutionHash":None,
                  "retiredSigningKeys":charter["excludedPriorKeys"],"retiredRecoveryKeys":record["retiredKeys"],
                  "keyIdentities":[list(row) for row in ids],"mandatesDisposition":"invalidate-all-prior",
                  "releaseDisposition":"invalidate-all-prior","exerciseDisposition":"invalidate-all-prior",
                  "replicaDisposition":"invalidate-all-prior","authorityRef":"reconverged-epoch-minute","scope":"staged-genesis-only"}
        args.epoch_boundary=self.dir/"reconverged-boundary.json"
        self.sign_reconverged_boundary(args,boundary,panel,incoming)
        return close,args,boundary,panel,incoming
    def sign_reconverged_boundary(self,args,boundary,panel,incoming):
        args.epoch_boundary.write_bytes(core.json_bytes(boundary));args.epoch_boundary_hash=core.sha(args.epoch_boundary.read_bytes())
        def sign(path,group,prefix):
            paths=[]
            for i,(key,home) in enumerate(group[:2]):
                target=self.dir/("%s-%d.sig"%(prefix,i));target.unlink(missing_ok=True)
                self.gpg(home,"--pinentry-mode","loopback","--passphrase","","--local-user",key+"!","--digest-algo","SHA256",
                         "--output",str(target),"--detach-sign",str(path));paths.append(target)
            return paths
        args.epoch_panel_signature=sign(args.epoch_boundary,panel,"epoch-panel")
        args.epoch_incoming_signature=sign(args.epoch_boundary,incoming,"epoch-incoming")
        current=args.epoch_genesis/"current"
        (current/"policy.json").write_bytes(args.incoming_policy.read_bytes())
        (current/"public.gpg").write_bytes(args.incoming_public_keys.read_bytes())
        publication={"version":"2.0.0","purpose":"oci-custody-publication","checkpoint":PIN,
                     "signingPolicyHash":args.incoming_policy_hash,"custodyHead":boundary["custodyHead"],
                     "historyHash":boundary["historyHash"],"resolutionHash":boundary["resolutionHash"],
                     "authorityRef":q.custody_publication.EPOCH_MARKER+args.epoch_boundary_hash,
                     "sequence":1,"previousPublicationHash":"0"*64}
        path=args.epoch_genesis/"publication.json";path.write_bytes(core.json_bytes(publication));args.epoch_genesis_hash=core.sha(path.read_bytes())
        for i,sig in enumerate(sign(path,incoming,"reconverged-genesis"),1):
            (current/("signature-%d.sig"%i)).write_bytes(sig.read_bytes())
    def test_reconverged_epoch_genesis_is_fenced(self):
        import sqlite3
        close,args,boundary,_,_=self.reconverged_epoch_fixture()
        result=close.create_reconverged_epoch(args,PIN)
        self.assertTrue(result["localGenesisFenceVerified"]);self.assertFalse(result["writeAuthorityGranted"])
        store=args.destination/"epoch.sqlite"
        state=close.journal.inspect(core,store,args.epoch_genesis_hash,PIN,args.incoming_policy_hash,q.history_commitment)
        self.assertEqual(state["sequence"],1)
        self.assertTrue(set(boundary["retiredSigningKeys"]).issubset(state["epochKeys"]["retired"]))
        with self.assertRaises(ValueError):close.journal.inspect_operational(core,store,args.epoch_genesis_hash,PIN,args.incoming_policy_hash,q.history_commitment)
        with sqlite3.connect(store) as conn:
            with self.assertRaises(sqlite3.Error):
                conn.execute("INSERT INTO publications SELECT 2,'forbidden',raw,inventory FROM publications WHERE sequence=1")
    def test_reconverged_epoch_retirement_omission_refused(self):
        close,args,boundary,panel,incoming=self.reconverged_epoch_fixture()
        boundary["retiredSigningKeys"]=boundary["retiredSigningKeys"][1:]
        self.sign_reconverged_boundary(args,boundary,panel,incoming)
        with self.assertRaises(ValueError):close.create_reconverged_epoch(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_reconverged_epoch_missing_incoming_boundary_quorum_refused(self):
        close,args,_,_,_=self.reconverged_epoch_fixture();args.epoch_incoming_signature=args.epoch_incoming_signature[:1]
        with self.assertRaises(ValueError):close.create_reconverged_epoch(args,PIN)
        self.assertFalse(args.destination.exists())
    def reconverged_archive_fixture(self,recursive=False):
        import base64
        from unittest.mock import patch
        payload=b"synthetic reconverged disconnected archive"
        manifest={"version":"1.0.0","institutionId":"fictional","workbookId":"workbook",
                  "entries":[{"path":"readme.txt","kind":"readme","byteLength":len(payload),"sha256":core.sha(payload)}]}
        packed=["1.0.0","manifest","1.0.0","fictional","workbook",[["readme.txt","readme",len(payload),core.sha(payload)]]]
        checkpoint={**PIN,"manifestHash":core.sha(json.dumps(packed,separators=(",",":")).encode())}
        patcher=patch.dict(globals(),{"PIN":checkpoint});patcher.start();self.addCleanup(patcher.stop)
        self.p["checkpoint"]=checkpoint;self.r["checkpoint"]=checkpoint;self.save()
        bundle=self.dir/"reconverged-bundle.json"
        bundle.write_bytes(core.json_bytes({"manifest":manifest,"payloads":[{"path":"readme.txt",
                    "base64":base64.b64encode(payload).decode("ascii")}]}))
        close,args,_,panel,incoming=self.reconverged_epoch_fixture(bundle=bundle,recursive=recursive)
        args.exercise_id=core.sha(b"independent-synthetic-exercise-id");args.exercise_ref="offline-exercise-1"
        args.destination=self.dir/"recovery-exercise"
        return close,args,panel,incoming
    def reviewed_recovery_fixture(self,recursive=False):
        close,args,panel,incoming=self.reconverged_archive_fixture(recursive=recursive)
        result=close.reconverged_recovery_exercise(args,PIN)
        self.assertEqual(result["verifiedPairCount"],3);self.assertTrue(result["actualDecryptionVerified"])
        self.assertFalse(result["dualQuorumReviewVerified"]);self.assertFalse(result["writeAuthorityGranted"])
        args.exercise_report=args.destination/"exercise.json";args.exercise_report_hash=result["exerciseHash"]
        for role,group in (("panel",panel),("incoming",incoming)):
            paths=[]
            for i,(key,home) in enumerate(group[:2]):
                path=self.dir/("exercise-review-%s-%d.sig"%(role,i))
                self.gpg(home,"--pinentry-mode","loopback","--passphrase","","--local-user",key+"!","--digest-algo","SHA256",
                         "--output",str(path),"--detach-sign",str(args.exercise_report));paths.append(path)
            setattr(args,"exercise_"+role+"_signature",paths)
        args.destination=self.dir/"reviewed-recovery-exercise"
        reviewed=close.reconverged_recovery_exercise(args,PIN,review=True)
        self.assertTrue(reviewed["dualQuorumReviewVerified"])
        self.assertEqual(reviewed["exerciseHash"],result["exerciseHash"])
        self.assertFalse(reviewed["independentHumanCustodyVerified"])
        self.assertFalse(reviewed["externalAuthorityActivated"])
        return close,args,reviewed
    def test_reconverged_actual_archive_exercise_and_dual_review(self):
        self.reviewed_recovery_fixture()
    def test_portable_reconverged_recovery_after_source_loss(self):
        import shutil
        close,args,reviewed=self.reviewed_recovery_fixture()
        args.destination=self.dir/"portable-recovery"
        result=close.export_reconverged_recovery(args,PIN)
        package=args.destination
        pins=self.dir/"independent-pins.json";pins.write_bytes(core.json_bytes(close.recovery_package_pins(args)))
        self.assertEqual(result["pinsHash"],core.sha(pins.read_bytes()))
        # Only referenced proof material and ciphertexts survive; no sender
        # SQLite or success receipt is required or present in the transport.
        self.assertFalse(any((p.name.endswith(".sqlite") and p.name!="prior.sqlite") or p.name=="receipt.json" for p in package.rglob("*")))
        for path in (args.transport,args.evidence_vault,args.epoch_genesis,args.archive):
            shutil.rmtree(path)
        args.witness.unlink()
        replay=SimpleNamespace(recovery_package=package,recovery_package_hash=result["packageHash"],
            expected_pins=pins,expected_pins_hash=result["pinsHash"],recovery_home=args.recovery_home,
            destination=self.dir/"portable-recovery-replayed")
        receipt=close.replay_reconverged_recovery(replay,PIN)
        self.assertTrue(receipt["portableRecoveryReplayVerified"])
        self.assertEqual(receipt["exerciseHash"],reviewed["exerciseHash"])
        self.assertFalse(receipt["writeAuthorityGranted"])
        # An attacker can recompute a package hash but cannot substitute the
        # independent trust anchors, even before any GnuPG work.
        manifest=package/"package.json";index=core.parse_json(manifest.read_bytes())
        index["pins"]["exercise_report_hash"]="d"*64
        manifest.write_bytes(core.json_bytes(index));replay.recovery_package_hash=core.sha(manifest.read_bytes())
        replay.destination=self.dir/"forged-portable-recovery"
        with self.assertRaises(ValueError):close.replay_reconverged_recovery(replay,PIN)
        self.assertFalse(replay.destination.exists())
    def test_portable_recursive_reconverged_recovery(self):
        close,args,_=self.reviewed_recovery_fixture(recursive=True)
        pins=close.recovery_package_pins(args,PIN)
        args.destination=self.dir/"recursive-portable-recovery"
        result=close.export_reconverged_recovery(args,PIN)
        self.assertEqual(result["predecessorGenerationCount"],1)
        self.assertFalse(result["rootAdjudicationOnly"])
        pinfile=self.dir/"recursive-independent-pins.json";pinfile.write_bytes(core.json_bytes(pins))
        replay=SimpleNamespace(recovery_package=args.destination,recovery_package_hash=result["packageHash"],
            expected_pins=pinfile,expected_pins_hash=core.sha(pinfile.read_bytes()),recovery_home=args.recovery_home,
            destination=self.dir/"recursive-recovered")
        receipt=close.replay_reconverged_recovery(replay,PIN)
        self.assertTrue(receipt["portableRecoveryReplayVerified"])
        self.assertEqual(receipt["predecessorGenerationCount"],1)
        self.assertFalse(receipt["writeAuthorityGranted"])
        chain=core.parse_json((args.destination/"chain.json").read_bytes())
        self.assertEqual(len(chain["stages"]),1)
        wrong=core.parse_json(pinfile.read_bytes());wrong["predecessor_chain_hash"]="d"*64
        pinfile.write_bytes(core.json_bytes(wrong));replay.expected_pins_hash=core.sha(pinfile.read_bytes())
        replay.destination=self.dir/"wrong-chain-recovery"
        with self.assertRaises(ValueError):close.replay_reconverged_recovery(replay,PIN)
        self.assertFalse(replay.destination.exists())
    def test_portable_two_predecessor_recovery_after_source_loss(self):
        import shutil
        close,args,reviewed=self.reviewed_recovery_fixture(recursive=2)
        pins=close.recovery_package_pins(args,PIN)
        args.destination=self.dir/"two-predecessor-portable-recovery"
        result=close.export_reconverged_recovery(args,PIN)
        package=args.destination
        self.assertEqual(result["predecessorGenerationCount"],2)
        self.assertFalse(result["rootAdjudicationOnly"])
        chain=core.parse_json((package/"chain.json").read_bytes())
        self.assertEqual(len(chain["stages"]),2)
        self.assertNotEqual(chain["stages"][0]["succession_hash"],chain["stages"][1]["succession_hash"])
        self.assertFalse(any((p.name.endswith(".sqlite") and p.name!="prior.sqlite") or p.name=="receipt.json" for p in package.rglob("*")))
        pinfile=self.dir/"two-predecessor-independent-pins.json"
        pinfile.write_bytes(core.json_bytes(pins))
        self.assertEqual(core.sha(pinfile.read_bytes()),result["pinsHash"])
        # Lose the original witness journals, root and successor transports,
        # content-addressed vault, original encrypted archive and genesis.
        # Only the exported proof package, independent pins and recovery
        # key homes are used by the receiving-side replay.
        node=args.predecessor
        transports=set();stores=set()
        while node is not None:
            transports.add(node.transport);transports.add(node.successor_transport)
            stores.add(node.successor_witness)
            node=getattr(node,"predecessor",None)
        for path in transports|{args.evidence_vault,args.epoch_genesis,args.archive}:
            shutil.rmtree(path)
        for path in stores:path.unlink()
        replay=SimpleNamespace(recovery_package=package,recovery_package_hash=result["packageHash"],
            expected_pins=pinfile,expected_pins_hash=result["pinsHash"],recovery_home=args.recovery_home,
            destination=self.dir/"two-predecessor-recovered")
        receipt=close.replay_reconverged_recovery(replay,PIN)
        self.assertTrue(receipt["portableRecoveryReplayVerified"])
        self.assertEqual(receipt["predecessorGenerationCount"],2)
        self.assertEqual(receipt["exerciseHash"],reviewed["exerciseHash"])
        self.assertFalse(receipt["writeAuthorityGranted"])
        # Rehashing a changed manifest cannot replace the independently
        # retained chain commitment.
        wrong=core.parse_json(pinfile.read_bytes())
        wrong["predecessor_chain_hash"]="d"*64
        pinfile.write_bytes(core.json_bytes(wrong))
        replay.expected_pins_hash=core.sha(pinfile.read_bytes())
        replay.destination=self.dir/"two-predecessor-forged-recovery"
        with self.assertRaises(ValueError):close.replay_reconverged_recovery(replay,PIN)
        self.assertFalse(replay.destination.exists())

    def test_reconverged_archive_changed_ciphertext_refused(self):
        close,args,_,_=self.reconverged_archive_fixture()
        path=args.archive/"pair-1.gpg";path.write_bytes(path.read_bytes()+b"changed")
        with self.assertRaises(ValueError):close.reconverged_recovery_exercise(args,PIN)
        self.assertFalse(args.destination.exists())
    def test_malformed_signature_refused(self):
        self.sign(self.keys[:2]);self.args.publication_signature[0].write_bytes(b"not a signature")
        with self.assertRaises(ValueError):self.verify()


if __name__=="__main__":unittest.main()
