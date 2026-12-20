"""Synthetic two-of-three offline recovery tests; never use real keys."""
import base64
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().with_name("offline-quorum.py")


class QuorumTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory(prefix="oci-quorum-")
        cls.addClassCleanup(tmp.cleanup)
        cls.root = Path(tmp.name)
        cls.public = cls.root / "public"
        cls.public.mkdir(mode=0o700)
        cls.homes = {}
        def gpg(home, *args, input=None):
            return subprocess.run(["gpg", "--no-options", "--homedir", str(home),
                                   "--batch", "--no-tty", "--disable-dirmngr", *args],
                                  input=input, capture_output=True, check=True, timeout=45).stdout
        def cleanup(home):
            subprocess.run(["gpgconf","--homedir",str(home),"--kill","all"],
                           stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=False)
        cls.addClassCleanup(cleanup, cls.public)
        for i in range(6):
            home = cls.root / ("key-" + str(i))
            home.mkdir(mode=0o700)
            cls.addClassCleanup(cleanup, home)
            gpg(home,"--pinentry-mode","loopback","--passphrase","","--quick-generate-key",
                str(i)+"@example.invalid","rsa2048","encr","1d")
            rows=gpg(home,"--with-colons","--list-keys").decode().splitlines()
            fp=next(row.split(":")[9] for row in rows if row.startswith("fpr:"))
            cls.homes[fp]=home
            gpg(cls.public,"--import",input=gpg(home,"--export",fp))
        cls.all_keys=sorted(cls.homes)
        cls.keys=cls.all_keys[:3]
        assert not gpg(cls.public,"--with-colons","--list-secret-keys").strip()

    def setUp(self):
        tmp=tempfile.TemporaryDirectory(dir=self.root)
        self.addCleanup(tmp.cleanup)
        self.dir=Path(tmp.name)
        self.bundle=self.dir/"bundle.json"; self.checkpoint=self.dir/"checkpoint.json"
        self.archive=self.dir/"archive"; self.inner=self.dir/"inner.gpg"; self.dest=self.dir/"restored"
        self.raw=b"fictional quorum recovery evidence"
        sha=hashlib.sha256(self.raw).hexdigest()
        manifest={"version":"1.0.0","institutionId":"fictional","workbookId":"workbook",
                  "entries":[{"path":"readme.txt","kind":"readme","byteLength":len(self.raw),"sha256":sha}]}
        packed=["1.0.0","manifest","1.0.0","fictional","workbook",[["readme.txt","readme",len(self.raw),sha]]]
        self.pin={"institutionId":"fictional","workbookId":"workbook",
                  "manifestHash":hashlib.sha256(json.dumps(packed,separators=(",",":")).encode()).hexdigest(),
                  "requiredKinds":["readme"]}
        self.bundle.write_text(json.dumps({"manifest":manifest,"payloads":[{"path":"readme.txt",
            "base64":base64.b64encode(self.raw).decode()}]}))
        self.checkpoint.write_text(json.dumps(self.pin))

    def call(self,*args):
        return subprocess.run(["python3","-I",str(SCRIPT),*map(str,args)],
                              capture_output=True,timeout=80)
    def create(self,keys=None):
        r=self.call("create","--bundle",self.bundle,"--checkpoint",self.checkpoint,
                    "--destination",self.archive,"--gpg-home",self.public,
                    *[a for key in (keys or self.keys) for a in ("--recipient",key)])
        if keys is None:
            self.assertEqual(r.returncode,0,r.stderr)
            self.catalog=self.archive/"catalog.json"
            self.catalog_hash=hashlib.sha256(self.catalog.read_bytes()).hexdigest()
            self.data=json.loads(self.catalog.read_text())
        return r
    def unwrap(self,pair=0,home=None,dest=None):
        p=self.data["pairs"][pair]
        return self.call("unwrap","--catalog",self.catalog,"--catalog-hash",self.catalog_hash,
                         "--checkpoint",self.checkpoint,"--pair",pair,
                         "--input",self.archive/p["path"],"--destination",dest or self.inner,
                         "--gpg-home",home or self.homes[p["outer"]])
    def recover(self,pair=0,home=None,dest=None):
        p=self.data["pairs"][pair]
        return self.call("recover","--catalog",self.catalog,"--catalog-hash",self.catalog_hash,
                         "--checkpoint",self.checkpoint,"--pair",pair,"--input",self.inner,
                         "--destination",dest or self.dest,"--gpg-home",home or self.homes[p["inner"]])
    def test_all_three_pairs_restore_without_third_key_or_original_bundle(self):
        self.create(); self.bundle.unlink()
        for i in range(3):
            self.inner=self.dir/("inner-"+str(i)); self.dest=self.dir/("restored-"+str(i))
            self.assertEqual(self.unwrap(i).returncode,0)
            self.assertNotIn(self.raw,self.inner.read_bytes())
            r=self.recover(i);self.assertEqual(r.returncode,0,r.stderr)
            self.assertEqual((self.dest/"payloads/readme.txt").read_bytes(),self.raw)
            receipt=json.loads((self.dest/"restore-receipt.json").read_text())
            self.assertFalse(receipt["operationalContinuityVerified"])
            self.assertFalse(receipt["exportAuthorized"])
    def test_one_key_cannot_complete_both_steps(self):
        self.create();p=self.data["pairs"][0]
        self.assertEqual(self.unwrap().returncode,0)
        r=self.recover(home=self.homes[p["outer"]])
        self.assertNotEqual(r.returncode,0);self.assertFalse(self.dest.exists())
    def test_wrong_outer_key_refused(self):
        self.create();p=self.data["pairs"][0]
        self.assertNotEqual(self.unwrap(home=self.homes[p["inner"]]).returncode,0)
        self.assertFalse(self.inner.exists())
    def test_duplicate_recipient_refused(self):
        self.assertNotEqual(self.create([self.keys[0],self.keys[0],self.keys[2]]).returncode,0)
        self.assertFalse(self.archive.exists())
    def test_tampered_catalog_refused(self):
        self.create();self.catalog.write_bytes(self.catalog.read_bytes()+b" ")
        self.assertNotEqual(self.unwrap().returncode,0);self.assertFalse(self.inner.exists())
    def test_wrong_scope_refused(self):
        self.create();self.pin["workbookId"]="another";self.checkpoint.write_text(json.dumps(self.pin))
        self.assertNotEqual(self.unwrap().returncode,0);self.assertFalse(self.inner.exists())
    def test_outer_ciphertext_tampering_refused(self):
        self.create();p=self.archive/self.data["pairs"][0]["path"]
        raw=bytearray(p.read_bytes());raw[-1]^=1;p.write_bytes(raw)
        self.assertNotEqual(self.unwrap().returncode,0);self.assertFalse(self.inner.exists())
    def test_inner_ciphertext_tampering_refused(self):
        self.create();self.assertEqual(self.unwrap().returncode,0)
        raw=bytearray(self.inner.read_bytes());raw[-1]^=1;self.inner.write_bytes(raw)
        self.assertNotEqual(self.recover().returncode,0);self.assertFalse(self.dest.exists())
    def test_pair_substitution_refused(self):
        self.create();self.assertEqual(self.unwrap(0).returncode,0)
        self.assertNotEqual(self.recover(1).returncode,0);self.assertFalse(self.dest.exists())
    def test_existing_output_preserved(self):
        self.create();self.inner.write_bytes(b"keep")
        self.assertNotEqual(self.unwrap().returncode,0);self.assertEqual(self.inner.read_bytes(),b"keep")
    def test_catalog_policy_cannot_repeat_or_omit_pair_even_with_new_hash(self):
        self.create();self.data["pairs"][1]=self.data["pairs"][0]
        self.catalog.write_text(json.dumps(self.data))
        self.catalog_hash=hashlib.sha256(self.catalog.read_bytes()).hexdigest()
        self.assertNotEqual(self.unwrap().returncode,0);self.assertFalse(self.inner.exists())
    def test_unverified_bundle_refused_before_creating_archive(self):
        self.pin["manifestHash"]="0"*64;self.checkpoint.write_text(json.dumps(self.pin))
        r=self.call("create","--bundle",self.bundle,"--checkpoint",self.checkpoint,
                    "--destination",self.archive,"--gpg-home",self.public,
                    *[a for key in self.keys for a in ("--recipient",key)])
        self.assertNotEqual(r.returncode,0);self.assertFalse(self.archive.exists())

    def make_archive(self, name, keys):
        dest=self.dir/name
        result=self.call("create","--bundle",self.bundle,"--checkpoint",self.checkpoint,
                         "--destination",dest,"--gpg-home",self.public,
                         *[a for key in keys for a in ("--recipient",key)])
        self.assertEqual(result.returncode,0,result.stderr)
        return dest
    def record(self, archive, output, previous=None, change="initialize", authority="minute-1"):
        catalog=archive/"catalog.json"
        args=["record","--archive",archive,"--catalog-hash",hashlib.sha256(catalog.read_bytes()).hexdigest(),
              "--checkpoint",self.checkpoint,"--destination",output,"--change",change,"--authority-ref",authority]
        if previous:
            args += ["--previous-record",previous,"--previous-hash",hashlib.sha256(previous.read_bytes()).hexdigest()]
        return self.call(*args)
    def managed(self, mode, archive, record, pair, source, destination, home, expected_hash=None):
        catalog=archive/"catalog.json"
        return self.call(mode,"--catalog",catalog,"--catalog-hash",hashlib.sha256(catalog.read_bytes()).hexdigest(),
                         "--checkpoint",self.checkpoint,"--pair",pair,"--input",source,
                         "--destination",destination,"--gpg-home",home,
                         "--custody-record",record,"--custody-hash",
                         expected_hash or hashlib.sha256(record.read_bytes()).hexdigest())
    def genesis(self):
        self.create()
        first=self.dir/"record-1.json"
        r=self.record(self.archive,first)
        self.assertEqual(r.returncode,0,r.stderr)
        return first
    def successor(self, first):
        new=self.make_archive("next",self.keys[1:]+[self.all_keys[3]])
        second=self.dir/"record-2.json"
        r=self.record(new,second,first,"compromise_replacement","minute-2")
        self.assertEqual(r.returncode,0,r.stderr)
        return new,second
    def test_lifecycle_initial_record_pins_exact_inventory_and_checkpoint(self):
        first=self.genesis()
        data=json.loads(first.read_text())
        self.assertEqual(data["generation"],1)
        self.assertEqual(data["keys"],self.keys)
        self.assertEqual(data["retiredKeys"],[])
        self.assertEqual(data["catalogHash"],self.catalog_hash)
        self.assertIsNone(data["previousRecordHash"])
    def test_replacement_retires_key_and_preserves_old_record(self):
        first=self.genesis(); before=first.read_bytes()
        new,second=self.successor(first)
        data=json.loads(second.read_text())
        self.assertEqual(data["generation"],2)
        self.assertEqual(data["retiredKeys"],[self.keys[0]])
        self.assertEqual(data["previousRecordHash"],hashlib.sha256(before).hexdigest())
        self.assertEqual(first.read_bytes(),before)
        self.assertTrue((self.archive/"catalog.json").exists())
    def test_managed_successor_recovers_and_old_catalog_is_refused(self):
        first=self.genesis();new,second=self.successor(first)
        p=self.data["pairs"][0]
        bad=self.managed("unwrap",self.archive,second,0,self.archive/p["path"],self.inner,self.homes[p["outer"]])
        self.assertNotEqual(bad.returncode,0);self.assertFalse(self.inner.exists())
        q=json.loads((new/"catalog.json").read_text())["pairs"][0]
        result=self.managed("unwrap",new,second,0,new/q["path"],self.inner,self.homes[q["outer"]])
        self.assertEqual(result.returncode,0,result.stderr)
        result=self.managed("recover",new,second,0,self.inner,self.dest,self.homes[q["inner"]])
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertEqual((self.dest/"payloads/readme.txt").read_bytes(),self.raw)
    def test_old_record_rejected_with_current_independent_hash(self):
        first=self.genesis();new,second=self.successor(first)
        p=self.data["pairs"][0]
        bad=self.managed("unwrap",self.archive,first,0,self.archive/p["path"],self.inner,self.homes[p["outer"]],
                         hashlib.sha256(second.read_bytes()).hexdigest())
        self.assertNotEqual(bad.returncode,0);self.assertFalse(self.inner.exists())
    def test_pre_rotation_inner_ciphertext_cannot_be_recovered_with_new_record(self):
        first=self.genesis();self.assertEqual(self.unwrap().returncode,0)
        new,second=self.successor(first)
        p=self.data["pairs"][0]
        bad=self.managed("recover",self.archive,second,0,self.inner,self.dest,self.homes[p["inner"]])
        self.assertNotEqual(bad.returncode,0);self.assertFalse(self.dest.exists())
    def test_retired_key_cannot_reenter_successor(self):
        first=self.genesis();new,second=self.successor(first)
        third=self.make_archive("replay",self.keys)
        out=self.dir/"record-3.json"
        self.assertNotEqual(self.record(third,out,second,"planned_replacement").returncode,0)
        self.assertFalse(out.exists())
    def test_replacement_requires_exactly_one_changed_key(self):
        first=self.genesis()
        wrong=self.make_archive("wrong",[self.keys[0],*self.all_keys[3:5]])
        out=self.dir/"record-2.json"
        self.assertNotEqual(self.record(wrong,out,first,"planned_replacement").returncode,0)
        self.assertFalse(out.exists())
    def test_full_rotation_retires_all_previous_keys(self):
        first=self.genesis()
        new=self.make_archive("rotated",self.all_keys[3:])
        out=self.dir/"record-2.json"
        r=self.record(new,out,first,"full_rotation")
        self.assertEqual(r.returncode,0,r.stderr)
        self.assertEqual(json.loads(out.read_text())["retiredKeys"],self.keys)
    def test_record_refuses_missing_or_tampered_envelopes(self):
        self.create();p=self.archive/self.data["pairs"][0]["path"]
        raw=p.read_bytes();p.write_bytes(raw+b"x")
        out=self.dir/"record-1.json"
        self.assertNotEqual(self.record(self.archive,out).returncode,0)
        p.unlink()
        self.assertNotEqual(self.record(self.archive,out).returncode,0)
        self.assertFalse(out.exists())
    def test_record_refuses_extra_archive_entries_and_existing_output(self):
        self.create();extra=self.archive/"extra";extra.write_bytes(b"x")
        out=self.dir/"record-1.json"
        self.assertNotEqual(self.record(self.archive,out).returncode,0)
        extra.unlink();out.write_bytes(b"keep")
        self.assertNotEqual(self.record(self.archive,out).returncode,0)
        self.assertEqual(out.read_bytes(),b"keep")
    def test_record_requires_predecessor_pin_and_valid_authority_reference(self):
        first=self.genesis();new=self.make_archive("next",self.keys[1:]+[self.all_keys[3]])
        out=self.dir/"record-2.json"
        self.assertNotEqual(self.record(new,out,first,"planned_replacement","unstructured authority text").returncode,0)
        r=self.call("record","--archive",new,"--catalog-hash",hashlib.sha256((new/"catalog.json").read_bytes()).hexdigest(),
                    "--checkpoint",self.checkpoint,"--destination",out,"--change","planned_replacement",
                    "--authority-ref","minute-2","--previous-record",first,"--previous-hash","0"*64)
        self.assertNotEqual(r.returncode,0);self.assertFalse(out.exists())
    def test_managed_recovery_refuses_incomplete_anchor_and_wrong_scope(self):
        first=self.genesis();p=self.data["pairs"][0]
        r=self.call("unwrap","--catalog",self.catalog,"--catalog-hash",self.catalog_hash,"--checkpoint",self.checkpoint,
                    "--pair",0,"--input",self.archive/p["path"],"--destination",self.inner,
                    "--gpg-home",self.homes[p["outer"]],"--custody-record",first)
        self.assertNotEqual(r.returncode,0);self.assertFalse(self.inner.exists())
        self.pin["institutionId"]="other";self.checkpoint.write_text(json.dumps(self.pin))
        self.assertNotEqual(self.managed("unwrap",self.archive,first,0,self.archive/p["path"],self.inner,
                         self.homes[p["outer"]]).returncode,0)
        self.assertFalse(self.inner.exists())


if __name__ == "__main__":
    unittest.main()
