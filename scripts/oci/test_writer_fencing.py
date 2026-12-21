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
program_spec=importlib.util.spec_from_file_location("oci_integrated_program",Path(__file__).resolve().with_name("integrated-programme.py"))
program=importlib.util.module_from_spec(program_spec);program_spec.loader.exec_module(program)
witness_spec=importlib.util.spec_from_file_location("oci_anchor_witness",Path(__file__).resolve().with_name("anchor-witness.py"))
witness=importlib.util.module_from_spec(witness_spec);witness_spec.loader.exec_module(witness)
PIN={"institutionId":"fictional","workbookId":"workbook","manifestHash":"a"*64,"requiredKinds":["readme"]}


class FencingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp=tempfile.TemporaryDirectory(prefix="oci-fencing-test-");cls.addClassCleanup(tmp.cleanup)
        cls.root=Path(tmp.name);cls.homes={}
        for i in range(25):
            home=cls.root/("key%d"%i);home.mkdir(mode=0o700)
            cls.addClassCleanup(lambda h=home:subprocess.run(["gpgconf","--homedir",str(h),"--kill","all"],capture_output=True))
            cls.gpg(home,"--pinentry-mode","loopback","--passphrase","","--quick-generate-key",
                    "fence%d@example.invalid"%i,"rsa2048","sign","1d")
            key=next(l.split(":")[9] for l in cls.gpg(home,"--with-colons","--list-keys").decode().splitlines() if l.startswith("fpr:"))
            cls.homes[key]=home
        cls.keys=sorted(cls.homes)[:6];cls.guardians=sorted(cls.homes)[6:10];cls.replacement=sorted(cls.homes)[10];cls.replacement2=sorted(cls.homes)[11];cls.guard=cls.guardians[-1]
        cls.anchor_keys=sorted(cls.homes)[12:16];cls.review_keys=sorted(cls.homes)[16:19]
        cls.deep_replacements=sorted(cls.homes)[19:25]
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
        if self.config["version"] in ("3.0.0","4.0.0"):
            reservation=self.guardian_receipt(path,writer_sig,key,[self.guardian_vote(path,writer_sig,key,g) for g in self.guardians[:3]])
        f.issue_vote(SimpleNamespace(proposal=path,proposal_hash=core.sha(path.read_bytes()),writer_signature=writer_sig,
            voter_store=self.stores[key],voter=key,chain=self.chain,gpg_home=self.homes[key],destination=dest,reservation=reservation),self.policy)
        if reservation is not None:self.receipts[dest]=reservation
        return dest
    def certify(self,path,writer_sig,votes):
        self.counter+=1;cert=self.dir/("cert-%d.json"%self.counter)
        reservations=[self.receipts[v] for v in votes] if self.config["version"] in ("2.0.0","3.0.0","4.0.0") else None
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


    def membership_fixture(self,operation_hash="e"*64):
        self.threshold_guarded();state,_=self.grant()
        path,ws=self.propose(state,self.writers[0],"write",operation_hash)
        cert=self.certify(path,ws,[self.vote(path,ws,k) for k in self.voters[:3]])
        state,_=self.commit(cert,state["head"])
        old=self.policy;previous_chain=self.chain.read_bytes()
        old_config=self.config_path.read_bytes();old_public=self.public_path.read_bytes()
        retired=self.guardians[0];new_guardians=sorted(self.guardians[1:]+[self.replacement])
        public=self.public+b"".join(self.gpg(self.homes[k],"--export",k) for k in new_guardians)
        config={**self.config,"version":"4.0.0","reservationGuardians":new_guardians,"publicKeysHash":core.sha(public),
                "previousConfigHash":old.hash,"previousHead":state["head"],"previousSlot":state["slot"],
                "previousTerm":state["term"],"retiredGuardians":[retired]}
        new_config=self.dir/"successor-config.json";new_config.write_bytes(core.json_bytes(config))
        new_public=self.dir/"successor-public.gpg";new_public.write_bytes(public)
        successor=SimpleNamespace(config=config,hash=core.sha(new_config.read_bytes()),public=public)
        path,ws=self.propose(state,self.writers[0],"reconfigure",successor.hash,term=state["term"]+1)
        boundary=self.certify(path,ws,[self.vote(path,ws,k) for k in self.voters[:3]])
        sealed,result=self.commit(boundary,state["head"]);self.assertTrue(sealed["sealed"])
        self.assertTrue(result["configurationSealed"])
        ack=self.dir/"incoming-ack.json"
        ack.write_bytes(f.transition_ack(old,successor,path.read_bytes(),boundary.read_bytes()))
        package={"version":"1.0.0","previousConfig":f.encode(old_config),"previousPublic":f.encode(old_public),
            "previousChain":f.encode(previous_chain),"boundary":f.encode(boundary.read_bytes()),
            "incomingGuardianVotes":[f.encode(self.sign(ack,k).read_bytes()) for k in new_guardians[:3]],
            "incomingVoterVotes":[f.encode(self.sign(ack,k).read_bytes()) for k in self.voters[:3]]}
        proof=self.dir/"transition-package.json";proof.write_bytes(core.json_bytes(package))
        inputs=SimpleNamespace(config=new_config,config_hash=successor.hash,public_keys=new_public,
                               transition_package=proof,transition_package_hash=core.sha(proof.read_bytes()))
        return old,sealed,config,inputs,boundary,retired
    def activate_candidate_fixture(self,inputs,config,label):
        self.policy=f.load_config(inputs,PIN);self.config=config
        self.config_path=inputs.config;self.public_path=inputs.public_keys
        self.guardians=config["reservationGuardians"]
        self.chain=self.dir/(label+"-chain.json");self.chain.write_bytes(core.json_bytes([]))
        self.sink=self.dir/(label+"-sink.sqlite");f.initialize_sink(self.sink,self.policy)
        for i,k in enumerate(self.voters):
            path=self.dir/("%s-voter%d.sqlite"%(label,i));f.initialize_voter(path,self.policy,k);self.stores[k]=path
        for i,k in enumerate(self.guardians):
            path=self.dir/("%s-guardian%d.sqlite"%(label,i));f.initialize_reservation_authority(path,self.policy,k);self.guard_stores[k]=path
        return f.initial(self.policy)
    def test_membership_transition_preserves_history_and_fences_old_guardian(self):
        old,sealed,config,inputs,boundary,retired=self.membership_fixture()
        old_path,old_ws=self.propose(sealed,self.writers[0],"write","f"*64)
        with self.assertRaises(ValueError):self.vote(old_path,old_ws,self.voters[0])
        seed=self.activate_candidate_fixture(inputs,config,"successor")
        self.assertEqual(seed["head"],sealed["head"])
        self.assertIn("e"*64,seed["operations"]);self.assertFalse(seed["sealed"])
        dup,ds=self.propose(seed,self.writers[0],"write","e"*64)
        with self.assertRaises(ValueError):self.vote(dup,ds,self.voters[0])
        path,ws=self.propose(seed,self.writers[0],"write","f"*64)
        with self.assertRaises(ValueError):f.reservation_signer(self.policy,retired)
        cert=self.certify(path,ws,[self.vote(path,ws,k) for k in self.voters[:3]])
        final,result=self.commit(cert,seed["head"])
        self.assertEqual(final["slot"],sealed["slot"]+1);self.assertEqual(final["term"],sealed["term"])
        self.assertEqual(final["operations"],{"e"*64,"f"*64})
    def test_membership_transition_missing_joint_approval_or_boundary_refused(self):
        _,_,_,inputs,_,_=self.membership_fixture()
        with self.assertRaises(ValueError):f.load_config(SimpleNamespace(config=inputs.config,config_hash=inputs.config_hash,public_keys=inputs.public_keys),PIN)
        original=core.parse_json(inputs.transition_package.read_bytes())
        for field in ("incomingGuardianVotes","incomingVoterVotes"):
            changed={**original,field:original[field][:2]}
            inputs.transition_package.write_bytes(core.json_bytes(changed));inputs.transition_package_hash=core.sha(inputs.transition_package.read_bytes())
            with self.assertRaises(ValueError):f.load_config(inputs,PIN)
        changed={**original,"previousChain":f.encode(core.json_bytes([]))}
        inputs.transition_package.write_bytes(core.json_bytes(changed));inputs.transition_package_hash=core.sha(inputs.transition_package.read_bytes())
        with self.assertRaises(ValueError):f.load_config(inputs,PIN)
    def test_membership_transition_competing_config_and_reintroduced_guard_refused(self):
        _,_,config,inputs,_,retired=self.membership_fixture()
        changed={**config,"reservationGuardians":sorted(config["reservationGuardians"][1:]+[retired])}
        public=self.public+b"".join(self.gpg(self.homes[k],"--export",k) for k in changed["reservationGuardians"])
        changed["publicKeysHash"]=core.sha(public)
        inputs.config.write_bytes(core.json_bytes(changed));inputs.config_hash=core.sha(inputs.config.read_bytes());inputs.public_keys.write_bytes(public)
        with self.assertRaises(ValueError):f.load_config(inputs,PIN)


    def recursive_membership_fixture(self,reintroduce=False,omit_retirement=False):
        _,_,config,first,_,first_retired=self.membership_fixture()
        state=self.activate_candidate_fixture(first,config,"first-generation")
        path,ws=self.propose(state,self.writers[0],"write","f"*64)
        cert=self.certify(path,ws,[self.vote(path,ws,k) for k in self.voters[:3]])
        state,_=self.commit(cert,state["head"])
        old=self.policy;previous_chain=self.chain.read_bytes()
        previous_proof=first.transition_package.read_bytes()
        second_retired=self.guardians[0]
        replacement=first_retired if reintroduce else self.replacement2
        new_guardians=sorted(self.guardians[1:]+[replacement])
        public=self.public+b"".join(self.gpg(self.homes[k],"--export",k) for k in new_guardians)
        retired=sorted([second_retired] if omit_retirement else [first_retired,second_retired])
        config={**self.config,"reservationGuardians":new_guardians,"publicKeysHash":core.sha(public),
                "previousConfigHash":old.hash,"previousHead":state["head"],"previousSlot":state["slot"],
                "previousTerm":state["term"],"retiredGuardians":retired}
        new_config=self.dir/"second-config.json";new_config.write_bytes(core.json_bytes(config))
        new_public=self.dir/"second-public.gpg";new_public.write_bytes(public)
        successor=SimpleNamespace(config=config,hash=core.sha(new_config.read_bytes()),public=public)
        path,ws=self.propose(state,self.writers[0],"reconfigure",successor.hash,term=state["term"]+1)
        boundary=self.certify(path,ws,[self.vote(path,ws,k) for k in self.voters[:3]])
        sealed,_=self.commit(boundary,state["head"])
        ack=self.dir/"second-ack.json";ack.write_bytes(f.transition_ack(old,successor,path.read_bytes(),boundary.read_bytes()))
        package={"version":"2.0.0","previousConfig":f.encode(first.config.read_bytes()),
            "previousPublic":f.encode(first.public_keys.read_bytes()),"previousChain":f.encode(previous_chain),
            "previousTransition":f.encode(previous_proof),"previousTransitionHash":core.sha(previous_proof),
            "boundary":f.encode(boundary.read_bytes()),
            "incomingGuardianVotes":[f.encode(self.sign(ack,k).read_bytes()) for k in new_guardians[:3]],
            "incomingVoterVotes":[f.encode(self.sign(ack,k).read_bytes()) for k in self.voters[:3]]}
        proof=self.dir/"second-transition.json";proof.write_bytes(core.json_bytes(package))
        inputs=SimpleNamespace(config=new_config,config_hash=successor.hash,public_keys=new_public,
                               transition_package=proof,transition_package_hash=core.sha(proof.read_bytes()))
        return config,inputs,sealed,first_retired,second_retired
    def test_recursive_membership_retains_complete_history(self):
        config,inputs,sealed,retired1,retired2=self.recursive_membership_fixture()
        seed=self.activate_candidate_fixture(inputs,config,"second-generation")
        self.assertEqual(self.policy.membership_generation,2)
        self.assertEqual(set(self.policy.retired_guardians),{retired1,retired2})
        self.assertEqual(seed["operations"],{"e"*64,"f"*64})
        self.assertEqual(seed["head"],sealed["head"])
        for key in (retired1,retired2):
            with self.assertRaises(ValueError):f.reservation_signer(self.policy,key)
        path,ws=self.propose(seed,self.writers[0],"write","1"*64)
        cert=self.certify(path,ws,[self.vote(path,ws,k) for k in self.voters[:3]])
        state,result=self.commit(cert,seed["head"])
        self.assertEqual(state["operations"],{"e"*64,"f"*64,"1"*64})
        self.assertEqual(result["membershipGeneration"],2)
    def test_recursive_membership_signed_reintroduction_refused(self):
        _,inputs,_,_,_=self.recursive_membership_fixture(reintroduce=True)
        with self.assertRaises(ValueError):f.load_config(inputs,PIN)
    def test_recursive_membership_signed_retirement_omission_refused(self):
        _,inputs,_,_,_=self.recursive_membership_fixture(omit_retirement=True)
        with self.assertRaises(ValueError):f.load_config(inputs,PIN)
    def next_membership_fixture(self,prior,replacement,label):
        old=self.policy;state,_,_=f.replay_chain(self.chain,old)
        previous_chain=self.chain.read_bytes()
        retired=self.guardians[0];new_guardians=sorted(self.guardians[1:]+[replacement])
        public=self.public+b"".join(self.gpg(self.homes[k],"--export",k) for k in new_guardians)
        config={**self.config,"version":"4.0.0","reservationGuardians":new_guardians,"publicKeysHash":core.sha(public),
                "previousConfigHash":old.hash,"previousHead":state["head"],"previousSlot":state["slot"],
                "previousTerm":state["term"],"retiredGuardians":sorted(set(old.retired_guardians)|{retired})}
        new_config=self.dir/(label+"-config.json");new_config.write_bytes(core.json_bytes(config))
        new_public=self.dir/(label+"-public.gpg");new_public.write_bytes(public)
        successor=SimpleNamespace(config=config,hash=core.sha(new_config.read_bytes()),public=public)
        path,ws=self.propose(state,self.writers[0],"reconfigure",successor.hash,term=state["term"]+1)
        boundary=self.certify(path,ws,[self.vote(path,ws,k) for k in self.voters[:3]])
        sealed,result=self.commit(boundary,state["head"])
        self.assertTrue(result["configurationSealed"])
        ack=self.dir/(label+"-ack.json");ack.write_bytes(f.transition_ack(old,successor,path.read_bytes(),boundary.read_bytes()))
        previous_proof=prior.transition_package.read_bytes()
        package={"version":"2.0.0","previousConfig":f.encode(prior.config.read_bytes()),
            "previousPublic":f.encode(prior.public_keys.read_bytes()),"previousChain":f.encode(previous_chain),
            "previousTransition":f.encode(previous_proof),"previousTransitionHash":core.sha(previous_proof),
            "boundary":f.encode(boundary.read_bytes()),
            "incomingGuardianVotes":[f.encode(self.sign(ack,k).read_bytes()) for k in new_guardians[:3]],
            "incomingVoterVotes":[f.encode(self.sign(ack,k).read_bytes()) for k in self.voters[:3]]}
        proof=self.dir/(label+"-transition.json");proof.write_bytes(core.json_bytes(package))
        inputs=SimpleNamespace(config=new_config,config_hash=successor.hash,public_keys=new_public,
                               transition_package=proof,transition_package_hash=core.sha(proof.read_bytes()))
        return config,inputs,sealed,retired
    def test_membership_all_eight_generations_and_ceiling(self):
        config,inputs,sealed,first,second=self.recursive_membership_fixture()
        seed=self.activate_candidate_fixture(inputs,config,"depth-2")
        retired={first,second}
        self.assertEqual(seed["operations"],{"e"*64,"f"*64})
        for generation,replacement in enumerate(self.deep_replacements,3):
            with self.subTest(generation=generation):
                config,inputs,sealed,key=self.next_membership_fixture(inputs,replacement,"boundary-%d"%generation)
                retired.add(key)
                seed=self.activate_candidate_fixture(inputs,config,"depth-%d"%generation)
                self.assertEqual(self.policy.membership_generation,generation)
                self.assertEqual(set(self.policy.retired_guardians),retired)
                self.assertEqual(seed["operations"],{"e"*64,"f"*64})
                self.assertEqual(seed["head"],sealed["head"])
                self.assertEqual(seed["slot"],sealed["slot"])
                self.assertEqual(seed["term"],sealed["term"])
                self.assertEqual(len(self.policy.ancestral_events),seed["slot"])
                for key in retired:
                    with self.assertRaises(ValueError):f.reservation_signer(self.policy,key)
        self.assertEqual(self.policy.membership_generation,f.MAX_MEMBERSHIP_TRANSITIONS)
        self.assertEqual(len(retired),8)
        # The bound prevents a ninth transition without preventing an ordinary
        # authorized synthetic operation under the final verified membership.
        path,ws=self.propose(seed,self.writers[0],"reconfigure","2"*64,term=seed["term"]+1)
        with self.assertRaises(ValueError):f.proposal(path.read_bytes(),self.policy,seed)
        with self.assertRaises(ValueError):self.vote(path,ws,self.voters[0])
        path,ws=self.propose(seed,self.writers[0],"write","3"*64)
        cert=self.certify(path,ws,[self.vote(path,ws,k) for k in self.voters[:3]])
        final,result=self.commit(cert,seed["head"])
        self.assertEqual(result["membershipGeneration"],8)
        self.assertEqual(final["operations"],{"e"*64,"f"*64,"3"*64})
        self.assertFalse(result["writeAuthorityGranted"])
    def test_recursive_membership_predecessor_proof_substitution_refused(self):
        _,inputs,_,_,_=self.recursive_membership_fixture()
        package=core.parse_json(inputs.transition_package.read_bytes())
        package["previousTransitionHash"]="d"*64
        inputs.transition_package.write_bytes(core.json_bytes(package));inputs.transition_package_hash=core.sha(inputs.transition_package.read_bytes())
        with self.assertRaises(ValueError):f.load_config(inputs,PIN)


    def freeze(self,guardian):
        self.counter+=1;dest=self.dir/("freeze-%d.json"%self.counter)
        f.freeze_guardian(SimpleNamespace(guardian=guardian,reservation_store=self.guard_stores[guardian],
            chain=self.chain,gpg_home=self.homes[guardian],destination=dest),self.policy)
        return dest
    def recovery_cert(self,proofs):
        self.counter+=1;dest=self.dir/("recovery-%d.json"%self.counter)
        f.assemble_conflict_recovery(SimpleNamespace(chain=self.chain,freeze=proofs,destination=dest),self.policy)
        return dest
    def test_integrated_conflict_recovery_preserves_reservations_and_resumes(self):
        self.threshold_guarded()
        a,sa=self.propose(f.initial(),self.writers[0],"handover")
        b,sb=self.propose(f.initial(),self.writers[1],"handover")
        for g in self.guardians[:2]:self.guardian_vote(a,sa,self.voters[0],g)
        for g in self.guardians[2:]:self.guardian_vote(b,sb,self.voters[1],g)
        proofs=[self.freeze(g) for g in self.guardians]
        with self.assertRaises(ValueError):self.guardian_vote(a,sa,self.voters[2],self.guardians[0])
        cert=self.recovery_cert(proofs);state,result=self.commit(cert,f.ZERO)
        self.assertEqual(state["slot"],1);self.assertEqual(state["term"],1)
        self.assertFalse(result["syntheticDigestCommitted"])
        for g in self.guardians:
            conn=f.connect(self.guard_stores[g])
            try:self.assertEqual(conn.execute("SELECT COUNT(*) FROM reservations").fetchone()[0],1)
            finally:conn.close()
        a,sa=self.propose(state,self.writers[0],"handover")
        cert=self.certify(a,sa,[self.vote(a,sa,k) for k in self.voters[:3]])
        state,_=self.commit(cert,state["head"])
        self.assertEqual(state["term"],2);self.assertEqual(state["writer"],self.writers[0])
    def test_integrated_conflict_recovery_refuses_possible_certificate(self):
        self.threshold_guarded()
        a,sa=self.propose(f.initial(),self.writers[0],"handover")
        b,sb=self.propose(f.initial(),self.writers[1],"handover")
        for voter in self.voters[:3]:
            for guardian in self.guardians[:2]:self.guardian_vote(a,sa,voter,guardian)
        self.guardian_vote(b,sb,self.voters[3],self.guardians[3])
        proofs=[self.freeze(g) for g in self.guardians]
        with self.assertRaises(ValueError):self.recovery_cert(proofs)
        with self.assertRaises(ValueError):self.recovery_cert(proofs[:3])
        with self.assertRaises(ValueError):self.recovery_cert(proofs[:3]+[proofs[0]])
    def anchor_fixture(self,policy):
        public=b"".join(self.gpg(self.homes[k],"--export",k) for k in self.anchor_keys)
        keypath=self.dir/"anchor-public.gpg";keypath.write_bytes(public)
        path=self.dir/"anchor-policy.json";path.write_bytes(core.json_bytes(
            {"version":"1.0.0","purpose":"oci-external-resource-anchor-policy","checkpoint":PIN,
             "epochHash":policy.config["epochHash"],"genesisHash":policy.config["genesisHash"],
             "resourceRef":"synthetic-resource","witnesses":self.anchor_keys,"threshold":3,"publicKeysHash":core.sha(public)}))
        self.anchor_inputs=SimpleNamespace(anchor_policy=path,anchor_policy_hash=core.sha(path.read_bytes()),anchor_public_keys=keypath)
        self.anchor=program.load_anchor(self.anchor_inputs,PIN,policy)
        self.resource=self.dir/"payload-resource.sqlite";program.initialize_resource(self.resource,policy,self.anchor)
    def anchored_inputs(self,cert,head,previous,payload=None,challenge=None):
        self.counter+=1
        challenge=challenge or core.sha(("challenge-%d"%self.counter).encode())
        args=SimpleNamespace(chain=self.chain,certificate=cert,certificate_hash=core.sha(cert.read_bytes()),
            expected_anchor=previous,expected_head=head,challenge=challenge,resource=self.resource,payload=payload,
            destination=self.dir/("anchor-record-%d.json"%self.counter))
        program.prepare_anchor(args,self.policy,self.anchor)
        args.anchor_signature=[self.sign(args.destination,k) for k in self.anchor_keys[:3]]
        args.destination=self.dir/("anchor-proof-%d.json"%self.counter)
        result=program.assemble_anchor(args,self.policy,self.anchor)
        args.anchor_receipt=args.destination;args.anchor_receipt_hash=result["anchorHash"]
        return args
    def commit_anchored(self,inputs):
        result=program.apply_resource(inputs,self.policy,self.anchor)
        chain=core.parse_json(self.chain.read_bytes());chain.append(f.encode(inputs.certificate.read_bytes()))
        self.chain.write_bytes(core.json_bytes(chain))
        return result
    def test_integrated_anchored_payload_and_independent_pin_refusal(self):
        self.threshold_guarded();self.anchor_fixture(self.policy)
        path,ws=self.propose(f.initial(),self.writers[0],"handover")
        cert=self.certify(path,ws,[self.vote(path,ws,k) for k in self.voters[:3]])
        args=self.anchored_inputs(cert,f.ZERO,f.ZERO)
        result=self.commit_anchored(args)
        payload=self.dir/"payload.bin";payload.write_bytes(b"synthetic authorized resource payload")
        state=f.replay_chain(self.chain,self.policy)[0]
        path,ws=self.propose(state,self.writers[0],"write",core.sha(payload.read_bytes()))
        cert=self.certify(path,ws,[self.vote(path,ws,k) for k in self.voters[:3]])
        args=self.anchored_inputs(cert,state["head"],result["anchorHash"],payload)
        with self.assertRaises(ValueError):program.apply_resource(SimpleNamespace(**{**vars(args),"expected_anchor":f.ZERO}),self.policy,self.anchor)
        with self.assertRaises(ValueError):program.apply_resource(SimpleNamespace(**{**vars(args),"challenge":"f"*64}),self.policy,self.anchor)
        original=payload.read_bytes();payload.write_bytes(b"tampered")
        with self.assertRaises(ValueError):program.apply_resource(args,self.policy,self.anchor)
        payload.write_bytes(original)
        result=self.commit_anchored(args);self.assertTrue(result["payloadCommitted"])
        self.assertFalse(result["externalFreshnessVerified"])
        with self.assertRaises(ValueError):program.apply_resource(args,self.policy,self.anchor)
        conn=f.connect(self.resource)
        try:self.assertEqual(conn.execute("SELECT payload FROM resource_events WHERE slot=2").fetchone()[0],original)
        finally:conn.close()
    def test_integrated_resource_adopts_membership_without_losing_payload(self):
        payload=self.dir/"membership-payload.bin";payload.write_bytes(b"retained authorized operation")
        old,sealed,config,inputs,boundary,retired=self.membership_fixture(core.sha(payload.read_bytes()))
        certificates=core.parse_json(self.chain.read_bytes())
        self.anchor_fixture(old)
        self.chain=self.dir/"resource-history.json";self.chain.write_bytes(core.json_bytes([]))
        head=previous=f.ZERO
        for i,encoded in enumerate(certificates,1):
            cert=self.dir/("resource-cert-%d.json"%i);cert.write_bytes(f.decode(encoded,f.MAX_CERT))
            result=self.commit_anchored(self.anchored_inputs(cert,head,previous,payload if i==2 else None))
            head,previous=result["head"],result["anchorHash"]
        successor=f.load_config(inputs,PIN)
        adoption=program.adopt_resource(SimpleNamespace(resource=self.resource,expected_head=head,expected_anchor=previous),
            old,successor,self.anchor)
        self.assertEqual(adoption["retainedOperationCount"],1);self.assertEqual(adoption["activeCandidateConfig"],successor.hash)
        with self.assertRaises(ValueError):program.adopt_resource(SimpleNamespace(resource=self.resource,expected_head=head,expected_anchor=previous),old,successor,self.anchor)
        conn=f.connect(self.resource)
        try:self.assertEqual(conn.execute("SELECT payload FROM resource_events WHERE slot=2").fetchone()[0],payload.read_bytes())
        finally:conn.close()
    def review_fixture(self):
        public=b"".join(self.gpg(self.homes[k],"--export",k) for k in self.review_keys)
        keypath=self.dir/"review-public.gpg";keypath.write_bytes(public)
        path=self.dir/"review-policy.json";path.write_bytes(core.json_bytes(
            {"version":"1.0.0","checkpoint":PIN,"signers":self.review_keys,"publicKeysHash":core.sha(public),"threshold":2}))
        return dict(review_policy=path,review_policy_hash=core.sha(path.read_bytes()),review_public_keys=keypath)
    def test_integrated_obligation_exact_reconciliation_and_omission(self):
        self.threshold_guarded()
        inventory=self.dir/"obligations.json";inventory.write_bytes(core.json_bytes(
            {"version":"1.0.0","purpose":"oci-obligation-inventory","checkpoint":PIN,"epochHash":self.config["epochHash"],
             "obligations":[{"obligationRef":"A","evidenceHash":"a"*64},{"obligationRef":"B","evidenceHash":"b"*64}]}))
        inv_hash=core.sha(inventory.read_bytes())
        review={"version":"1.0.0","purpose":"oci-obligation-reconciliation","checkpoint":PIN,
            "epochHash":self.config["epochHash"],"configHash":self.policy.hash,"inventoryHash":inv_hash,
            "dispositions":[{"obligationRef":key,"originalEvidenceHash":digest,"disposition":"carried",
                "dispositionEvidenceHash":"c"*64,"accountableRef":"owner"} for key,digest in (("A","a"*64),("B","b"*64))]}
        path=self.dir/"obligation-review.json";path.write_bytes(core.json_bytes(review))
        args=SimpleNamespace(**self.review_fixture(),obligation_inventory=inventory,obligation_inventory_hash=inv_hash,
            obligation_review=path,obligation_review_hash=core.sha(path.read_bytes()),
            review_signature=[self.sign(path,k) for k in self.review_keys[:2]])
        result=program.review_obligations(args,PIN,self.policy);self.assertEqual(result["reconciledCount"],2)
        self.assertFalse(result["legalSettlementVerified"])
        review["dispositions"].pop();path.write_bytes(core.json_bytes(review));args.obligation_review_hash=core.sha(path.read_bytes())
        args.review_signature=[self.sign(path,k) for k in self.review_keys[:2]]
        with self.assertRaises(ValueError):program.review_obligations(args,PIN,self.policy)
    def test_integrated_disconnected_documentary_gate_and_tamper_refusal(self):
        self.threshold_guarded()
        evidence=self.dir/"exercise-evidence";evidence.mkdir();files=[]
        for name in sorted(program.EXERCISE_FILES):
            path=evidence/name;path.write_bytes(core.json_bytes({"syntheticTestOnly":True,"name":name}))
            files.append({"name":name,"sha256":core.sha(path.read_bytes())})
        limits=self.dir/"exercise-limits.json";limits.write_bytes(core.json_bytes(
            {"version":"1.0.0","purpose":"oci-exercise-acceptance-limits","checkpoint":PIN,"epochHash":self.config["epochHash"],
             "configHash":self.policy.hash,"maxRtoSeconds":1800,"maxRpoSeconds":60}))
        review=self.dir/"exercise-review.json";review.write_bytes(core.json_bytes(
            {"version":"1.0.0","purpose":"oci-disconnected-evidence-review","checkpoint":PIN,
             "epochHash":self.config["epochHash"],"genesisHash":self.config["genesisHash"],"configHash":self.policy.hash,
             "exerciseHash":self.config["exerciseHash"],"limitsHash":core.sha(limits.read_bytes()),"exerciseRef":"synthetic-test",
             "startedAtUnix":1700000010,"recoveredAtUnix":1700000300,"disruptionAtUnix":1700000000,
             "lastRecoveredWriteUnix":1699999970,"files":files,"scope":"institution-run-evidence-only"}))
        args=SimpleNamespace(**self.review_fixture(),exercise_limits=limits,exercise_limits_hash=core.sha(limits.read_bytes()),
            exercise_review=review,exercise_review_hash=core.sha(review.read_bytes()),exercise_evidence=evidence,
            review_signature=[self.sign(review,k) for k in self.review_keys[:2]])
        result=program.review_disconnected_evidence(args,PIN,self.policy)
        self.assertTrue(result["documentaryIntegrityVerified"]);self.assertEqual(result["reportedRtoSeconds"],300)
        self.assertFalse(result["operationalAcceptance"]);self.assertFalse(result["externalExecutionVerified"])
        (evidence/program.EXERCISE_FILES[0]).write_bytes(b"tampered")
        with self.assertRaises(ValueError):program.review_disconnected_evidence(args,PIN,self.policy)


    def witness_fixture(self):
        self.threshold_guarded();self.anchor_fixture(self.policy)
        self.anchor_history=self.dir/"anchor-history.json";self.anchor_history.write_bytes(core.json_bytes([]))
        self.witness_stores={}
        for i,k in enumerate(self.anchor_keys):
            path=self.dir/("anchor-witness%d.sqlite"%i);witness.initialize_witness(path,self.anchor,k);self.witness_stores[k]=path
    def witness_vote(self,cert,previous,challenge,key):
        self.counter+=1;dest=self.dir/("anchor-witness-vote-%d.sig"%self.counter)
        witness.reserve_anchor(SimpleNamespace(chain=self.chain,anchor_history=self.anchor_history,
            certificate=cert,certificate_hash=core.sha(cert.read_bytes()),expected_anchor=previous,challenge=challenge,
            witness=key,witness_store=self.witness_stores[key],gpg_home=self.homes[key],destination=dest),self.policy,self.anchor)
        return dest
    def witness_head_vote(self,key,challenge):
        self.counter+=1;dest=self.dir/("head-witness-vote-%d.sig"%self.counter)
        witness.attest_head(SimpleNamespace(chain=self.chain,anchor_history=self.anchor_history,challenge=challenge,
            witness=key,witness_store=self.witness_stores[key],gpg_home=self.homes[key],destination=dest),self.policy,self.anchor)
        return dest
    def witness_certified_commit(self,cert,head,previous,challenge,payload=None):
        self.counter+=1;dest=self.dir/("witness-proof-%d.json"%self.counter)
        signatures=[self.witness_vote(cert,previous,challenge,k) for k in self.anchor_keys[:3]]
        args=SimpleNamespace(chain=self.chain,certificate=cert,certificate_hash=core.sha(cert.read_bytes()),
            expected_anchor=previous,expected_head=head,challenge=challenge,anchor_signature=signatures,
            destination=dest,resource=self.resource,payload=payload)
        proof=program.assemble_anchor(args,self.policy,self.anchor)
        args.anchor_receipt=dest;args.anchor_receipt_hash=proof["anchorHash"]
        result=self.commit_anchored(args)
        proofs=core.parse_json(self.anchor_history.read_bytes());proofs.append(f.encode(dest.read_bytes()))
        self.anchor_history.write_bytes(core.json_bytes(proofs))
        return result
    def witness_head_proof(self,challenge,keys=None):
        keys=self.anchor_keys[:3] if keys is None else keys
        votes=[self.witness_head_vote(k,challenge) for k in keys]
        self.counter+=1;path=self.dir/("latest-head-%d.json"%self.counter)
        result=witness.assemble_head(SimpleNamespace(chain=self.chain,anchor_history=self.anchor_history,
            challenge=challenge,witness_signature=votes,destination=path),self.policy,self.anchor)
        return SimpleNamespace(resource=self.resource,head_proof=path,head_proof_hash=result["headProofHash"],challenge=challenge)
    def witness_first_cert(self):
        path,ws=self.propose(f.initial(),self.writers[0],"handover")
        return self.certify(path,ws,[self.vote(path,ws,k) for k in self.voters[:3]])
    def test_witness_durable_reservation_and_pending_head_refusal(self):
        self.witness_fixture();cert=self.witness_first_cert();key=self.anchor_keys[0]
        vote=self.witness_vote(cert,f.ZERO,"1"*64,key)
        retry=self.witness_vote(cert,f.ZERO,"1"*64,key)
        self.assertTrue(vote.exists() and retry.exists())
        with self.assertRaises(ValueError):self.witness_vote(cert,f.ZERO,"2"*64,key)
        with self.assertRaises(ValueError):self.witness_head_vote(key,"3"*64)
    def test_witness_monotonic_head_refuses_stale_resource_copy_and_chain(self):
        import shutil
        self.witness_fixture()
        backup=self.dir/"stale-resource.sqlite";shutil.copyfile(self.resource,backup)
        cert=self.witness_first_cert()
        result=self.witness_certified_commit(cert,f.ZERO,f.ZERO,"1"*64)
        args=self.witness_head_proof("2"*64)
        check=witness.check_resource_head(args,self.policy,self.anchor)
        self.assertTrue(check["resourceHeadMatched"]);self.assertEqual(check["observedSlot"],1)
        with self.assertRaises(ValueError):witness.check_resource_head(SimpleNamespace(**{**vars(args),"resource":backup}),self.policy,self.anchor)
        self.chain.write_bytes(core.json_bytes([]));self.anchor_history.write_bytes(core.json_bytes([]))
        for key in self.anchor_keys[:3]:
            with self.assertRaises(ValueError):self.witness_head_vote(key,"3"*64)
    def test_witness_head_challenge_replay_and_quorum_substitution_refused(self):
        self.witness_fixture();cert=self.witness_first_cert()
        old=self.witness_head_proof("1"*64)
        result=self.witness_certified_commit(cert,f.ZERO,f.ZERO,"2"*64)
        for key in self.anchor_keys[:3]:
            with self.assertRaises(ValueError):self.witness_head_vote(key,"1"*64)
        current=self.witness_head_proof("3"*64)
        with self.assertRaises(ValueError):witness.check_resource_head(SimpleNamespace(**{**vars(current),"challenge":"4"*64}),self.policy,self.anchor)
        proof=core.parse_json(current.head_proof.read_bytes());proof["signatures"][2]=proof["signatures"][0]
        current.head_proof.write_bytes(core.json_bytes(proof));current.head_proof_hash=core.sha(current.head_proof.read_bytes())
        with self.assertRaises(ValueError):witness.check_resource_head(current,self.policy,self.anchor)
    def test_witness_one_rollback_cannot_form_conflicting_reservation_quorum(self):
        import shutil
        self.witness_fixture();cert=self.witness_first_cert();key=self.anchor_keys[0]
        backup=self.dir/"witness-backup.sqlite";shutil.copyfile(self.witness_stores[key],backup)
        first=[self.witness_vote(cert,f.ZERO,"1"*64,k) for k in self.anchor_keys[:3]]
        shutil.copyfile(backup,self.witness_stores[key])
        conflicting=[self.witness_vote(cert,f.ZERO,"2"*64,k) for k in (key,self.anchor_keys[3])]
        for k in self.anchor_keys[1:3]:
            with self.assertRaises(ValueError):self.witness_vote(cert,f.ZERO,"2"*64,k)
        args=SimpleNamespace(chain=self.chain,certificate=cert,certificate_hash=core.sha(cert.read_bytes()),
            expected_anchor=f.ZERO,challenge="2"*64,anchor_signature=conflicting+[conflicting[0]],destination=self.dir/"bad-anchor.json")
        with self.assertRaises(ValueError):program.assemble_anchor(args,self.policy,self.anchor)
        self.assertFalse(args.destination.exists())


if __name__=="__main__":unittest.main()
