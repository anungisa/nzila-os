"""Synthetic custody lineage and explicit fork-resolution qualification."""
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace
import unittest

SCRIPT = Path(__file__).resolve().with_name("offline-quorum.py")
spec = importlib.util.spec_from_file_location("quorum", SCRIPT)
q = importlib.util.module_from_spec(spec)
spec.loader.exec_module(q)
core = q.core
KEYS = [("%040X" % i) for i in range(1, 10)]
PIN = {"institutionId":"fictional","workbookId":"workbook","manifestHash":"a"*64,"requiredKinds":["readme"]}


class LineageTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="oci-lineage-")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.history = self.root/"history"; self.history.mkdir()
        self.checkpoint = self.root/"checkpoint.json"; self.checkpoint.write_bytes(core.json_bytes(PIN))
        self.resolution = self.root/"resolution.json"
        self.genesis = self.add(self.make(KEYS[:3], [], None, 1, "initialize", 1))
        self.second = self.add(self.make(KEYS[1:4], [KEYS[0]], self.genesis, 2, "planned_replacement", 2))

    def make(self, keys, retired, previous, generation, change, serial):
        return {"version":"1.0.0","checkpoint":PIN,"generation":generation,
                "previousRecordHash":previous,"catalogHash":"%064x"%serial,
                "keys":sorted(keys),"retiredKeys":sorted(retired),"change":change,
                "authorityRef":"minute-"+str(serial)}
    def add(self, record):
        raw=core.json_bytes(record);digest=core.sha(raw)
        (self.history/(digest+".json")).write_bytes(raw)
        return digest
    def inventory(self):
        hashes=sorted(p.stem for p in self.history.iterdir())
        return core.sha(json.dumps(["oci-custody-history-v1",hashes],separators=(",",":")).encode("ascii"))
    def inspect(self, head=None, inventory=None, resolution=None, resolution_hash=None):
        return q.inspect_lineage(self.history, inventory or self.inventory(), head or self.second,
                                 PIN, resolution, resolution_hash)
    def fork(self, compromise=False):
        return self.add(self.make([KEYS[0],KEYS[2],KEYS[4]], [KEYS[1]], self.genesis, 2,
                        "compromise_replacement" if compromise else "planned_replacement", 3))
    def adjudicate(self, head, rejected, inventory=None):
        record={"version":"1.0.0","checkpoint":PIN,"inventoryHash":inventory or self.inventory(),
                "selectedHead":head,"rejectedHeads":sorted(rejected),"authorityRef":"resolution-minute"}
        raw=core.json_bytes(record);self.resolution.write_bytes(raw);return core.sha(raw)
    def test_complete_linear_history(self):
        result=self.inspect()
        self.assertEqual(result["recordCount"],2)
        self.assertEqual(result["selectedHead"],self.second)
        self.assertFalse(result["authorityVerified"])
    def test_stale_head_refused_even_when_valid_ancestor(self):
        with self.assertRaises(ValueError): self.inspect(head=self.genesis)
    def test_missing_predecessor_refused_even_with_new_inventory_pin(self):
        (self.history/(self.genesis+".json")).unlink()
        with self.assertRaises(ValueError): self.inspect()
    def test_omitted_record_refused_against_independent_inventory_pin(self):
        pin=self.inventory();self.fork()
        with self.assertRaises(ValueError): self.inspect(inventory=pin)
    def test_multiple_genesis_refused(self):
        self.add(self.make(KEYS[3:6], [], None, 1,"initialize",9))
        with self.assertRaises(ValueError): self.inspect()
    def test_generation_skip_refused(self):
        bad=self.add(self.make(KEYS[2:5],KEYS[:2],self.second,4,"planned_replacement",4))
        with self.assertRaises(ValueError): self.inspect(head=bad)
    def test_false_retirement_history_refused(self):
        bad=self.add(self.make(KEYS[2:5],[KEYS[0],KEYS[5]],self.second,3,"planned_replacement",4))
        with self.assertRaises(ValueError): self.inspect(head=bad)
    def test_retired_key_reintroduction_refused(self):
        bad=self.add(self.make([KEYS[0],KEYS[2],KEYS[3]],[KEYS[1],KEYS[4]],self.second,3,
                               "planned_replacement",4))
        with self.assertRaises(ValueError): self.inspect(head=bad)
    def test_unresolved_fork_refused(self):
        self.fork()
        with self.assertRaises(ValueError): self.inspect()
    def test_explicit_resolution_pins_all_competing_heads(self):
        other=self.fork();rh=self.adjudicate(self.second,[other])
        result=self.inspect(resolution=self.resolution,resolution_hash=rh)
        self.assertEqual(result["headCount"],2)
        self.assertTrue(result["resolutionPresent"])
        self.assertFalse(result["authorityVerified"])
    def test_resolution_cannot_omit_competing_head(self):
        other=self.fork();rh=self.adjudicate(self.second,[])
        with self.assertRaises(ValueError): self.inspect(resolution=self.resolution,resolution_hash=rh)
    def test_resolution_replay_against_changed_inventory_refused(self):
        other=self.fork();rh=self.adjudicate(self.second,[other])
        new=self.add(self.make(KEYS[2:5],KEYS[:2],self.second,3,"planned_replacement",4))
        with self.assertRaises(ValueError): self.inspect(head=new,resolution=self.resolution,resolution_hash=rh)
    def test_resolution_retaining_key_reported_compromised_on_other_branch_refused(self):
        other=self.fork(compromise=True);rh=self.adjudicate(self.second,[other])
        with self.assertRaises(ValueError): self.inspect(resolution=self.resolution,resolution_hash=rh)
    def test_tampered_record_or_resolution_refused(self):
        other=self.fork();rh=self.adjudicate(self.second,[other])
        self.resolution.write_bytes(self.resolution.read_bytes()+b" ")
        with self.assertRaises(ValueError): self.inspect(resolution=self.resolution,resolution_hash=rh)
        p=self.history/(other+".json");p.write_bytes(p.read_bytes()+b" ")
        with self.assertRaises(ValueError): self.inspect()
    def test_managed_anchor_checks_lineage_and_requires_complete_arguments(self):
        other=self.fork()
        path=self.history/(self.second+".json")
        record=core.load(path,q.MAX_RECORD)
        args=SimpleNamespace(custody_record=path,custody_hash=self.second,
            catalog_hash=record["catalogHash"],history=self.history,history_hash=self.inventory(),
            resolution=None,resolution_hash=None)
        with self.assertRaises(ValueError): q.check_managed_anchor(args,{"keys":record["keys"]},PIN)
        args.resolution=self.resolution;args.resolution_hash=self.adjudicate(self.second,[other])
        q.check_managed_anchor(args,{"keys":record["keys"]},PIN)
        args.history_hash=None
        with self.assertRaises(ValueError): q.check_managed_anchor(args,{"keys":record["keys"]},PIN)
    def test_cli_refuses_unresolved_fork_and_accepts_pinned_resolution(self):
        other=self.fork();rh=self.adjudicate(self.second,[other])
        command=["python3","-I",str(SCRIPT),"inspect-lineage","--checkpoint",str(self.checkpoint),
                 "--history",str(self.history),"--history-hash",self.inventory(),"--custody-hash",self.second]
        bad=subprocess.run(command,capture_output=True,timeout=15)
        self.assertNotEqual(bad.returncode,0)
        good=subprocess.run(command+["--resolution",str(self.resolution),"--resolution-hash",rh],
                            capture_output=True,timeout=15)
        self.assertEqual(good.returncode,0,good.stderr)
        self.assertNotIn(b"fictional",good.stdout+good.stderr)


if __name__ == "__main__":
    unittest.main()
