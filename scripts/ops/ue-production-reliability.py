#!/usr/bin/env python3
"""Read-only production preflight/postflight. No secrets, restarts or fail-open TLS."""
import argparse, concurrent.futures, datetime, json, pathlib, socket, ssl, subprocess, urllib.error, urllib.request

SUBSCRIPTION = '5d819f33-d16f-429c-a3c0-5b0e94740ba3'
TENANT = '5082b8be-b04d-4a13-b61c-b6397670177b'
HOSTS = ('unioneyes.app', 'app.unioneyes.app', 'www.unioneyes.app')
ENDPOINT = 'ue-prod-a7cah9hhf9dycxcc.z02.azurefd.net'

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

def healthy_payload(path, data):
    if not isinstance(data, dict):
        return False
    if path == '/api/ready':
        return data.get('ready') is True and data.get('environment') == 'production'
    if path == '/api/health/liveness':
        return data.get('status') == 'ok'
    if path == '/api/health':
        return data.get('ok') is True and data.get('environment') == 'production'
    return False

def request(host, path, expected_sha=None):
    result = {'host': host, 'path': path, 'ok': False}
    started = datetime.datetime.now(datetime.timezone.utc)
    try:
        opener = urllib.request.build_opener(NoRedirect(), urllib.request.HTTPSHandler(context=ssl.create_default_context()))
        with opener.open(urllib.request.Request('https://' + host + path, headers={'User-Agent': 'Nzila-UE-PR-01-reliability/1.0'}), timeout=20) as response:
            result['status'] = response.status
            data = json.loads(response.read(65536))
            if path == '/api/version':
                result['gitSha'] = data.get('gitSha')
                result['ok'] = response.status == 200 and data.get('environment') == 'production' and bool(data.get('gitSha')) and (not expected_sha or data.get('gitSha') == expected_sha)
            else:
                result['ok'] = response.status == 200 and healthy_payload(path, data)
                # Keep health evidence, never arbitrary response bodies or cookies.
                result['health'] = {k: data[k] for k in ('ok', 'ready', 'status', 'environment') if k in data}
                if isinstance(data.get('checks'), dict):
                    result['health']['checks'] = {
                        k: ({field: value[field] for field in ('status', 'critical', 'ms') if field in value}
                            if isinstance(value, dict) else value if value in ('ok', 'unknown', 'error', 'failed', 'unavailable') else '[unclassified]')
                        for k, value in data['checks'].items()
                    }
    except Exception as error:
        result['error'] = str(error)
    result['durationMs'] = round((datetime.datetime.now(datetime.timezone.utc) - started).total_seconds() * 1000)
    return result

def certificate(host):
    result = {'host': host, 'ok': False}
    try:
        with socket.create_connection((host, 443), timeout=10) as stream:
            with ssl.create_default_context().wrap_socket(stream, server_hostname=host) as secure:
                cert = secure.getpeercert()
                result['subjectAltName'] = cert.get('subjectAltName')
                result['notAfter'] = cert['notAfter']
                result['remainingDays'] = round((ssl.cert_time_to_seconds(cert['notAfter']) - datetime.datetime.now(datetime.timezone.utc).timestamp()) / 86400, 2)
                result['protocol'] = secure.version()
                result['ok'] = result['remainingDays'] > 30
    except Exception as error:
        result['error'] = str(error)
    return result

def azure_json(*args):
    result = subprocess.run(['az', *args, '--subscription', SUBSCRIPTION, '--only-show-errors', '-o', 'json'], capture_output=True, text=True, timeout=90)
    if result.returncode:
        raise RuntimeError(result.stderr)
    return json.loads(result.stdout)

def verify_ownership(account):
    if account.get('id') != SUBSCRIPTION or account.get('tenantId') != TENANT:
        raise ValueError('Wrong Azure subscription or tenant; refusing production checks')

def immutable_image(image):
    registry = 'nzilacanadaacr.azurecr.io/'
    if not isinstance(image, str) or not image.startswith(registry):
        raise ValueError('Production image is outside the verified registry')
    import re
    if not re.fullmatch(r'(nzila-os-union-eyes|nzila-os-union-eyes-backend)@sha256:[a-f0-9]{64}', image[len(registry):]):
        raise ValueError('Production image must name an approved repository and exact immutable digest')
    return image[len(registry):]

def approved_image_pair(images):
    """Both approved components must be present; duplicate frontend evidence is insufficient."""
    if not isinstance(images, list) or len(images) != 2:
        return False
    try:
        repositories = [immutable_image(image).split('@', 1)[0] for image in images]
    except ValueError:
        return False
    return set(repositories) == {'nzila-os-union-eyes', 'nzila-os-union-eyes-backend'}

def result_code(report, baseline=False):
    # An approved incident deployment may repair an unhealthy serving release.
    # Baseline capture is evidence, never a health or release acceptance verdict.
    return 0 if report['ok'] or (baseline and 'ownership' in report) else 1

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--evidence', required=True)
    parser.add_argument('--expected-sha')
    parser.add_argument('--azure', action='store_true')
    parser.add_argument('--baseline', action='store_true', help='Capture an owned incident baseline without treating an existing outage as deployment acceptance')
    args = parser.parse_args()
    if args.baseline and not args.azure:
        parser.error('--baseline requires --azure to verify production ownership')
    report = {'incident': 'UE-PR-01', 'timestamp': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'scope': 'Infrastructure/public health only; authenticated business journeys and tenant isolation require separate governed proofs.'}
    if args.azure:
        account = azure_json('account', 'show')
        verify_ownership(account)
        report['ownership'] = {k: account[k] for k in ('id', 'tenantId', 'name')}
        endpoint = azure_json('afd', 'endpoint', 'show', '-g', 'nzila-canada-prod-rg', '--profile-name', 'nzila-ue-afd-prod', '-n', 'ue-prod', '--query', '{enabledState:enabledState,provisioningState:provisioningState}')
        report['endpoint'] = endpoint
        replicas = azure_json('containerapp', 'replica', 'list', '-g', 'nzila-canada-prod-rg', '-n', 'nzila-os-union-eyes-prod', '--query', '[].{name:name,containers:properties.containers[].{name:name,ready:ready,restarts:restartCount,runningState:runningState}}')
        report['replicas'] = replicas
        report['azureOk'] = endpoint.get('enabledState') == 'Enabled' and len(replicas) >= 2 and all(c.get('ready') is True and c.get('runningState') == 'Running' for r in replicas for c in r.get('containers', [])) and all(r.get('containers') for r in replicas)
        images = azure_json('containerapp', 'show', '-g', 'nzila-canada-prod-rg', '-n', 'nzila-os-union-eyes-prod', '--query', 'properties.template.containers[].image')
        report['images'] = []
        for image in images:
            try:
                metadata = azure_json('acr', 'manifest', 'show-metadata', '-r', 'nzilacanadaacr', '-n', immutable_image(image), '--query', '{digest:digest,attributes:changeableAttributes}')
                attributes = metadata.get('attributes', {})
                report['images'].append({'image': image, 'attributes': attributes, 'ok': metadata.get('digest') == image.split('@')[1] and attributes.get('readEnabled') is True and attributes.get('deleteEnabled') is False})
            except Exception as error:
                report['images'].append({'image': image, 'ok': False, 'error': str(error)})
        report['azureOk'] = report['azureOk'] and approved_image_pair(images) and all(x['ok'] for x in report['images'])
    report['dns'] = []
    for resolver in ('1.1.1.1', '8.8.8.8'):
        for host in HOSTS:
            run = subprocess.run(['dig', '@' + resolver, host, 'A', '+time=3', '+tries=1', '+short'], capture_output=True, text=True, timeout=10)
            answers = run.stdout.strip().splitlines()
            addresses = []
            for answer in answers:
                try: socket.inet_pton(socket.AF_INET, answer); addresses.append(answer)
                except OSError: pass
            route_ok = host == 'unioneyes.app' or ENDPOINT + '.' in answers
            report['dns'].append({'host': host, 'resolver': resolver, 'answers': answers, 'ok': run.returncode == 0 and bool(addresses) and route_ok})
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        report['tls'] = list(pool.map(certificate, HOSTS))
        report['http'] = list(pool.map(lambda item: request(*item, args.expected_sha), [(h,p) for h in HOSTS for p in ('/api/ready','/api/health','/api/health/liveness','/api/version')]))
    report['ok'] = all(x['ok'] for k in ('dns','tls','http') for x in report[k]) and report.get('azureOk', True)
    report['baselineOnly'] = args.baseline
    out = pathlib.Path(args.evidence)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps({'ok': report['ok'], 'evidence': str(out), 'checks': {k: sum(bool(x['ok']) for x in report[k]) for k in ('dns','tls','http')}}))
    return result_code(report, args.baseline)

if __name__ == '__main__':
    raise SystemExit(main())
