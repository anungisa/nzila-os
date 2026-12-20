"""Synthetic local publication CAS tests; no institutional or production data."""
import importlib.util
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor

SCRIPT=Path(__file__).resolve().with_name("offline-quorum.py")
spec=importlib.util.spec_from_file_location("q",SCRIPT)
q=importlib.util.module_from_spec(spec);spec.loader.exec_module(q)
p=q.custody_publication
c=q.core
PIN={"institutionId":"fictional","workbookId":"workbook","manifestHash":"a"*64,"requiredKinds":["readme"]}
POLICY="b"*64
ZERO="0"*64


class PublicationTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory(prefix="oci-publication-");self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name);self.store=self.root/"journal.sqlite"
        p.initialize(c,self.store)
        self.one="1"*64;self.two="2"*64;self.three="3"*64

    def candidate(self,sequence,previous,head,inventory,ancestors,serial=1,policy=POLICY):
        raw=c.json_bytes({"version":"2.0.0","purpose":"oci-custody-publication","checkpoint":PIN,
             "signingPolicyHash":policy,"custodyHead":head,"historyHash":q.history_commitment(inventory),
             "resolutionHash":None,"authorityRef":"minute-"+str(serial),
             "sequence":sequence,"previousPublicationHash":previous})
        return raw,{"recordHashes":sorted(inventory),"selectedAncestors":ancestors}
    def append(self,candidate,expected=ZERO):
        raw,lineage=candidate
        return p.append_verified(c,self.store,expected,raw,c.sha(raw),PIN,POLICY,lineage,q.history_commitment)
    def first(self):
        x=self.candidate(1,ZERO,self.one,[self.one],[self.one])
        return self.append(x)
    def current(self,expected):
        return p.inspect(c,self.store,expected,PIN,POLICY,q.history_commitment)
    def test_genesis_and_successor(self):
        first=self.first()
        second=self.append(self.candidate(2,first,self.two,[self.one,self.two],[self.two,self.one]),first)
        self.assertEqual(self.current(second)["sequence"],2)
    def test_empty_store_requires_zero_anchor(self):
        self.assertEqual(self.current(ZERO)["sequence"],0)
        with self.assertRaises(ValueError):self.current(self.one)
    def test_duplicate_adoption_refused(self):
        first=self.first()
        with self.assertRaises(ValueError):self.first()
        self.assertEqual(self.current(first)["sequence"],1)
    def test_stale_expected_current_refused(self):
        first=self.first()
        with self.assertRaises(ValueError):
            self.append(self.candidate(2,first,self.two,[self.one,self.two],[self.two,self.one]),ZERO)
    def test_signed_predecessor_mismatch_refused(self):
        first=self.first()
        with self.assertRaises(ValueError):
            self.append(self.candidate(2,self.three,self.two,[self.one,self.two],[self.two,self.one]),first)
    def test_sequence_gap_refused(self):
        first=self.first()
        with self.assertRaises(ValueError):
            self.append(self.candidate(3,first,self.two,[self.one,self.two],[self.two,self.one]),first)
    def test_non_descendant_refused(self):
        first=self.first()
        with self.assertRaises(ValueError):
            self.append(self.candidate(2,first,self.two,[self.one,self.two],[self.two]),first)
    def test_omitted_historical_record_refused(self):
        first=self.first()
        with self.assertRaises(ValueError):
            self.append(self.candidate(2,first,self.two,[self.two],[self.two,self.one]),first)
    def test_same_head_without_new_inventory_refused(self):
        first=self.first()
        with self.assertRaises(ValueError):
            self.append(self.candidate(2,first,self.one,[self.one],[self.one]),first)
    def test_same_head_with_new_inventory_allowed(self):
        first=self.first()
        second=self.append(self.candidate(2,first,self.one,[self.one,self.two],[self.one]),first)
        self.assertEqual(self.current(second)["sequence"],2)
    def test_two_concurrent_successors_only_one_commits(self):
        first=self.first()
        a=self.candidate(2,first,self.two,[self.one,self.two],[self.two,self.one],2)
        b=self.candidate(2,first,self.three,[self.one,self.three],[self.three,self.one],3)
        def run(item):
            try:return self.append(item,first)
            except ValueError:return None
        with ThreadPoolExecutor(max_workers=2) as pool:results=list(pool.map(run,[a,b]))
        winners=[x for x in results if x]
        self.assertEqual(len(winners),1);self.assertEqual(self.current(winners[0])["sequence"],2)
    def test_rollback_copy_refused_against_independent_anchor(self):
        first=self.first();old=self.root/"old.sqlite";old.write_bytes(self.store.read_bytes())
        second=self.append(self.candidate(2,first,self.two,[self.one,self.two],[self.two,self.one]),first)
        with self.assertRaises(ValueError):p.inspect(c,old,second,PIN,POLICY,q.history_commitment)
    def test_immutable_rows_and_no_overwrite_initialization(self):
        first=self.first()
        with sqlite3.connect(self.store) as conn:
            with self.assertRaises(sqlite3.DatabaseError):conn.execute("DELETE FROM publications")
            with self.assertRaises(sqlite3.DatabaseError):conn.execute("UPDATE publications SET sequence=99")
        with self.assertRaises(OSError):p.initialize(c,self.store)
        self.assertEqual(self.current(first)["sequence"],1)
    def test_wrong_policy_or_scope_refused(self):
        first=self.first()
        with self.assertRaises(ValueError):p.inspect(c,self.store,first,PIN,"f"*64,q.history_commitment)
        with self.assertRaises(ValueError):p.inspect(c,self.store,first,{**PIN,"workbookId":"other"},POLICY,q.history_commitment)
    def test_legacy_unsigned_sequence_refused(self):
        raw,lineage=self.candidate(1,ZERO,self.one,[self.one],[self.one])
        record=c.parse_json(raw);record["version"]="1.0.0";del record["sequence"];del record["previousPublicationHash"]
        with self.assertRaises(ValueError):self.append((c.json_bytes(record),lineage))
    def succession(self,first,old=POLICY,new="f"*64,sequence=2):
        raw,lineage=self.candidate(sequence,first,self.one,[self.one],[self.one],policy=new)
        record=c.parse_json(raw)
        record.update(version="3.0.0",previousSigningPolicyHash=old)
        return c.json_bytes(record),lineage
    def rotate(self,candidate,first,old=POLICY,new="f"*64):
        raw,lineage=candidate
        return p.append_verified(c,self.store,first,raw,c.sha(raw),PIN,new,lineage,
                                 q.history_commitment,previous_policy=old)
    def test_dual_verified_policy_transition_preserves_head_and_inventory(self):
        first=self.first()
        second=self.rotate(self.succession(first),first)
        state=p.inspect(c,self.store,second,PIN,"f"*64,q.history_commitment)
        self.assertEqual(state["record"]["custodyHead"],self.one)
        self.assertEqual(state["sequence"],2)
        with self.assertRaises(ValueError):self.current(second)
    def test_normal_publication_under_successor_policy(self):
        first=self.first();second=self.rotate(self.succession(first),first)
        raw,lineage=self.candidate(3,second,self.two,[self.one,self.two],[self.two,self.one],policy="f"*64)
        third=p.append_verified(c,self.store,second,raw,c.sha(raw),PIN,"f"*64,lineage,q.history_commitment)
        self.assertEqual(p.inspect(c,self.store,third,PIN,"f"*64,q.history_commitment)["sequence"],3)
    def test_rotation_without_outgoing_verification_refused(self):
        first=self.first();raw,lineage=self.succession(first)
        with self.assertRaises(ValueError):
            p.append_verified(c,self.store,first,raw,c.sha(raw),PIN,"f"*64,lineage,q.history_commitment)
    def test_wrong_outgoing_policy_refused(self):
        first=self.first()
        with self.assertRaises(ValueError):self.rotate(self.succession(first,old="e"*64),first,old="e"*64)
    def test_policy_change_via_normal_publication_refused(self):
        first=self.first()
        raw,lineage=self.candidate(2,first,self.two,[self.one,self.two],[self.two,self.one],policy="f"*64)
        with self.assertRaises(ValueError):
            p.append_verified(c,self.store,first,raw,c.sha(raw),PIN,"f"*64,lineage,q.history_commitment)
    def test_rotation_cannot_change_custody_head_or_inventory(self):
        first=self.first();raw,lineage=self.succession(first)
        record=c.parse_json(raw);record["custodyHead"]=self.two
        record["historyHash"]=q.history_commitment([self.one,self.two])
        lineage={"recordHashes":[self.one,self.two],"selectedAncestors":[self.two,self.one]}
        with self.assertRaises(ValueError):self.rotate((c.json_bytes(record),lineage),first)
    def test_previous_policy_hash_cannot_be_reactivated(self):
        first=self.first();second=self.rotate(self.succession(first),first)
        with self.assertRaises(ValueError):
            self.rotate(self.succession(second,old="f"*64,new=POLICY,sequence=3),second,old="f"*64,new=POLICY)
    def test_rotation_requires_existing_publication(self):
        with self.assertRaises(ValueError):self.rotate(self.succession(ZERO,sequence=1),ZERO)
    def test_tampered_persisted_record_refused(self):
        first=self.first()
        with sqlite3.connect(self.store) as conn:
            conn.execute("DROP TRIGGER publications_no_update")
            conn.execute("UPDATE publications SET raw=?",(b"{}",))
        with self.assertRaises(ValueError):self.current(first)


if __name__=="__main__":unittest.main()
