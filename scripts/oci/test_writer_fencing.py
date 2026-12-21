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
        for i in range(6):
            home=cls.root/("key%d"%i);home.mkdir(mode=0o700)
            cls.addClassCleanup(lambda h=home:subprocess.run(["gpgconf","--homedir",str(h),"--kill","all"],capture_output=True))
            cls.gpg(home,"--pinentry-mode","loopback","--passphrase","","--quick-generate-key",
                    "fence%d@example.invalid"%i,"rsa2048","sign","1d")
            key=next(l.split(":")[9] for l in cls.gpg(home,"--with-colons","--list-keys").decode().splitlines() if l.startswith("fpr:"))
            cls.homes[key]=home
        cls.keys=sorted(cls.homes)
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
        f.issue_vote(SimpleNamespace(proposal=path,proposal_hash=core.sha(path.read_bytes()),writer_signature=writer_sig,
            voter_store=self.stores[key],voter=key,chain=self.chain,gpg_home=self.homes[key],destination=dest),self.policy)
        return dest
    def certify(self,path,writer_sig,votes):
        self.counter+=1;cert=self.dir/("cert-%d.json"%self.counter)
        f.assemble_certificate(SimpleNamespace(chain=self.chain,proposal=path,proposal_hash=core.sha(path.read_bytes()),
            writer_signature=writer_sig,vote=votes,destination=cert),self.policy)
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


if __name__=="__main__":unittest.main()
