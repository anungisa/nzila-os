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
    def mandate(self,first):
        raw,lineage=self.candidate(2,first,self.one,[self.one],[self.one])
        record=c.parse_json(raw)
        record.update(version="4.0.0",emergencySigningPolicyHash="e"*64,
                      successorSigningPolicyHash="f"*64,mandateRef="constitution-1",
                      trigger="permanent_quorum_loss")
        return c.json_bytes(record),lineage
    def activate(self,mandate,sequence=3):
        raw,lineage=self.candidate(sequence,mandate,self.one,[self.one],[self.one],policy="f"*64)
        record=c.parse_json(raw)
        record.update(version="5.0.0",previousSigningPolicyHash=POLICY,
                      emergencySigningPolicyHash="e"*64,mandatePublicationHash=mandate,
                      trigger="permanent_quorum_loss",triggerEvidenceRef="attestation-1")
        return c.json_bytes(record),lineage
    def emergency_append(self,candidate,expected,policy=POLICY,successor=None,emergency="e"*64):
        raw,lineage=candidate
        return p.append_verified(c,self.store,expected,raw,c.sha(raw),PIN,policy,lineage,
                 q.history_commitment,emergency_policy=emergency,successor_policy=successor)
    def register(self,first):
        return self.emergency_append(self.mandate(first),first,successor="f"*64)
    def test_precommitted_emergency_succession_preserves_state(self):
        first=self.first();mandate=self.register(first)
        final=self.emergency_append(self.activate(mandate),mandate,policy="f"*64)
        state=p.inspect(c,self.store,final,PIN,"f"*64,q.history_commitment)
        self.assertEqual(state["record"]["custodyHead"],self.one)
        self.assertEqual(state["sequence"],3)
    def test_emergency_without_mandate_refused(self):
        first=self.first()
        with self.assertRaises(ValueError):
            self.emergency_append(self.activate(first,sequence=2),first,policy="f"*64)
    def test_mandate_requires_emergency_and_successor_verification(self):
        first=self.first()
        with self.assertRaises(ValueError):self.emergency_append(self.mandate(first),first)
        with self.assertRaises(ValueError):self.emergency_append(self.mandate(first),first,successor="f"*64,emergency=None)
    def test_emergency_requires_separate_verification(self):
        first=self.first();mandate=self.register(first)
        with self.assertRaises(ValueError):
            self.emergency_append(self.activate(mandate),mandate,policy="f"*64,emergency=None)
    def test_unapproved_successor_refused(self):
        first=self.first();mandate=self.register(first)
        raw,lineage=self.activate(mandate);record=c.parse_json(raw)
        record["signingPolicyHash"]="d"*64
        with self.assertRaises(ValueError):self.emergency_append((c.json_bytes(record),lineage),mandate,policy="d"*64)
    def test_unapproved_emergency_policy_refused(self):
        first=self.first();mandate=self.register(first)
        raw,lineage=self.activate(mandate);record=c.parse_json(raw)
        record["emergencySigningPolicyHash"]="d"*64
        with self.assertRaises(ValueError):self.emergency_append((c.json_bytes(record),lineage),mandate,policy="f"*64,emergency="d"*64)
    def test_emergency_cannot_change_custody_state(self):
        first=self.first();mandate=self.register(first)
        raw,lineage=self.activate(mandate);record=c.parse_json(raw)
        record["custodyHead"]=self.two;record["historyHash"]=q.history_commitment([self.one,self.two])
        lineage={"recordHashes":[self.one,self.two],"selectedAncestors":[self.two,self.one]}
        with self.assertRaises(ValueError):self.emergency_append((c.json_bytes(record),lineage),mandate,policy="f"*64)
    def test_intervening_publication_invalidates_mandate(self):
        first=self.first();mandate=self.register(first)
        third=self.append(self.candidate(3,mandate,self.two,[self.one,self.two],[self.two,self.one]),mandate)
        raw,lineage=self.activate(mandate,sequence=4);record=c.parse_json(raw)
        record["previousPublicationHash"]=third
        record["custodyHead"]=self.two;record["historyHash"]=q.history_commitment([self.one,self.two])
        lineage={"recordHashes":[self.one,self.two],"selectedAncestors":[self.two,self.one]}
        with self.assertRaises(ValueError):self.emergency_append((c.json_bytes(record),lineage),third,policy="f"*64)
    def test_mandate_single_use_and_old_policy_refused(self):
        first=self.first();mandate=self.register(first)
        final=self.emergency_append(self.activate(mandate),mandate,policy="f"*64)
        with self.assertRaises(ValueError):self.emergency_append(self.activate(mandate),mandate,policy="f"*64)
        with self.assertRaises(ValueError):self.current(final)
    def test_emergency_trigger_is_narrow_and_evidence_reference_required(self):
        first=self.first();mandate=self.register(first)
        raw,lineage=self.activate(mandate);record=c.parse_json(raw)
        record["trigger"]="convenience"
        with self.assertRaises(ValueError):self.emergency_append((c.json_bytes(record),lineage),mandate,policy="f"*64)
        record["trigger"]="permanent_quorum_loss";record["triggerEvidenceRef"]=""
        with self.assertRaises(ValueError):self.emergency_append((c.json_bytes(record),lineage),mandate,policy="f"*64)
    def test_mandate_registration_cannot_change_custody(self):
        first=self.first();raw,lineage=self.mandate(first);record=c.parse_json(raw)
        record["custodyHead"]=self.two;record["historyHash"]=q.history_commitment([self.one,self.two])
        lineage={"recordHashes":[self.one,self.two],"selectedAncestors":[self.two,self.one]}
        with self.assertRaises(ValueError):self.emergency_append((c.json_bytes(record),lineage),first,successor="f"*64)
    def standing_register(self,previous,sequence=2,head=None,inventory=None,prior=None,expiry=8):
        head=head or self.one;inventory=inventory or [self.one]
        raw,lineage=self.candidate(sequence,previous,head,inventory,inventory)
        record=c.parse_json(raw)
        record.update(version="6.0.0",emergencySigningPolicyHash="e"*64,
                      successorSigningPolicyHash="f"*64,mandateRef="constitution-2",
                      trigger="permanent_quorum_loss",previousStandingMandateHash=prior,
                      expiresAtSequence=expiry)
        return self.emergency_append((c.json_bytes(record),lineage),previous,successor="f"*64)
    def standing_control(self,previous,mandate,sequence=3,action="suspend"):
        raw,lineage=self.candidate(sequence,previous,self.one,[self.one],[self.one])
        record=c.parse_json(raw)
        record.update(version="7.0.0",standingMandateHash=mandate,mandateAction=action,
                      actionEvidenceRef="decision-1")
        return self.append((c.json_bytes(record),lineage),previous)
    def standing_activate(self,previous,mandate,sequence=3,head=None,inventory=None):
        head=head or self.one;inventory=inventory or [self.one]
        raw,lineage=self.candidate(sequence,previous,head,inventory,inventory,policy="f"*64)
        record=c.parse_json(raw)
        record.update(version="8.0.0",previousSigningPolicyHash=POLICY,
                      emergencySigningPolicyHash="e"*64,mandatePublicationHash=mandate,
                      trigger="permanent_quorum_loss",triggerEvidenceRef="attestation-1")
        return self.emergency_append((c.json_bytes(record),lineage),previous,policy="f"*64)
    def test_standing_mandate_survives_ordinary_custody_publication(self):
        first=self.first();mandate=self.standing_register(first)
        third=self.append(self.candidate(3,mandate,self.two,[self.one,self.two],[self.two,self.one]),mandate)
        final=self.standing_activate(third,mandate,4,self.two,[self.one,self.two])
        self.assertEqual(p.inspect(c,self.store,final,PIN,"f"*64,q.history_commitment)["sequence"],4)
    def test_standing_suspension_blocks_activation(self):
        first=self.first();mandate=self.standing_register(first)
        suspended=self.standing_control(mandate,mandate)
        with self.assertRaises(ValueError):self.standing_activate(suspended,mandate,4)
    def test_standing_revocation_blocks_activation(self):
        first=self.first();mandate=self.standing_register(first)
        revoked=self.standing_control(mandate,mandate,action="revoke")
        with self.assertRaises(ValueError):self.standing_activate(revoked,mandate,4)
    def test_suspended_mandate_can_be_revoked(self):
        first=self.first();mandate=self.standing_register(first)
        suspended=self.standing_control(mandate,mandate)
        revoked=self.standing_control(suspended,mandate,4,"revoke")
        self.assertEqual(self.current(revoked)["standing"]["status"],"revoked")
    def test_renewal_requires_exact_previous_mandate(self):
        first=self.first();mandate=self.standing_register(first)
        with self.assertRaises(ValueError):self.standing_register(mandate,sequence=3,prior="d"*64)
        renewed=self.standing_register(mandate,sequence=3,prior=mandate)
        with self.assertRaises(ValueError):self.standing_activate(renewed,mandate,4)
        final=self.standing_activate(renewed,renewed,4)
        self.assertEqual(p.inspect(c,self.store,final,PIN,"f"*64,q.history_commitment)["sequence"],4)
    def test_suspended_mandate_requires_fresh_three_policy_renewal(self):
        first=self.first();mandate=self.standing_register(first)
        suspended=self.standing_control(mandate,mandate)
        renewed=self.standing_register(suspended,sequence=4,prior=mandate)
        self.assertEqual(self.current(renewed)["standing"]["status"],"active")
    def test_expired_mandate_refused(self):
        first=self.first();mandate=self.standing_register(first,expiry=3)
        third=self.append(self.candidate(3,mandate,self.two,[self.one,self.two],[self.two,self.one]),mandate)
        with self.assertRaises(ValueError):self.standing_activate(third,mandate,4,self.two,[self.one,self.two])
    def test_expiry_boundary_is_inclusive(self):
        first=self.first();mandate=self.standing_register(first,expiry=3)
        final=self.standing_activate(mandate,mandate,3)
        self.assertEqual(p.inspect(c,self.store,final,PIN,"f"*64,q.history_commitment)["sequence"],3)
    def test_mandate_lifetime_is_bounded(self):
        first=self.first()
        for expiry in (2,35,True):
            with self.assertRaises(ValueError):self.standing_register(first,expiry=expiry)
    def test_standing_activation_cannot_mutate_current_custody(self):
        first=self.first();mandate=self.standing_register(first)
        with self.assertRaises(ValueError):self.standing_activate(mandate,mandate,3,self.two,[self.one,self.two])
    def test_ordinary_policy_succession_invalidates_standing_mandate(self):
        first=self.first();mandate=self.standing_register(first)
        third=self.rotate(self.succession(mandate,sequence=3),mandate)
        state=p.inspect(c,self.store,third,PIN,"f"*64,q.history_commitment)
        self.assertIsNone(state["standing"])
    def test_legacy_mandate_cannot_silently_replace_live_standing_mandate(self):
        first=self.first();mandate=self.standing_register(first)
        raw,lineage=self.mandate(mandate);record=c.parse_json(raw);record["sequence"]=3
        with self.assertRaises(ValueError):
            self.emergency_append((c.json_bytes(record),lineage),mandate,successor="f"*64)
    def compare(self,other,left,right,lp=POLICY,rp=POLICY):
        return p.compare_stores(c,self.store,left,lp,other,right,rp,PIN,q.history_commitment)
    def copy_store(self):
        other=self.root/"copy.sqlite";other.write_bytes(self.store.read_bytes());return other
    def test_reconciliation_identical(self):
        first=self.first();other=self.copy_store()
        before=other.read_bytes()
        result=self.compare(other,first,first)
        self.assertEqual(result["status"],"identical")
        self.assertFalse(result["adoptionAuthorized"])
        self.assertEqual(other.read_bytes(),before)
    def test_reconciliation_right_prefix(self):
        first=self.first();other=self.copy_store()
        second=self.append(self.candidate(2,first,self.two,[self.one,self.two],[self.two,self.one]),first)
        result=self.compare(other,second,first)
        self.assertEqual(result["status"],"right_prefix")
        self.assertEqual(result["leftSuffix"],[second])
        self.assertEqual(result["commonAnchor"],first)
    def test_reconciliation_left_prefix(self):
        first=self.first();other=self.copy_store()
        raw,lineage=self.candidate(2,first,self.two,[self.one,self.two],[self.two,self.one])
        second=p.append_verified(c,other,first,raw,c.sha(raw),PIN,POLICY,lineage,q.history_commitment)
        self.assertEqual(self.compare(other,first,second)["status"],"left_prefix")
    def test_reconciliation_divergence_never_selects_longest(self):
        first=self.first();other=self.copy_store()
        second=self.append(self.candidate(2,first,self.two,[self.one,self.two],[self.two,self.one]),first)
        raw,lineage=self.candidate(2,first,self.three,[self.one,self.three],[self.three,self.one])
        rival=p.append_verified(c,other,first,raw,c.sha(raw),PIN,POLICY,lineage,q.history_commitment)
        result=self.compare(other,second,rival)
        self.assertEqual(result["status"],"divergent")
        self.assertEqual(result["commonSequence"],1)
        self.assertFalse(result["adoptionAuthorized"])
    def test_reconciliation_stale_anchor_refused(self):
        first=self.first();other=self.copy_store()
        second=self.append(self.candidate(2,first,self.two,[self.one,self.two],[self.two,self.one]),first)
        with self.assertRaises(ValueError):self.compare(other,first,first)
        with self.assertRaises(ValueError):self.compare(other,second,second)
    def test_reconciliation_wrong_policy_refused(self):
        first=self.first();other=self.copy_store()
        with self.assertRaises(ValueError):self.compare(other,first,first,rp="f"*64)
    def test_reconciliation_empty_prefix(self):
        other=self.copy_store();first=self.first()
        result=self.compare(other,first,ZERO)
        self.assertEqual(result["status"],"right_prefix")
        self.assertEqual(result["commonSequence"],0)
    def test_reconciliation_cross_scope_refused(self):
        first=self.first()
        a=p.checkpoint_history(c,self.store,first,PIN,POLICY,q.history_commitment)
        with self.assertRaises(ValueError):p.compare_checkpoints(c,a,{**a,"checkpoint":{**PIN,"workbookId":"other"}})
    def test_reconciliation_duplicate_digest_refused(self):
        first=self.first()
        a=p.checkpoint_history(c,self.store,first,PIN,POLICY,q.history_commitment)
        with self.assertRaises(ValueError):p.compare_checkpoints(c,a,{**a,"hashes":[first,first]})
    def test_reconciliation_policy_succession_prefix(self):
        first=self.first();other=self.copy_store()
        second=self.rotate(self.succession(first),first)
        result=self.compare(other,second,first,lp="f"*64)
        self.assertEqual(result["status"],"right_prefix")
        self.assertFalse(result["signaturesReverified"])
    def test_tampered_persisted_record_refused(self):
        first=self.first()
        with sqlite3.connect(self.store) as conn:
            conn.execute("DROP TRIGGER publications_no_update")
            conn.execute("UPDATE publications SET raw=?",(b"{}",))
        with self.assertRaises(ValueError):self.current(first)


if __name__=="__main__":unittest.main()
