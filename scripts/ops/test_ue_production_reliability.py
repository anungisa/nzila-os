"""Guard against false acceptance of wrong-environment or malformed health evidence."""
import importlib.util, pathlib, unittest
spec = importlib.util.spec_from_file_location('gate', pathlib.Path(__file__).with_name('ue-production-reliability.py'))
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)

class ReliabilityGateTests(unittest.TestCase):
    def test_readiness_rejects_html_missing_and_string_true(self):
        for body in ('<html>ok</html>', {}, {'ready':'true','environment':'production'}, {'ready':True,'environment':'staging'}):
            self.assertFalse(gate.healthy_payload('/api/ready',body))

    def test_actual_production_payload_contract(self):
        self.assertTrue(gate.healthy_payload('/api/ready',{'ready':True,'environment':'production'}))
        self.assertFalse(gate.healthy_payload('/api/health',{'ok':True,'environment':'demo'}))

    def test_cross_subscription_and_tenant_refused(self):
        for account in ({'id':'curling','tenantId':gate.TENANT},{'id':gate.SUBSCRIPTION,'tenantId':'another-tenant'}):
            with self.assertRaises(ValueError): gate.verify_ownership(account)
        gate.verify_ownership({'id':gate.SUBSCRIPTION,'tenantId':gate.TENANT})

    def test_authentication_redirect_is_not_accepted_as_readiness(self):
        self.assertIsNone(gate.NoRedirect().redirect_request(None,None,302,'Found',{},'https://login.example'))

    def test_mutable_or_foreign_images_cannot_be_recovery_evidence(self):
        for image in ('nzilacanadaacr.azurecr.io/nzila-os-union-eyes:production', 'foreign.azurecr.io/nzila-os-union-eyes@sha256:'+'a'*64, 'nzilacanadaacr.azurecr.io/staging@sha256:'+'a'*64):
            with self.assertRaises(ValueError): gate.immutable_image(image)
        self.assertEqual(gate.immutable_image('nzilacanadaacr.azurecr.io/nzila-os-union-eyes@sha256:'+'a'*64),'nzila-os-union-eyes@sha256:'+'a'*64)

    def test_failed_baseline_never_becomes_postflight_acceptance(self):
        report={'ok':False,'ownership':{'id':gate.SUBSCRIPTION}}
        self.assertEqual(gate.result_code(report,baseline=True),0)
        self.assertEqual(gate.result_code(report),1)
        self.assertFalse(report['ok'])
        self.assertEqual(gate.result_code({'ok':False},baseline=True),1)

    def test_duplicate_component_images_cannot_stand_in_for_both_services(self):
        frontend='nzilacanadaacr.azurecr.io/nzila-os-union-eyes@sha256:'+'a'*64
        backend='nzilacanadaacr.azurecr.io/nzila-os-union-eyes-backend@sha256:'+'b'*64
        for images in ([], [frontend], [frontend,frontend], [backend,backend], [frontend,backend,backend],
                       [frontend,backend.replace('@sha256:', ':')], None, frontend):
            self.assertFalse(gate.approved_image_pair(images))
        self.assertTrue(gate.approved_image_pair([frontend,backend]))
        self.assertTrue(gate.approved_image_pair([backend,frontend]))

if __name__ == '__main__': unittest.main()
