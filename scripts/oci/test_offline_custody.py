"""Synthetic, offline GnuPG integration tests. Never use institutional keys."""
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().with_name("offline-restore.py")


class CustodyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix="oci-custody-")
        cls.addClassCleanup(cls.tmp.cleanup)
        cls.root = Path(cls.tmp.name)
        cls.keys = cls.root / "private"
        cls.public = cls.root / "public"
        cls.empty = cls.root / "empty"
        for path in (cls.keys, cls.public, cls.empty):
            path.mkdir(mode=0o700)
            cls.addClassCleanup(subprocess.run, ["gpgconf", "--homedir", str(path), "--kill", "all"],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
        def gpg(home, *args, input=None):
            return subprocess.run(["gpg", "--no-options", "--homedir", str(home), "--batch",
                                   "--no-tty", "--disable-dirmngr", *args],
                                  input=input, capture_output=True, check=True, timeout=60).stdout
        for name in ("one", "two"):
            gpg(cls.keys, "--pinentry-mode", "loopback", "--passphrase", "",
                "--quick-generate-key", name + "@example.invalid", "rsa2048", "encr", "1d")
        rows = gpg(cls.keys, "--with-colons", "--list-keys").decode().splitlines()
        cls.first, cls.second = [line.split(":")[9] for line in rows if line.startswith("fpr:")]
        gpg(cls.public, "--import", input=gpg(cls.keys, "--export", cls.first))
        assert not gpg(cls.public, "--with-colons", "--list-secret-keys").strip()

    def setUp(self):
        self.case = tempfile.TemporaryDirectory(dir=self.root)
        self.addCleanup(self.case.cleanup)
        self.dir = Path(self.case.name)
        self.bundle = self.dir / "bundle.json"
        self.checkpoint = self.dir / "checkpoint.json"
        self.cipher = self.dir / "archive.gpg"
        self.dest = self.dir / "restored"
        self.raw = b"synthetic institutional records only"
        sha = hashlib.sha256(self.raw).hexdigest()
        entry = {"path":"readme.txt", "kind":"readme", "byteLength":len(self.raw), "sha256":sha}
        manifest = {"version":"1.0.0", "institutionId":"fictional-org", "workbookId":"fictional-wb",
                    "entries":[entry]}
        packed = ["1.0.0","manifest","1.0.0","fictional-org","fictional-wb",
                  [[entry["path"],entry["kind"],entry["byteLength"],sha]]]
        self.pin = {"institutionId":"fictional-org","workbookId":"fictional-wb",
                    "manifestHash":hashlib.sha256(json.dumps(packed,separators=(",",":")).encode()).hexdigest(),
                    "requiredKinds":["readme"]}
        self.bundle.write_text(json.dumps({"manifest":manifest,"payloads":[
            {"path":"readme.txt","base64":base64.b64encode(self.raw).decode()}]}))
        self.checkpoint.write_text(json.dumps(self.pin))

    def command(self, mode, source, destination, home, fingerprint):
        return subprocess.run(["python3","-I",str(SCRIPT),mode,str(source),
                               "--checkpoint",str(self.checkpoint),"--destination",str(destination),
                               "--gpg-home",str(home),"--recipient",fingerprint],
                              capture_output=True, timeout=45)
    def encrypt(self):
        result = self.command("--encrypt-bundle", self.bundle, self.cipher, self.public, self.first)
        self.assertEqual(result.returncode, 0, result.stderr)
    def decrypt(self, home=None, fingerprint=None):
        return self.command("--decrypt-bundle",self.cipher,self.dest,home or self.keys,fingerprint or self.first)
    def refuse(self, result):
        self.assertNotEqual(result.returncode,0)
        self.assertFalse(self.dest.exists())
        self.assertNotIn(self.raw,result.stdout+result.stderr)

    def test_public_only_encryption_and_private_restore_without_plaintext_bundle(self):
        self.encrypt()
        self.assertNotIn(self.raw,self.cipher.read_bytes())
        self.bundle.unlink()
        result=self.decrypt()
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertEqual((self.dest/"payloads"/"readme.txt").read_bytes(),self.raw)
        receipt=json.loads((self.dest/"restore-receipt.json").read_text())
        self.assertFalse(receipt["operationalContinuityVerified"])
        self.assertFalse(receipt["exportAuthorized"])
    def test_wrong_recipient_pin_even_with_correct_secret_key_present(self):
        self.encrypt()
        self.refuse(self.decrypt(fingerprint=self.second))
    def test_missing_private_key(self):
        self.encrypt()
        self.refuse(self.decrypt(home=self.public))
    def test_corrupted_ciphertext(self):
        self.encrypt()
        data=bytearray(self.cipher.read_bytes());data[-1]^=1;self.cipher.write_bytes(data)
        self.refuse(self.decrypt())
    def test_truncated_ciphertext(self):
        self.encrypt()
        self.cipher.write_bytes(self.cipher.read_bytes()[:-12])
        self.refuse(self.decrypt())
    def test_wrong_scope_after_successful_decryption(self):
        self.encrypt()
        self.pin["institutionId"]="another-org";self.checkpoint.write_text(json.dumps(self.pin))
        self.refuse(self.decrypt())
    def test_plaintext_is_not_encrypted_input(self):
        self.cipher.write_bytes(self.bundle.read_bytes())
        self.refuse(self.decrypt())
    def test_never_overwrite_ciphertext(self):
        self.cipher.write_bytes(b"keep")
        result=self.command("--encrypt-bundle",self.bundle,self.cipher,self.public,self.first)
        self.assertNotEqual(result.returncode,0)
        self.assertEqual(self.cipher.read_bytes(),b"keep")
    def test_refuse_unverified_plaintext_before_encryption(self):
        self.pin["manifestHash"]="0"*64;self.checkpoint.write_text(json.dumps(self.pin))
        result=self.command("--encrypt-bundle",self.bundle,self.cipher,self.public,self.first)
        self.assertNotEqual(result.returncode,0)
        self.assertFalse(self.cipher.exists())
    def test_missing_or_unrecognized_public_key(self):
        result=self.command("--encrypt-bundle",self.bundle,self.cipher,self.public,self.second)
        self.assertNotEqual(result.returncode,0)
        self.assertFalse(self.cipher.exists())
    def test_invalid_recipient_pin(self):
        result=self.command("--encrypt-bundle",self.bundle,self.cipher,self.public,"one@example.invalid")
        self.assertNotEqual(result.returncode,0)
        self.assertFalse(self.cipher.exists())


if __name__ == "__main__":
    unittest.main()
