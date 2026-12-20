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
        for i in range(9):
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
    def test_malformed_signature_refused(self):
        self.sign(self.keys[:2]);self.args.publication_signature[0].write_bytes(b"not a signature")
        with self.assertRaises(ValueError):self.verify()


if __name__=="__main__":unittest.main()
