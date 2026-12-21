"""Synthetic real PostgreSQL authority fencing integration tests.

Run only against an empty disposable test database; the workflow supplies it.
Each writer uses a distinct actual database login, not a claimed actor field.
"""
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import subprocess
import unittest
import uuid

SCHEMA="oci_fence_candidate"
HEAD="a"*64
EVIDENCE="b"*64
PASSWORD="oci-synthetic-test-only"


def query(role, sql, *, success=True):
    env={**os.environ,"PGUSER":role,"PGPASSWORD":PASSWORD,"PGCONNECT_TIMEOUT":"5"}
    result=subprocess.run(["psql","-X","-qAt","-v","ON_ERROR_STOP=1","-c",sql],
                          env=env,capture_output=True,text=True,timeout=40)
    if success:
        if result.returncode:raise AssertionError(result.stderr)
        return result.stdout.strip()
    if result.returncode==0:raise AssertionError("unexpected successful SQL: "+sql)
    return result.stderr


def call(role,func,args):
    return json.loads(query(role,"SELECT "+SCHEMA+"."+func+"("+args+")"))


class FenceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.environ.get("OCI_DISPOSABLE_FENCE_TEST_DB")!="1":
            raise RuntimeError("disposable database opt-in required")
        env={**os.environ,"PGUSER":"postgres","PGPASSWORD":PASSWORD}
        subprocess.run(["psql","-X","-v","ON_ERROR_STOP=1","-f",
                        str(Path(__file__).with_name("distributed-writer-fence.sql"))],
                       env=env,check=True,capture_output=True,timeout=40)
        query("postgres","CREATE ROLE fence_a LOGIN PASSWORD '"+PASSWORD+"';"
            "CREATE ROLE fence_b LOGIN PASSWORD '"+PASSWORD+"';"
            "CREATE ROLE fence_control LOGIN PASSWORD '"+PASSWORD+"';"
            "CREATE ROLE fence_outsider LOGIN PASSWORD '"+PASSWORD+"';"
            "GRANT oci_fence_writer TO fence_a,fence_b;"
            "GRANT oci_fence_controller TO fence_control")

    def setUp(self):
        self.stream=str(uuid.uuid4())
        self.epoch=hashlib.sha256(self.stream.encode()).hexdigest()
        call("fence_control","create_stream",f"'{self.stream}','{EVIDENCE}','{self.epoch}','{HEAD}'")

    def state(self):
        return call("fence_control","current_state",f"'{self.stream}'")

    def grant_sql(self,term,head,writer,command=None):
        target="NULL" if writer is None else "'"+writer+"'"
        return f"'{self.stream}',{term},'{head}',{target},'{command or uuid.uuid4()}'"

    def grant(self,term,head,writer,command=None):
        return call("fence_control","advance_fence",self.grant_sql(term,head,writer,command))

    def append_sql(self,term,head,payload="01",command=None,evidence=EVIDENCE):
        return f"'{self.stream}',{term},'{head}','{command or uuid.uuid4()}',decode('{payload}','hex'),'{evidence}'"

    def append(self,role,term,head,payload="01",command=None):
        return call(role,"append_command",self.append_sql(term,head,payload,command))

    def deny_append(self,role,*args):
        return query(role,"SELECT "+SCHEMA+".append_command("+self.append_sql(*args)+")",success=False)

    def test_unassigned_writer_refused(self):
        self.deny_append("fence_a",0,HEAD)
        self.assertEqual(self.state()["sequence"],0)

    def test_atomic_head_and_term(self):
        self.grant(0,HEAD,"fence_a")
        result=self.append("fence_a",1,HEAD)
        self.assertEqual(self.state()["head"],result["head"])
        self.assertEqual(self.state()["sequence"],1)
        self.assertEqual(self.state()["term"],1)
        self.deny_append("fence_a",1,HEAD)

    def test_transfer_fences_old_writer_even_at_current_head(self):
        self.grant(0,HEAD,"fence_a")
        first=self.append("fence_a",1,HEAD)
        self.grant(1,first["head"],"fence_b")
        self.deny_append("fence_a",1,first["head"])
        self.deny_append("fence_a",2,first["head"])
        self.deny_append("fence_b",1,first["head"])
        self.assertEqual(self.append("fence_b",2,first["head"])["sequence"],2)

    def test_revocation_no_implicit_promotion(self):
        self.grant(0,HEAD,"fence_a")
        self.grant(1,HEAD,None)
        for role in ("fence_a","fence_b"):self.deny_append(role,2,HEAD)
        self.assertIsNone(self.state()["writer"])
        self.assertEqual(self.state()["sequence"],0)

    def test_exact_retry_does_not_reacquire_fence(self):
        self.grant(0,HEAD,"fence_a")
        command=str(uuid.uuid4())
        first=self.append("fence_a",1,HEAD,"01",command)
        self.grant(1,first["head"],"fence_b")
        replay=self.append("fence_a",1,HEAD,"01",command)
        self.assertTrue(replay["replayed"])
        self.assertEqual(replay["head"],first["head"])
        self.deny_append("fence_a",1,HEAD,"02",command)
        self.deny_append("fence_b",1,HEAD,"01",command)
        self.assertEqual(self.state()["writer"],"fence_b")
        self.assertEqual(self.state()["sequence"],1)

    def test_fence_retry_and_stale_controller(self):
        command=str(uuid.uuid4())
        first=self.grant(0,HEAD,"fence_a",command)
        self.assertTrue(self.grant(0,HEAD,"fence_a",command)["replayed"])
        self.assertEqual(first["term"],1)
        query("fence_control","SELECT "+SCHEMA+".advance_fence("+self.grant_sql(0,HEAD,"fence_b",command)+")",success=False)
        query("fence_control","SELECT "+SCHEMA+".advance_fence("+self.grant_sql(0,HEAD,"fence_b")+")",success=False)
        self.assertEqual(self.state()["term"],1)

    def test_competing_concurrent_commands_same_head(self):
        self.grant(0,HEAD,"fence_a")
        def contender(payload):
            try:return self.append("fence_a",1,HEAD,payload)
            except AssertionError as exc:
                self.assertIn("stale predecessor head",str(exc));return None
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            results=list(pool.map(contender,("01","02")))
        self.assertEqual(sum(x is not None for x in results),1)
        self.assertEqual(self.state()["sequence"],1)

    def test_competing_controller_transfers(self):
        def contender(writer):
            try:return self.grant(0,HEAD,writer)
            except AssertionError as exc:
                self.assertIn("stale fence state",str(exc));return None
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            results=list(pool.map(contender,("fence_a","fence_b")))
        self.assertEqual(sum(x is not None for x in results),1)
        self.assertEqual(self.state()["term"],1)

    def test_write_transfer_race_serializes(self):
        self.grant(0,HEAD,"fence_a")
        def write():
            try:return self.append("fence_a",1,HEAD)
            except AssertionError as exc:
                self.assertIn("writer fenced",str(exc));return None
        def transfer():
            try:return self.grant(1,HEAD,"fence_b")
            except AssertionError as exc:
                self.assertIn("stale fence state",str(exc));return None
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            a=pool.submit(write);b=pool.submit(transfer);results=[a.result(),b.result()]
        self.assertEqual(sum(x is not None for x in results),1)
        state=self.state()
        self.assertIn((state["term"],state["sequence"]),( (1,1),(2,0) ))

    def test_rollback_does_not_consume_head_or_command(self):
        self.grant(0,HEAD,"fence_a")
        command=str(uuid.uuid4());args=self.append_sql(1,HEAD,"01",command)
        query("fence_a","BEGIN; SELECT "+SCHEMA+".append_command("+args+"); ROLLBACK")
        self.assertEqual(self.state()["head"],HEAD)
        self.assertFalse(self.append("fence_a",1,HEAD,"01",command)["replayed"])

    def test_role_boundary_and_direct_dml_refused(self):
        self.grant(0,HEAD,"fence_a")
        query("fence_b","SELECT "+SCHEMA+".advance_fence("+self.grant_sql(1,HEAD,"fence_b")+")",success=False)
        query("fence_a","UPDATE "+SCHEMA+".streams SET term=999",success=False)
        query("fence_control","DELETE FROM "+SCHEMA+".fence_events",success=False)
        query("fence_outsider","SELECT "+SCHEMA+".current_state('"+self.stream+"')",success=False)
        query("fence_control","SELECT "+SCHEMA+".advance_fence("+self.grant_sql(1,HEAD,"fence_outsider")+")",success=False)
        self.assertEqual(self.state()["term"],1)

    def test_duplicate_epoch_refused(self):
        query("fence_control","SELECT "+SCHEMA+".create_stream('"+str(uuid.uuid4())+"','"+EVIDENCE+
              "','"+self.epoch+"','"+HEAD+"')",success=False)
        self.assertEqual(self.state()["term"],0)


if __name__=="__main__":unittest.main()
