/** Existing engineering admission rules extracted without changing obligations.
 * Dependency-free: the closure evaluator loads this exact candidate blob. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
const hash = (value) => createHash('sha256').update(value).digest('hex');
export const BROWSER_PROFILES = [
    { id: 'desktop-en', locale: 'en-CA', viewport: { width: 1440, height: 1000 }, mobile: false },
    { id: 'desktop-fr', locale: 'fr-CA', viewport: { width: 1440, height: 1000 }, mobile: false },
    { id: 'mobile-en', locale: 'en-CA', viewport: { width: 390, height: 844 }, mobile: true },
    { id: 'mobile-fr', locale: 'fr-CA', viewport: { width: 390, height: 844 }, mobile: true },
];
export const REQUIRED_BROWSER_CHECKS = [
    'member-password-totp-ui', 'member-intake-labels-and-create', 'member-case-list-reopen',
    'staff-password-totp-ui', 'staff-case-read', 'staff-deadline-create-reschedule-complete-cancel',
    'member-deadline-read-only', 'other-member-case-denial', 'foreign-tenant-case-denial',
    'finance-read-and-write-denial', 'logout-revocation',
];
export const AUTHENTICATED_CASEWORK_PROFILE = {
    warmupSeconds: 10,
    warmupRequestsPerSecond: 5,
    stages: [
        { concurrency: 1, durationSeconds: 60, requestsPerSecond: 5 },
        { concurrency: 5, durationSeconds: 180, requestsPerSecond: 20 },
    ],
    minimumScheduledThroughputRatio: 0.95,
    p95Ms: 500,
    p99Ms: 1500,
    errorRate: 0,
    maxRequests: 10000,
};
export const DECLARED_NOT_IMPLEMENTED_OBSERVATIONS = new Set([
    'legacy-documents-endpoint-not-implemented',
    // Member dues payment is excluded from the base release (finance/dues); the route must refuse with 501, never credit a ledger.
    'dues-initiation-not-implemented',
]);
export function browserProofPassed(result) {
    return result.setup === 'PASS' && result.externalRequestsBlocked === 0 &&
        result.unhandledBrowserErrors === 0 && result.serverErrors === 0 &&
        result.cleanup.browserClosed && result.cleanup.contextsClosed && result.cleanup.errors.length === 0 &&
        result.profiles.length === BROWSER_PROFILES.length &&
        BROWSER_PROFILES.every((profile) => {
            const matches = result.profiles.filter((row) => row.id === profile.id);
            return matches.length === 1 && matches[0].locale === profile.locale &&
                matches[0].viewport.width === profile.viewport.width && matches[0].viewport.height === profile.viewport.height &&
                matches[0].status === 'PASS' && matches[0].checks.length === REQUIRED_BROWSER_CHECKS.length &&
                REQUIRED_BROWSER_CHECKS.every((name) => matches[0].checks.filter((check) => check.name === name && check.status === 'PASS').length === 1);
        });
}
export function proofObject(value, label) {
    assert.ok(value && typeof value === 'object' && !Array.isArray(value), `${label}: object required`);
    return value;
}
function proofArray(value, label) {
    assert.ok(Array.isArray(value), `${label}: array required`);
    return value;
}
function proofNumber(value, label, integer = false) {
    assert.ok(typeof value === 'number' && Number.isFinite(value) && value >= 0 &&
        (!integer || Number.isSafeInteger(value)), `${label}: measured nonnegative number required`);
    return value;
}
function proofHash(value, label) {
    assert.ok(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value), `${label}: SHA-256 required`);
}
/** Existing engineering components only. This never establishes overall acceptance or staging GO. */
export function verifyNextEngineeringComponents(raw, rawExit, expected) {
    const result = proofObject(raw, 'runtime receipt'), exit = proofObject(rawExit, 'raw CLI exit');
    assert.match(expected.sourceSha, /^[a-f0-9]{40}$/);
    assert.match(expected.executionId, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    assert.equal(exit.code, 1, 'Default CLI must preserve its actual acceptance-unproven exit1');
    assert.equal(exit.signal, null, 'Cancelled runtime cannot qualify');
    assert.equal(exit.launchError, null, 'Failed runtime launch cannot qualify');
    assert.equal(result.contractVersion, '2.0');
    assert.equal(result.status, 'HTTP_SMOKE_PASS_FINAL_ACCEPTANCE_NOT_PROVEN');
    assert.equal(result.executionId, expected.executionId, 'Stale execution receipt');
    assert.equal(result.sourceSha, expected.sourceSha, 'Candidate source mismatch');
    for (const key of ['sourcePlanDigest', 'sourcePlanFileSha256', 'boundarySourceDigest']) {
        proofHash(expected[key], key);
        assert.equal(result[key], expected[key], `${key}: source mismatch`);
    }
    assert.equal(result.sourceCommitmentsVerified, true);
    assert.deepEqual(result.trackedSourceChangesAtStart, []);
    assert.deepEqual(result.trackedSourceChangesAtEnd, []);
    assert.deepEqual(result.requestFlags, { browserAcceptance: true, authenticatedCaseworkLoad: true });
    for (const key of ['sourceSnapshotDigest', 'buildArtifactDigest'])
        proofHash(result[key], key);
    assert.equal(result.legacyPredevInvoked, false);
    assert.deepEqual(result.mandatorySecurityBypasses, []);
    assert.equal(result.rawSyntheticSecretsPersisted, 0);
    assert.equal(result.serverOutputPublication,'WITHHELD_RAW_TEXT_COUNTS_AND_DIGESTS_ONLY');
    const rawInspection = proofObject(result.rawOutputInspection, 'pre-redaction child log inspection');
    assert.equal(rawInspection.version, 'UE_RAW_OUTPUT_INSPECTION/1');
    assert.equal(rawInspection.scope, 'OWNED_NEXT_CHILD_STDOUT_STDERR_BEFORE_REDACTION');
    assert.equal(rawInspection.status, 'PASS');
    assert.equal(rawInspection.transformedBeforeInspection, false);
    assert.equal(rawInspection.allObservedBytesScanned, true);
    const rawPhases = proofArray(rawInspection.phases, 'raw output phases').map(value => proofObject(value, 'raw output phase'));
    assert.deepEqual(rawPhases.map(row => row.phase), ['BUILD', 'SERVER']);
    for (const row of rawPhases) {
        assert.ok(proofNumber(row.pid, 'inspected child pid', true) > 1);
        assert.equal(row.closed, true, 'Actual child streams must close before log qualification');
        assert.equal(row.cancellationFailed, false);
        assert.equal(row.overflow, false);
        assert.equal(row.allHistoricalBytesRetained, true);
        if (row.phase === 'SERVER') assert.ok(proofNumber(row.dynamicCredentialValues, 'actual dynamically issued credential values', true) > 0);
        const configured = proofObject(row.configuredValues, 'known fixture values');
        assert.ok(proofNumber(configured.credentials, 'known actual credentials', true) > 0);
        assert.ok(proofNumber(configured.confidentialPayloads, 'known actual confidential request values', true) >= 2);
        const matches = proofObject(row.matches, 'pre-redaction matches');
        assert.equal(row.matchCountMeaning, 'DISTINCT_CONFIGURED_VALUES_IN_RAW_PIPES_OR_MERGED_ARRIVAL_ORDER');
        assert.equal(matches.credentials, 0, 'Actual child emitted a known fixture credential');
        assert.equal(matches.confidentialPayloads, 0, 'Actual child emitted confidential fixture content');
        const streams = proofArray(row.channels, 'raw child streams').map(value => proofObject(value, 'raw stream'));
        assert.deepEqual(streams.map(stream => stream.channel).sort(), ['stderr', 'stdout']);
        let bytes = 0;
        let chunks = 0;
        for (const stream of streams) {
            bytes += proofNumber(stream.bytes, 'inspected raw bytes', true);
            chunks += proofNumber(stream.chunks, 'inspected raw chunks', true);
            proofHash(stream.sha256, 'raw stream digest');
        }
        assert.ok(bytes > 0, 'An unobserved child cannot qualify as secret-free');
        const merged = proofObject(row.mergedArrivalOrder, 'raw merged arrival-order inspection');
        assert.equal(merged.bytes, bytes);
        assert.equal(merged.chunks, chunks);
        proofHash(merged.sha256, 'raw merged stream digest');
        const loaded = proofArray(result[row.phase === 'BUILD' ? 'buildBoundaryLoads' : 'serverBoundaryLoads'], 'inspected child boundary');
        assert.ok(loaded.some(value => proofObject(value, 'loaded inspected child').pid === row.pid), 'Log inspection must name the actual source-bound child');
    }
    assert.ok(!('error' in result), 'Runtime execution reported an error');
    assert.equal(result.nextBuild, 'PASS');
    assert.equal(result.buildExitCode, 0);
    assert.equal(result.nextRuntimeReady, 'PASS');
    assert.deepEqual(result.initialHttpProbe, { path: '/api/version', status: 200 });
    assert.equal(result.serverRuntimeSmoke, 'PASS');
    const disk = proofObject(result.buildDiskWatchdog, 'build disk watchdog');
    assert.equal(disk.status, 'BUILD_EXITED');
    assert.equal(disk.cancellationReason, null);
    assert.ok(proofNumber(disk.minimumObservedAvailableBytes, 'disk measurement') >= 1024 ** 3);
    const http = proofObject(result.httpSmoke, 'HTTP smoke');
    assert.equal(http.status, 'PASS');
    assert.equal(http.ordinaryWrite, 'PERSISTED_RELOADED_CANONICAL_ACTOR_AND_ORGANIZATION');
    assert.equal(http.systemWrite, 'AUTHORIZED_AND_PERSISTED_ORDINARY_CALLER_DENIED');
    const platformStaff = proofObject(http.platformStaff, 'platform-staff journey');
    assert.equal(platformStaff.mechanism, 'PLATFORM_EXECUTIVE_APPOINTMENT');
    assert.deepEqual(proofArray(platformStaff.refusals, 'platform-staff refusals').slice().sort(), ['FOREIGN_TENANT', 'REMOVED_EXECUTIVE', 'UNAPPOINTED', 'UNAUTHORIZED']);
    const observations = proofArray(result.httpObservations, 'HTTP observations');
    assert.ok(observations.length > 0, 'Actual HTTP observations required');
    for (const value of observations) {
        const row = proofObject(value, 'HTTP observation');
        const status = proofNumber(row.status, 'HTTP status', true);
        assert.ok(status >= 100 && (status < 500 || (status === 501 && DECLARED_NOT_IMPLEMENTED_OBSERVATIONS.has(String(row.name)))), `HTTP observation ${String(row.name)} answered ${status}`);
    }
    const browser = proofObject(result.browserAcceptance, 'browser acceptance');
    assert.equal(browser.status, 'PASS');
    assert.equal(browser.engine, 'Chromium');
    assert.ok(typeof browser.engineVersion === 'string' && /^\d+\./.test(browser.engineVersion));
    assert.equal(browserProofPassed(browser), true, 'All four actual browser profiles and every declared check must pass');
    const load = proofObject(result.authenticatedCaseworkLoad, 'authenticated load');
    assert.deepEqual(http.authenticatedCaseworkLoad, load);
    assert.equal(load.status, 'PASS');
    assert.deepEqual(load.profile, AUTHENTICATED_CASEWORK_PROFILE);
    assert.equal(load.profileDigest, hash(JSON.stringify(AUTHENTICATED_CASEWORK_PROFILE)));
    for (const key of ['sourceFixturesVerified', 'governedPrimaryAssignmentVerified', 'tenantDenialsBeforeAndAfter'])
        assert.equal(load[key], true);
    assert.equal(load.thresholdsRelaxed, false);
    assert.equal(load.credentialOrCaseContentPersisted, false);
    assert.deepEqual(load.roles, ['member', 'steward']);
    assert.equal(load.environment, 'OWNED_DISPOSABLE_LOCALHOST_NEXT_AND_CANONICAL_POSTGRESQL');
    const stages = proofArray(load.stages, 'load stages');
    assert.equal(stages.length, AUTHENTICATED_CASEWORK_PROFILE.stages.length);
    const warmup = { concurrency: 1, durationSeconds: AUTHENTICATED_CASEWORK_PROFILE.warmupSeconds,
        requestsPerSecond: AUTHENTICATED_CASEWORK_PROFILE.warmupRequestsPerSecond };
    let totalRequests = 0;
    for (const [index, definition] of [warmup, ...AUTHENTICATED_CASEWORK_PROFILE.stages].entries()) {
        const stage = proofObject(index === 0 ? load.warmup : stages[index - 1], 'measured stage');
        assert.deepEqual({ concurrency: stage.concurrency, durationSeconds: stage.durationSeconds,
            requestsPerSecond: stage.requestsPerSecond }, definition, 'Full unchanged stage required');
        const scheduled = definition.durationSeconds * definition.requestsPerSecond;
        assert.equal(stage.scheduledRequests, scheduled);
        const requests = proofNumber(stage.requests, 'measured requests', true);
        assert.ok(requests > 0);
        totalRequests += requests;
        assert.equal(requests + proofNumber(stage.skipped, 'missed schedule slots', true), scheduled);
        assert.equal(stage.errors, 0);
        assert.equal(stage.errorRate, 0);
        assert.deepEqual(stage.failureMetadata, []);
        assert.equal(stage.scheduledThroughputRatio, requests / scheduled);
        const elapsed = proofNumber(stage.actualDurationSeconds, 'measured elapsed duration');
        // The last slot is scheduled one interval before the nominal end. Compare at timer resolution.
        assert.ok(Math.ceil(elapsed * 1000) >= Math.floor((definition.durationSeconds - 1 / definition.requestsPerSecond) * 1000));
        let previous = 0;
        for (const key of ['p50Ms', 'p90Ms', 'p95Ms', 'p99Ms', 'maxMs']) {
            const measured = proofNumber(stage[key], key);
            assert.ok(measured >= previous, 'Percentiles must be ordered');
            previous = measured;
        }
        proofHash(stage.sampleSha256, 'latency sample digest');
        const buckets = proofObject(stage.latencyBuckets, 'latency buckets');
        assert.deepEqual(Object.keys(buckets).sort(), ['<=100ms', '101-500ms', '501-1500ms', '>1500ms'].sort());
        assert.equal(Object.values(buckets).reduce((sum, value) => sum + proofNumber(value, 'bucket samples', true), 0), requests);
        assert.equal(typeof stage.passed, 'boolean');
        if (index > 0) {
            assert.equal(stage.passed, true);
            assert.ok(requests / scheduled >= AUTHENTICATED_CASEWORK_PROFILE.minimumScheduledThroughputRatio);
            assert.ok(stage.p95Ms <= AUTHENTICATED_CASEWORK_PROFILE.p95Ms);
            assert.ok(stage.p99Ms <= AUTHENTICATED_CASEWORK_PROFILE.p99Ms);
        }
    }
    assert.ok(totalRequests <= AUTHENTICATED_CASEWORK_PROFILE.maxRequests);
    const ports = proofArray(result.ownedLocalPorts, 'owned local ports').map((port) => proofNumber(port, 'owned port', true));
    assert.ok(ports.length >= 2 && ports.every((port) => port > 1024 && port <= 65535));
    assert.equal(new Set(ports).size, ports.length);
    for (const key of ['buildBoundaryLoads', 'serverBoundaryLoads']) {
        const loads = proofArray(result[key], key);
        assert.ok(loads.length > 0, 'Actual child boundary loads required');
        for (const value of loads) {
            const row = proofObject(value, 'boundary load');
            assert.ok(proofNumber(row.pid, 'child pid', true) > 0);
            assert.equal(row.sourceDigest, expected.boundarySourceDigest);
            assert.deepEqual(proofArray(row.ownedPorts, 'boundary owned ports').slice().sort(), ports.slice().sort());
        }
    }
    const network = proofArray(result.networkObservations, 'network observations');
    assert.ok(network.length > 0, 'Actual transport observations required');
    for (const value of network) {
        const row = proofObject(value, 'transport row'), event = proofObject(row.event, 'transport observation');
        assert.ok(row.phase === 'BUILD' || row.phase === 'SERVER');
        assert.equal(event.allowed, true, 'Denied external attempts cannot qualify');
        assert.equal(event.targetClass, 'LOOPBACK');
        proofHash(event.targetDigest, 'observed target digest');
        if (event.transport === 'DNS_LOOKUP')
            assert.equal(event.port, null);
        else {
            assert.equal(event.transport, 'TCP');
            assert.ok(ports.includes(proofNumber(event.port, 'observed port', true)));
        }
    }
    assert.equal(result.observedAllowedConnections, network.length);
    assert.equal(result.observedDeniedNetworkAttempts, 0);
    assert.equal(result.externalConnectionTargets, 0);
    const environment = proofArray(result.environment, 'child environment').map((row) => proofObject(row, 'environment classification'));
    for (const key of ['DATABASE_URL', 'SYSTEM_DATABASE_URL', 'AUTH_DATABASE_URL', 'AUTH_SYSTEM_DATABASE_URL', 'REDIS_URL'])
        assert.equal(environment.filter((row) => row.key === key && row.classification === 'OWNED_LOOPBACK_FIXTURE').length, 1);
    assert.ok(environment.every((row) => ['ABSENT', 'OWNED_LOOPBACK_FIXTURE', 'OWNED_PUBLIC_CA_CERTIFICATE',
        'OWNED_SYNTHETIC_AUTHENTICATION_SECRET'].includes(String(row.classification))));
    const cleanup = proofObject(result.cleanup, 'owned cleanup');
    for (const key of ['ownedServerExited', 'ownedAuthClientsClosed', 'ownedDatabaseRemoved', 'ownedSnapshotRemoved', 'ownedStateRemoved'])
        assert.equal(cleanup[key], true, `${key}: cleanup not confirmed`);
    assert.deepEqual(cleanup.errors, []);
    const vault = proofObject(result.vaultCleanup, 'owned vault cleanup');
    assert.equal(vault.ownedIdentityExited, true);
    assert.equal(vault.ownedVaultExited, true);
    const redis = proofObject(result.redisCleanup, 'owned redis cleanup');
    assert.equal(redis.ownedRedisRemoved, true);
    assert.ok(proofNumber(redis.keysObservedBeforeRemoval, 'owned redis keys', true) > 0, 'The production rate limiter never used the owned Redis');
    const vaultUse = proofObject(result.vaultObservations, 'owned vault observations');
    assert.ok(proofNumber(vaultUse.identityAccepted, 'vault identity', true) > 0, 'The application never authenticated to the owned vault');
    assert.ok(proofNumber(vaultUse.wrapsAccepted, 'vault wraps', true) + proofNumber(vaultUse.unwrapsAccepted, 'vault unwraps', true) > 0, 'The application never used the owned vault key');
    assert.equal(http.vault, 'OWNED_VAULT_ENCRYPTED_WRITE_DECRYPTED_RELOAD');
    const progress = proofObject(result.processProgressLog, 'sanitized raw progress');
    assert.equal(progress.path, `artifacts/ue-v2-next-progress-${expected.executionId}.log`);
    proofHash(progress.sha256, 'progress log digest');
    assert.equal(progress.phase, 'SERVER');
    return { status: 'PASS_REQUIRED_ENGINEERING_COMPONENTS', sourceSha: expected.sourceSha,
        executionId: expected.executionId, globalAcceptanceStatus: result.status, rawCliExitCode: exit.code,
        scope: 'Owned disposable V2 build, HTTP, four browser profiles and unchanged authenticated casework load only.',
        stagingAcceptance: 'NOT_PROVEN', productionDeployment: false };
}
export const nextRawArtifactNames = ['runtime-exit.json', 'runtime-receipt.json', 'runtime-command.log', 'runtime-progress.log'];
export function verifyNextEngineeringArtifacts(directory, expected) {
    const index = proofObject(JSON.parse(readFileSync(path.join(directory, 'raw-artifacts.json'), 'utf8')), 'raw artifact index');
    assert.equal(index.sourceSha, expected.sourceSha);
    assert.equal(index.executionId, expected.executionId);
    const artifacts = proofArray(index.artifacts, 'raw artifacts').map((value) => proofObject(value, 'raw artifact'));
    assert.deepEqual(artifacts.map((row) => row.file).sort(), nextRawArtifactNames.slice().sort());
    for (const artifact of artifacts) {
        assert.ok(typeof artifact.file === 'string' && nextRawArtifactNames.includes(artifact.file));
        const file = path.join(directory, artifact.file);
        assert.ok(lstatSync(file).isFile() && !lstatSync(file).isSymbolicLink(), 'Owned raw artifact must be a regular file');
        const data = readFileSync(file);
        assert.equal(data.length, artifact.bytes, 'Raw artifact byte count changed');
        assert.equal(createHash('sha256').update(data).digest('hex'), artifact.sha256, 'Raw artifact bytes changed');
    }
    const receipt = proofObject(JSON.parse(readFileSync(path.join(directory, 'runtime-receipt.json'), 'utf8')), 'runtime receipt');
    assert.equal(proofObject(receipt.processProgressLog, 'progress').sha256, hash(readFileSync(path.join(directory, 'runtime-progress.log'), 'utf8')));
    return verifyNextEngineeringComponents(receipt, JSON.parse(readFileSync(path.join(directory, 'runtime-exit.json'), 'utf8')), expected);
}
