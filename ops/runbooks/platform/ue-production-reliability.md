# Union Eyes production reliability and incident recovery

Historical incident controls recovered from migration lineage `2c14a233ae6ad1f6bb936fc4a33f4b1870f538d5` during Step 2 source convergence. Their inclusion and local component tests do not establish current infrastructure state or authorize production operation. The checker additionally refuses duplicate component images; exact planned digest admission remains with the existing deployment gates.

This runbook covers the legacy production service in subscription `5d819f33-d16f-429c-a3c0-5b0e94740ba3`, tenant `5082b8be-b04d-4a13-b61c-b6397670177b`, resource group `nzila-canada-prod-rg`. The newer V2 staging programme has separate infrastructure and release authority. This runbook never promotes its candidate or closes its readiness gates.

## Detection and escalation

Use the existing production Log Analytics workspace `nzila-canada-prod-law` and action group `ue-prod-ops-alerts`. The incident adds workspace-based Application Insights `ue-prod-availability` solely for public synthetic testing; it does not create a second log workspace or notification system. The existing action group has one enabled email receiver and no SMS/ITSM escalation integration. Delivery-provider completion and human acknowledgement remain separate evidence.

Three Standard tests request `/api/ready` on `unioneyes.app`, `app.unioneyes.app` and `www.unioneyes.app` every five minutes from East US, West US, North Europe, West Europe and Southeast Asia. They require HTTP 200, the actual `"ready":true` response, verified TLS and more than 30 days of certificate life. Redirects cannot conceal a broken domain. Three failed locations raise severity 0. Loss of a synthetic monitor's results for 15 minutes raises a separate critical heartbeat alert.

Additional alerts measure Front Door origin health, HTTP 5xx percentage and latency; running replicas and restarts; PostgreSQL availability, CPU, memory, storage and connections. The connection alert is 680 against the observed 859 maximum, not an application pool entitlement. Recalculate it after an approved database capacity change. Endpoint writes and Front Door Resource Health events go to the same action group for incident correlation. The two existing application error alerts now sum measured errors rather than counting a single summary row.

On a critical alert, the operations lead acknowledges the existing channel, designates an incident commander, and follows the P1/P2 playbook. Preserve the alert ID, Azure operation correlation IDs, timestamps, affected hosts, source SHA, image digests and evidence checksums. The workspace retains 90 days. Longer immutable evidence retention, a second on-call contact and a governed escalation integration require owner-selected destinations; do not invent recipients or copy tenant data into evidence.

## Read-only preflight and postflight

Run from the repository root:

```sh
python3 scripts/ops/ue-production-reliability.py --azure --baseline --evidence artifacts/ue-preflight.json
python3 scripts/ops/ue-production-reliability.py --azure --expected-sha FULL_APPROVED_SOURCE_SHA --evidence artifacts/ue-postflight.json
```

The checker pins the subscription and tenant, checks two public DNS resolvers, verifies TLS SAN/trust/lifetime and actual JSON health/version responses on all three public hosts, and requires two running replicas with ready containers plus deletion-protected, readable production image digests. Postflight returns nonzero on failure. Preflight `--baseline` records the current outage without accepting it or preventing an otherwise approved incident deployment from repairing it; ownership must still be verified, and the record retains `ok: false` when unhealthy. The fallback legacy production workflow invokes baseline capture before container mutation and strict verification after deployment, independently of optional DNS automation or soft-smoke hosts; evidence is retained for 90 days. The checked-in gate must pass source review and required checks before it is active in the canonical release workflow. It does not replace environment approval, change-window, image, schema, runtime-proof, RLS or authenticated journey gates.

Third-party readiness marked `unknown` remains unknown. Configuration of a provider key is not an external transaction. Authenticated synthetic journeys require owner-approved production-only identities in two isolated synthetic tenants, least-privilege scopes, a nonmutating transaction contract, protected credential storage and revocation/rotation ownership. Never reuse staging/demo personas, create production identities silently, forge cookies, bypass MFA or relax tenant policies to make a probe pass. Until those proofs exist, public-path health cannot establish application acceptance or tenant isolation.

## Diagnose before recovery

1. Confirm subscription and tenant before every Azure operation. Keep the operator's default account unchanged and pass the explicit subscription. Do not use the Curling Canada connector.
2. Capture authoritative/recursive DNS, CNAME target and DNSSEC DS evidence. Apex CNAME flattening is expected. A Cloudflare Universal SSL certificate does not cover a direct-to-Azure request when Cloudflare proxying is off.
3. Compare the actual served certificate with Front Door custom-domain approval and managed-certificate expiry. Approval/provisioning success alone is insufficient.
4. Inspect endpoint enabled state, enabled route and custom-domain association, HTTPS origin host header, origin certificate-name checking, WAF associations and origin health metrics/logs. A 100% origin health metric does not prove the public endpoint serves traffic.
5. Inspect the active revision, replicas, restarts, resource use, scale minimum, secret-sync failures and registry digest availability. Inspect environment-level logs; an empty app diagnostic-settings list does not establish that console logs are absent.
6. Read database availability and connection/capacity metrics. Verify catalog/RLS compatibility using the approved read-only preflight before considering any release. Do not replay migrations or change roles as incident diagnosis.

## Endpoint recovery and rollback

For UE-PR-01 the demonstrated edge fault was a disabled endpoint. Record before/after state, preserve existing WAF Prevention rules, associate WAF protection with all routed custom domains, and enable only endpoint `ue-prod`. Do not change CNAMEs or enable Cloudflare proxying to conceal Azure TLS failures.

If the endpoint restoration causes a material regression, the incident commander may return it to the captured Disabled state:

```sh
az afd endpoint update --subscription 5d819f33-d16f-429c-a3c0-5b0e94740ba3 --resource-group nzila-canada-prod-rg --profile-name nzila-ue-afd-prod --endpoint-name ue-prod --enabled-state Disabled
```

That rollback deliberately returns public availability to the incident baseline. It is not a recovery success. Keep the added WAF protection. After any change, run the checker, inspect external results from all five locations, and observe alert recovery. Do not close on control-plane success or use repeated restarts.

For certificate revalidation, read the current Azure-issued TXT token and its expiry, update only `_dnsauth.unioneyes.app` in the account that owns the zone, retain before/after DNS evidence, and await Azure approval/issuance and public verification. Regenerating a token invalidates the previous proof. Never store API tokens or authenticated session cookies in the repository. On 2026-12-06 the required value was `_ouoqaih8fxrjz676q0qcommlhnpr55t`, expiring 2026-12-13T23:01:29Z; always re-read live state before applying it.

## Image recovery and retention

The October incident lost active/rollback manifests. UE-PR-01 sets `deleteEnabled=false` on the actual frontend and backend manifests used by production and adds registry repository/login audit logs to the existing production workspace. Read/list/write remain unchanged. The shared registry's compute and nonproduction images are unchanged.

Before each approved release, the build/registry authority protects the new exact production digests from deletion and verifies that the preceding qualified release remains protected and pullable. The deployment identity remains pull-only; do not grant it registry write authority. Keep active, previous qualified releases and an emergency image. A tag or control-plane metadata alone does not prove every layer is pullable. No qualified alternative production app image was identified during UE-PR-01, so an application-image rollback drill cannot be claimed.

Rollback to a previous image/revision requires its actual pull/boot/readiness proof, schema compatibility, source provenance, RLS proof and the existing production change/release gates. A database restore requires a separately retained restore target and data-owner authorization; do not overwrite production to test recovery. Capture actual drill evidence and timings. Local payload/ownership tests or a configuration preview are not a production recovery drill.

## Reliability objectives and closure

Initial availability objective: 99.95% over a rolling 30-day window, a 21.6-minute error budget. The workbook shows observed synthetic sample availability and p95 latency separately from edge HTTP errors and lifecycle events. Synthetic samples are not a time-weighted uptime guarantee; absent historical coverage is not counted as successful uptime. Target p95 public request latency is initially 2 seconds, subject to measured business-journey requirements. Investigate any edge 5xx rate above 1% for five minutes.

Close the incident only after all public domains pass DNS/TLS/HTTP, origins and replicas remain healthy, dependency readiness passes, governed authenticated journeys and cross-tenant denials pass, alert delivery has successful provider evidence, recovery is proven, and staging/demo/pilot comparisons show no regression. Existing unhealthy nonproduction results must remain visible. Availability restoration does not ratify the V2 Step 2 or ICM programmes.

## VS Code and ICM handoff

Incident changes are isolated on `incident/ue-pr-01-20261206`, based on integration commit `1acaf9966`. VS Code's `integration/ue-step2-convergence` working tree and `feat/nz-icm-context-convergence` worktree are not edited or merged. Retain source commit, actual cloud correlation IDs, timestamped evidence, scope, authority, blockers and next executable actions with the incident. The ICM context router and handoff metadata do not grant production authority or replace branch-specific qualification registers. Integrate only this incident's scoped patch after its checks and reviews; do not promote unrelated convergence artifacts.


## Account migration and local qualification evidence

Following the owner's December 6 direction, use `anungisa/nzila-os` for new repository work. The original repository is an upstream historical reference. Draft PR #1 imports only the scoped incident patch and account/check corrections; it does not merge the active VS Code integration branch or ICM changes. Read back the required checks and protected environments after a repository move. A fork does not inherit encrypted secrets or Azure federation; restore verified protected references without relaxing vault networking, roles, main-only guards or approvals. Current V2 staging federation has exact `repo:anungisa/nzila-os:environment:ue-staging-plan` and `...:ue-staging` subjects with the existing GitHub issuer and Azure token-exchange audience. No role expansion accompanies them.

The December 7 local logical-restore drill used base `1acaf9966`, a named, ownership-labeled PostgreSQL 16 runtime and two fresh databases cloned from its canonical template. The unchanged repository catalog comparator matched before/after; a synthetic organization row recovered, and four existing native component files passed 46 tests without skips against restored clones. Both databases and the private dump were removed, followed by the owned fixture containers. This does not qualify a production database restore, an alternative production image, a different source candidate or the full native CI gate (including reviewed baseline, historical contexts and ClamAV). Preserve those gates and the original failed raw-comparison observations; raw PostgreSQL ACL/deparser spelling is not the repository's canonical comparison.

The operations snapshot must retain the observation timestamp and repository of each measured input. Re-generating a report cannot make stale or foreign-source DORA/cost values current. Keep unmeasured metrics null with the source needed, and query only the current repository's real build history.
