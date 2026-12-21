"""Synthetic real-GnuPG fencing qualification; no remote voters or live writes."""
import importlib.util
from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from concurrent.futures import ThreadPoolExecutor

spec=importlib.util.spec_from_file_location("fence",Path(__file__).resolve().with_name("writer-fencing.py"))
f=importlib.util.module_from_spec(spec);spec.loader.exec_module(f)
core=f.core
PIN={"institutionId":"fictional","workbookId":"workbook","manifestHash":"a"*64,"requiredKinds":["readme"]}


class FencingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp=tempfile.TemporaryDirectory(prefix="oci-fencing-test-");cls.addClassCleanup(tmp.cleanup)
        cls.root=Path(tmp.name);cls.homes={}
        for i in range(10):
            home=cls.root/("key%d"%i);home.mkdir(mode=0o700)
            cls.addClassCleanup(lambda h=home:subprocess.run(["gpgconf","--homedir",str(h),"--kill","all"],capture_output=True))
            cls.gpg(home,"--pinentry-mode","loopback","--passphrase","","--quick-generate-key",
                    "fence%d@example.invalid"%i,"rsa2048","sign","1d")
            key=next(l.split(":")[9] for l in cls.gpg(home,"--with-colons","--list-keys").decode().splitlines() if l.startswith("fpr:"))
            cls.homes[key]=home
        cls.keys=sorted(cls.homes)[:6];cls.guardians=sorted(cls.homes)[6:];cls.guard=cls.guardians[-1]
        cls.public=b"".join(cls.gpg(cls.homes[k],"--export",k) for k in cls.keys)
    @staticmethod
    def gpg(home,*args):
        return subprocess.run(["gpg","--no-options","--homedir",str(home),"--batch","--no-tty","--disable-dirmngr",*args],
                              capture_output=True,check=True,timeout=30).stdout
    def setUp(self):
        tmp=tempfile.TemporaryDirectory(dir=self.root);self.addCleanup(tmp.cleanup);self.dir=Path(tmp.name)
        self.voters=self.keys[:4];self.writers=self.keys[4:]
        self.config={"version":"1.0.0","purpose":"oci-writer-fencing-policy","checkpoint":PIN,
            "epochHash":"b"*64,"genesisHash":"c"*64,"exerciseHash":"d"*64,"voters":self.voters,
            "writers":self.writers,"publicKeysHash":core.sha(self.public),"threshold":3,"scope":"synthetic-fencing-only"}
        self.config_path=self.dir/"config.json";self.config_path.write_bytes(core.json_bytes(self.config))
        self.public_path=self.dir/"public.gpg";self.public_path.write_bytes(self.public)
        self.policy=f.load_config(SimpleNamespace(config=self.config_path,config_hash=core.sha(self.config_path.read_bytes()),public_keys=self.public_path),PIN)
        self.stores={}
        for i,k in enumerate(self.voters):
            path=self.dir/("voter%d.sqlite"%i);f.initialize_voter(path,self.policy,k);self.stores[k]=path
        self.chain=self.dir/"chain.json";self.chain.write_bytes(core.json_bytes([]))
        self.sink=self.dir/"sink.sqlite";f.initialize_sink(self.sink,self.policy);self.counter=0
    def guarded(self):
        public=self.public+self.gpg(self.homes[self.guard],"--export",self.guard)
        self.public_path.write_bytes(public)
        self.config.update(version="2.0.0",reservationAuthority=self.guard,publicKeysHash=core.sha(public))
        self.config_path.write_bytes(core.json_bytes(self.config))
        self.policy=f.load_config(SimpleNamespace(config=self.config_path,config_hash=core.sha(self.config_path.read_bytes()),public_keys=self.public_path),PIN)
        for i,k in enumerate(self.voters):
            path=self.dir/("guarded-voter%d.sqlite"%i);f.initialize_voter(path,self.policy,k);self.stores[k]=path
        self.sink=self.dir/"guarded-sink.sqlite";f.initialize_sink(self.sink,self.policy)
        self.guard_store=self.dir/"reservation-authority.sqlite";f.initialize_reservation_authority(self.guard_store,self.policy)
        self.receipts={}
    def threshold_guarded(self):
        public=self.public+b"".join(self.gpg(self.homes[k],"--export",k) for k in self.guardians)
        self.public_path.write_bytes(public)
        self.config.update(version="3.0.0",reservationGuardians=self.guardians,reservationThreshold=3,publicKeysHash=core.sha(public))
        self.config_path.write_bytes(core.json_bytes(self.config))
        self.policy=f.load_config(SimpleNamespace(config=self.config_path,config_hash=core.sha(self.config_path.read_bytes()),public_keys=self.public_path),PIN)
        for i,k in enumerate(self.voters):
            path=self.dir/("threshold-voter%d.sqlite"%i);f.initialize_voter(path,self.policy,k);self.stores[k]=path
        self.sink=self.dir/"threshold-sink.sqlite";f.initialize_sink(self.sink,self.policy)
        self.guard_stores={}
        for i,k in enumerate(self.guardians):
            path=self.dir/("guardian%d.sqlite"%i);f.initialize_reservation_authority(path,self.policy,k);self.guard_stores[k]=path
        self.receipts={}
    def guardian_vote(self,path,writer_sig,voter,guardian):
        self.counter+=1;dest=self.dir/("guardian-vote-%d.sig"%self.counter)
        f.issue_guardian_vote(SimpleNamespace(proposal=path,proposal_hash=core.sha(path.read_bytes()),writer_signature=writer_sig,
            voter=voter,guardian=guardian,chain=self.chain,reservation_store=self.guard_stores[guardian],
            gpg_home=self.homes[guardian],destination=dest),self.policy)
        return dest
    def guardian_receipt(self,path,writer_sig,voter,votes):
        self.counter+=1;dest=self.dir/("guardian-receipt-%d.json"%self.counter)
        f.assemble_reservation(SimpleNamespace(proposal=path,proposal_hash=core.sha(path.read_bytes()),writer_signature=writer_sig,
            voter=voter,chain=self.chain,guardian_vote=votes,destination=dest),self.policy)
        return dest
    def reserve_external(self,path,writer_sig,key):
        self.counter+=1;dest=self.dir/("reservation-%d.json"%self.counter)
        f.issue_reservation(SimpleNamespace(proposal=path,proposal_hash=core.sha(path.read_bytes()),writer_signature=writer_sig,
            voter=key,chain=self.chain,reservation_store=self.guard_store,gpg_home=self.homes[self.guard],destination=dest),self.policy)
        return dest
    def sign(self,path,key):
        self.counter+=1;target=self.dir/("signature-%d.sig"%self.counter)
        self.gpg(self.homes[key],"--pinentry-mode","loopback","--passphrase","","--local-user",key+"!",
                 "--digest-algo","SHA256","--output",str(target),"--detach-sign",str(path))
        return target
    def propose(self,state,writer,action,operation=None,term=None):
        self.counter+=1;path=self.dir/("proposal-%d.json"%self.counter)
        p={"version":"1.0.0","purpose":"oci-fenced-writer-proposal","configHash":self.policy.hash,
           **{k:self.config[k] for k in ("epochHash","genesisHash","exerciseHash")},"slot":state["slot"]+1,
           "previousHash":state["head"],"term":state["term"]+(action=="handover") if term is None else term,
           "writer":writer,"action":action,"operationHash":operation}
        path.write_bytes(core.json_bytes(p))
        return path,self.sign(path,writer)
    def vote(self,path,writer_sig,key):
        self.counter+=1;dest=self.dir/("vote-%d.sig"%self.counter)
        reservation=None
        if self.config["version"]=="2.0.0":reservation=self.reserve_external(path,writer_sig,key)
        if self.config["version"]=="3.0.0":
            reservation=self.guardian_receipt(path,writer_sig,key,[self.guardian_vote(path,writer_sig,key,g) for g in self.guardians[:3]])
        f.issue_vote(SimpleNamespace(proposal=path,proposal_hash=core.sha(path.read_bytes()),writer_signature=writer_sig,
            voter_store=self.stores[key],voter=key,chain=self.chain,gpg_home=self.homes[key],destination=dest,reservation=reservation),self.policy)
        if reservation is not None:self.receipts[dest]=reservation
        return dest
    def certify(self,path,writer_sig,votes):
        self.counter+=1;cert=self.dir/("cert-%d.json"%self.counter)
        reservations=[self.receipts[v] for v in votes] if self.config["version"] in ("2.0.0","3.0.0") else None
        f.assemble_certificate(SimpleNamespace(chain=self.chain,proposal=path,proposal_hash=core.sha(path.read_bytes()),
            writer_signature=writer_sig,vote=votes,reservation=reservations,destination=cert),self.policy)
        return cert
    def commit(self,cert,expected):
        result=f.commit_certificate(SimpleNamespace(certificate=cert,certificate_hash=core.sha(cert.read_bytes()),
                         expected_head=expected,sink=self.sink),self.policy)
        chain=core.parse_json(self.chain.read_bytes());chain.append(f.encode(cert.read_bytes()))
        self.chain.write_bytes(core.json_bytes(chain))
        return f.replay_chain(self.chain,self.policy)[0],result
    def grant(self):
        path,ws=self.propose(f.initial(),self.writers[0],"handover")
        cert=self.certify(path,ws,[self.vote(path,ws,k) for k in self.voters[:3]])
        return self.commit(cert,f.ZERO)[0],cert
    def test_handover_and_stale_writer_refusal(self):
        state,first=self.grant()
        path,ws=self.propose(state,self.writers[1],"handover")
        cert=self.certify(path,ws,[self.vote(path,ws,k) for k in self.voters[1:]])
        next_state,result=self.commit(cert,state["head"])
        self.assertEqual(result["term"],2);self.assertFalse(result["writeAuthorityGranted"])
        stale,ss=self.propose(next_state,self.writers[0],"write","e"*64)
        with self.assertRaises(ValueError):self.vote(stale,ss,self.voters[0])
        valid,vs=self.propose(next_state,self.writers[1],"write","e"*64)
        cert=self.certify(valid,vs,[self.vote(valid,vs,k) for k in self.voters[:3]])
        final,result=self.commit(cert,next_state["head"])
        self.assertIn("e"*64,final["operations"])
        dup,ds=self.propose(final,self.writers[1],"write","e"*64)
        with self.assertRaises(ValueError):self.vote(dup,ds,self.voters[0])
        with self.assertRaises(ValueError):f.commit_certificate(SimpleNamespace(certificate=first,certificate_hash=core.sha(first.read_bytes()),expected_head=f.ZERO,sink=self.sink),self.policy)
    def test_partition_and_equivocation_refused_after_reopen(self):
        a,sa=self.propose(f.initial(),self.writers[0],"handover")
        b,sb=self.propose(f.initial(),self.writers[1],"handover")
        av=[self.vote(a,sa,k) for k in self.voters[:2]]
        bv=[self.vote(b,sb,k) for k in self.voters[2:]]
        with self.assertRaises(ValueError):self.certify(a,sa,av)
        with self.assertRaises(ValueError):self.certify(b,sb,bv)
        with self.assertRaises(ValueError):self.vote(b,sb,self.voters[0])
        retry=self.vote(a,sa,self.voters[0])
        with self.assertRaises(ValueError):self.certify(a,sa,[av[0],av[1],retry])
    def test_quorum_intersection_blocks_competing_certificate(self):
        a,sa=self.propose(f.initial(),self.writers[0],"handover")
        b,sb=self.propose(f.initial(),self.writers[1],"handover")
        av=[self.vote(a,sa,k) for k in self.voters[:3]]
        self.certify(a,sa,av)
        self.vote(b,sb,self.voters[3])
        for k in self.voters[:3]:
            with self.assertRaises(ValueError):self.vote(b,sb,k)
        forged=self.sign(b,self.writers[0])
        with self.assertRaises(ValueError):self.certify(b,sb,[forged,av[0],av[1]])
    def test_concurrent_vote_reservation_has_one_winner(self):
        a,sa=self.propose(f.initial(),self.writers[0],"handover")
        b,sb=self.propose(f.initial(),self.writers[1],"handover")
        def reserve(pair):
            try:
                f.reserve_vote(self.stores[self.voters[0]],self.policy,self.voters[0],self.chain,
                               pair[0].read_bytes(),pair[1].read_bytes());return True
            except ValueError:return False
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(reserve,[(a,sa),(b,sb)])),[False,True])
    def test_concurrent_sink_compare_and_swap_has_one_winner(self):
        path,ws=self.propose(f.initial(),self.writers[0],"handover")
        cert=self.certify(path,ws,[self.vote(path,ws,k) for k in self.voters[:3]])
        args=SimpleNamespace(certificate=cert,certificate_hash=core.sha(cert.read_bytes()),expected_head=f.ZERO,sink=self.sink)
        def apply(_):
            try:f.commit_certificate(args,self.policy);return True
            except ValueError:return False
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(apply,range(2))),[False,True])
    def test_wrong_writer_proof_and_config_pin_refused(self):
        path,ws=self.propose(f.initial(),self.writers[0],"handover")
        forged=self.sign(path,self.writers[1])
        with self.assertRaises(ValueError):self.vote(path,forged,self.voters[0])
        with self.assertRaises(ValueError):f.load_config(SimpleNamespace(config=self.config_path,config_hash="f"*64,public_keys=self.public_path),PIN)


    def test_guarded_voter_snapshot_rollback_and_clone_refused(self):
        import shutil
        self.guarded();key=self.voters[0];store=self.stores[key]
        backup=self.dir/"voter-backup.sqlite";shutil.copyfile(store,backup)
        a,sa=self.propose(f.initial(),self.writers[0],"handover")
        b,sb=self.propose(f.initial(),self.writers[1],"handover")
        av=self.vote(a,sa,key)
        shutil.copyfile(backup,store)
        with self.assertRaises(ValueError):self.vote(b,sb,key)
        clone=self.dir/"cloned-voter.sqlite";shutil.copyfile(backup,clone);self.stores[key]=clone
        with self.assertRaises(ValueError):self.vote(b,sb,key)
        retry=self.vote(a,sa,key)
        self.assertTrue(retry.exists());self.assertTrue(av.exists())
        cert=self.certify(a,sa,[retry,*[self.vote(a,sa,k) for k in self.voters[1:3]]])
        state,result=self.commit(cert,f.ZERO)
        self.assertEqual(state["writer"],self.writers[0]);self.assertFalse(result["writeAuthorityGranted"])
    def test_guarded_certificate_rejects_bare_signatures_and_mismatched_receipts(self):
        self.guarded()
        a,sa=self.propose(f.initial(),self.writers[0],"handover")
        votes=[self.vote(a,sa,k) for k in self.voters[:3]]
        cert=self.certify(a,sa,votes);raw=core.parse_json(cert.read_bytes())
        omitted={k:v for k,v in raw.items() if k!="reservations"};omitted["version"]="1.0.0"
        with self.assertRaises(ValueError):f.verify_certificate(core.json_bytes(omitted),self.policy,f.initial())
        raw["reservations"][2]=raw["reservations"][0]
        with self.assertRaises(ValueError):f.verify_certificate(core.json_bytes(raw),self.policy,f.initial())
        raw=core.parse_json(cert.read_bytes())
        b,sb=self.propose(f.initial(),self.writers[1],"handover")
        # Compromised voter keys can directly sign a conflicting proposal,
        # but cannot reuse the original guard receipts for that proposal.
        raw.update(proposal=f.encode(b.read_bytes()),writerSignature=f.encode(sb.read_bytes()),
                   votes=[f.encode(self.sign(b,k).read_bytes()) for k in self.voters[:3]])
        with self.assertRaises(ValueError):f.verify_certificate(core.json_bytes(raw),self.policy,f.initial())
    def test_guarded_authority_concurrent_reservation_has_one_winner(self):
        self.guarded();key=self.voters[0]
        a,sa=self.propose(f.initial(),self.writers[0],"handover")
        b,sb=self.propose(f.initial(),self.writers[1],"handover")
        def reserve(pair):
            try:f.reserve_external(self.guard_store,self.policy,key,self.chain,pair[0].read_bytes(),pair[1].read_bytes());return True
            except ValueError:return False
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(reserve,[(a,sa),(b,sb)])),[False,True])
    def test_guarded_stale_chain_and_missing_authority_refused(self):
        self.guarded();state,_=self.grant()
        path,ws=self.propose(state,self.writers[1],"handover")
        receipt=self.reserve_external(path,ws,self.voters[0])
        self.assertTrue(receipt.exists())
        old=self.dir/"old-chain.json";old.write_bytes(core.json_bytes([]))
        a,sa=self.propose(f.initial(),self.writers[1],"handover")
        with self.assertRaises(ValueError):f.reserve_external(self.guard_store,self.policy,self.voters[3],old,a.read_bytes(),sa.read_bytes())
        args=SimpleNamespace(proposal=path,proposal_hash=core.sha(path.read_bytes()),writer_signature=ws,
            voter_store=self.stores[self.voters[0]],voter=self.voters[0],chain=self.chain,
            gpg_home=self.homes[self.voters[0]],destination=self.dir/"unguarded.sig")
        with self.assertRaises(ValueError):f.issue_vote(args,self.policy)
        self.assertFalse(args.destination.exists())


    def test_threshold_guardians_end_to_end_handover(self):
        self.threshold_guarded()
        state,_=self.grant()
        path,ws=self.propose(state,self.writers[1],"handover")
        cert=self.certify(path,ws,[self.vote(path,ws,k) for k in self.voters[1:]])
        state,result=self.commit(cert,state["head"])
        self.assertEqual(state["term"],2);self.assertFalse(result["writeAuthorityGranted"])
    def test_threshold_guardians_one_rollback_cannot_equivocate(self):
        import shutil
        self.threshold_guarded();voter=self.voters[0];guardian=self.guardians[0]
        backup=self.dir/"guard-backup.sqlite";shutil.copyfile(self.guard_stores[guardian],backup)
        a,sa=self.propose(f.initial(),self.writers[0],"handover")
        b,sb=self.propose(f.initial(),self.writers[1],"handover")
        av=[self.guardian_vote(a,sa,voter,g) for g in self.guardians[:3]]
        self.guardian_receipt(a,sa,voter,av)
        shutil.copyfile(backup,self.guard_stores[guardian])
        bv=[self.guardian_vote(b,sb,voter,g) for g in (guardian,self.guardians[3])]
        for g in self.guardians[1:3]:
            with self.assertRaises(ValueError):self.guardian_vote(b,sb,voter,g)
        with self.assertRaises(ValueError):self.guardian_receipt(b,sb,voter,bv)
        with self.assertRaises(ValueError):self.guardian_receipt(b,sb,voter,[bv[0],bv[1],bv[0]])
    def test_threshold_guardians_partition_and_mismatched_voter_refused(self):
        self.threshold_guarded();voter=self.voters[0]
        a,sa=self.propose(f.initial(),self.writers[0],"handover")
        b,sb=self.propose(f.initial(),self.writers[1],"handover")
        av=[self.guardian_vote(a,sa,voter,g) for g in self.guardians[:2]]
        bv=[self.guardian_vote(b,sb,voter,g) for g in self.guardians[2:]]
        with self.assertRaises(ValueError):self.guardian_receipt(a,sa,voter,av)
        with self.assertRaises(ValueError):self.guardian_receipt(b,sb,voter,bv)
        with self.assertRaises(ValueError):self.guardian_receipt(a,sa,self.voters[1],[av[0],av[1],bv[0]])
    def test_threshold_guardians_config_and_legacy_receipt_refused(self):
        self.threshold_guarded();voter=self.voters[0]
        a,sa=self.propose(f.initial(),self.writers[0],"handover")
        record=core.json_bytes(f.reservation_event(self.policy,voter,core.parse_json(a.read_bytes()),a.read_bytes()))
        data=self.dir/"record.json";data.write_bytes(record)
        proof=self.sign(data,self.guard)
        legacy=core.json_bytes({"version":"1.0.0","reservation":f.encode(record),"signature":f.encode(proof.read_bytes())})
        with self.assertRaises(ValueError):f.verify_reservation(legacy,self.policy,core.parse_json(a.read_bytes()),a.read_bytes(),voter)
        self.config["reservationThreshold"]=2;self.config_path.write_bytes(core.json_bytes(self.config))
        with self.assertRaises(ValueError):f.load_config(SimpleNamespace(config=self.config_path,
            config_hash=core.sha(self.config_path.read_bytes()),public_keys=self.public_path),PIN)
    def test_threshold_guardian_store_identity_and_unavailable_quorum(self):
        self.threshold_guarded();voter=self.voters[0]
        a,sa=self.propose(f.initial(),self.writers[0],"handover")
        g=self.guardians[0]
        with self.assertRaises(ValueError):f.reserve_external(self.guard_stores[g],self.policy,voter,self.chain,a.read_bytes(),sa.read_bytes(),self.guardians[1])
        votes=[self.guardian_vote(a,sa,voter,k) for k in self.guardians[1:]]
        receipt=self.guardian_receipt(a,sa,voter,votes)
        self.assertEqual(f.verify_reservation(receipt.read_bytes(),self.policy,core.parse_json(a.read_bytes()),a.read_bytes()),voter)


if __name__=="__main__":unittest.main()
