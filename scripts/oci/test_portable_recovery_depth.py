"""Separate expensive exact-source portable recovery depth qualification."""
import importlib.util
from pathlib import Path
from types import SimpleNamespace
import shutil
import unittest

spec=importlib.util.spec_from_file_location("oci_depth_base",Path(__file__).resolve().with_name("test_custody_signatures.py"))
base=importlib.util.module_from_spec(spec);spec.loader.exec_module(base)
core=base.core

class DeepRecoveryTests(base.SignatureTests):
    def exercise_depth(self,depth):
        close,args,reviewed=self.reviewed_recovery_fixture(recursive=depth)
        checkpoint=base.PIN
        self.assertEqual(close.succession_depth(args.predecessor),depth)
        pins=close.recovery_package_pins(args,checkpoint)
        args.destination=self.dir/"depth-portable-recovery"
        result=close.export_reconverged_recovery(args,checkpoint)
        package=args.destination
        self.assertEqual(result["predecessorGenerationCount"],depth)
        self.assertFalse(result["rootAdjudicationOnly"])
        chain=core.parse_json((package/"chain.json").read_bytes())
        self.assertEqual(len(chain["stages"]),depth)
        self.assertEqual(len({stage["succession_hash"] for stage in chain["stages"]}),depth)
        self.assertFalse(any((p.name.endswith(".sqlite") and p.name!="prior.sqlite") or p.name=="receipt.json" for p in package.rglob("*")))
        pinfile=self.dir/"independent-depth-pins.json";pinfile.write_bytes(core.json_bytes(pins))
        self.assertEqual(core.sha(pinfile.read_bytes()),result["pinsHash"])
        node=args.predecessor;transports=set();stores=set()
        while node is not None:
            transports.update((node.transport,node.successor_transport))
            stores.add(node.successor_witness)
            if getattr(node,"predecessor",None) is None:
                root_store=getattr(node,"witness",None)
                if root_store is not None:stores.add(root_store)
            node=getattr(node,"predecessor",None)
        for path in transports|{args.evidence_vault,args.epoch_genesis,args.archive}:
            shutil.rmtree(path)
        for path in stores:path.unlink()
        replay=SimpleNamespace(recovery_package=package,recovery_package_hash=result["packageHash"],
            expected_pins=pinfile,expected_pins_hash=result["pinsHash"],recovery_home=args.recovery_home,
            destination=self.dir/"depth-recovered")
        receipt=close.replay_reconverged_recovery(replay,checkpoint)
        self.assertTrue(receipt["portableRecoveryReplayVerified"])
        self.assertEqual(receipt["predecessorGenerationCount"],depth)
        self.assertEqual(receipt["exerciseHash"],reviewed["exerciseHash"])
        self.assertFalse(receipt["writeAuthorityGranted"])
        wrong=core.parse_json(pinfile.read_bytes());wrong["predecessor_chain_hash"]="d"*64
        pinfile.write_bytes(core.json_bytes(wrong));replay.expected_pins_hash=core.sha(pinfile.read_bytes())
        replay.destination=self.dir/"forged-depth-recovery"
        with self.assertRaises(ValueError):close.replay_reconverged_recovery(replay,checkpoint)
        self.assertFalse(replay.destination.exists())

    def test_depth_3(self):self.exercise_depth(3)
    def test_depth_4(self):self.exercise_depth(4)
    def test_depth_5(self):self.exercise_depth(5)
    def test_depth_6(self):self.exercise_depth(6)
    def test_depth_7(self):self.exercise_depth(7)
    def test_depth_8(self):self.exercise_depth(8)

if __name__=="__main__":unittest.main()
