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
        for i in range(4):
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
    def test_malformed_signature_refused(self):
        self.sign(self.keys[:2]);self.args.publication_signature[0].write_bytes(b"not a signature")
        with self.assertRaises(ValueError):self.verify()


if __name__=="__main__":unittest.main()
