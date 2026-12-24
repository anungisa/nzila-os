# CIVIC / CLEAR / SAGE — C1 doctrine amendment proposal

**Record:** CCS-C1-DOCTRINE-AMENDMENT-PROPOSAL-2026-12-24  
**Programme:** CCS-UDP-01  
**Date:** 2026-12-24  
**Owner grant recorded:** `ACCEPT_C1_AS_SCOPED` / `C1_GRANTED_AS_SCOPED`  
**Proposal status:** `IMPLEMENTED` — owner-authorized bounded machine amendment applied  
**Owner implementation authorization:** `AUTHORIZE_C1_DOCTRINE_AMENDMENT` 2026-12-24  
**Machine authority now:** `runtimeAuthorization.authorized = false`  
**Scoped C1 machine permission:** `runtimeAuthorization.c1ProductShell`  
**Public runtime now:** `CIVIC_PRODUCT_GO_LIVE = NO_GO`

This record originally proposed a bounded amendment of `governance/foundations/civic-oci-doctrine.contract.json` and its validator. The owner authorized that amendment on 2026-12-24. The implemented machine permission keeps `authorized` `false`, names `apps/civic/product-shell` separately from the frozen kernel, and does not admit demonstration, release, production, or public runtime. Product-shell UI is not added by this amendment pass.

Companion records:

- `CIVIC_C1_OWNER_GRANT_2026-12-24.md`
- `CIVIC_C1_AUTHORIZATION_PACKET_DRAFT_2026-12-24.md`

---

## 1. Why the current contract cannot express scoped C1

The owner grant authorizes development of a protected CIVIC product shell, separate from the frozen synthetic kernel, on fictional/synthetic data only. The current machine contract has no field for that grant.

### 1.1 `authorized` is a general boolean, and it must remain `false`

`governance/foundations/civic-oci-doctrine.contract.json` currently records:

```json
"runtimeAuthorization": {
  "authorized": false,
  "applicationRoot": "apps/civic"
}
```

`scripts/lib/civic-oci-doctrine.ts` fail-closes unless that boolean is exactly `false`:

- `validateContract` emits `CIVIC_RUNTIME_UNAUTHORIZED` when `runtimeAuthorization.authorized !== false`.
- Slice 0, Slice 1, Slice 2, human-plan, and Round 1 admission functions all require `authorized !== false` to deny.
- `tooling/contract-tests/civic-oci-doctrine-integrity.test.ts` expects `authorized` to be `false` and includes `rejects unrestricted boolean even alongside scoped grant`.

Setting `authorized` to `true` would therefore:

1. Fail current CI immediately, because the validator treats any non-`false` value as unauthorized general runtime.
2. If a later patch made `true` succeed, become an unrestricted runtime signal. The contract rationale states that the boolean exists because no existing machine authority distinguishes an intentional app placeholder from authorization to add product runtime code.
3. Collapse the three-way distinction among protected-shell development, private fictional demonstration, and product release.
4. Create an implicit public-runtime reading of `applicationRoot: "apps/civic"` even though C1 does not grant public launch.

A boolean flip is not a safe expression of bounded C1. This proposal does not recommend it.

### 1.2 Historical Slice 0–2 grants cannot be reused

The contract still contains historical `slice0`, `slice1`, and `slice2` objects. Those grants are expired or revoked. Proof records mark authorization terminated. `apps/civic/src/authorization.ts` still calls `assertCivicSlice0Authorized`, which now throws because Slice 0 execution is terminated.

Reopening those slices, extending their expiry, or treating them as C1 would violate the ceiling freeze, the C1 packet, and the owner grant. C1 is a new grant. It is not Slice 3 and it is not a revival of Slice 0–2.

### 1.3 The runtime key set is closed

`slice0Allowed` and later archival gates reject unknown `runtimeAuthorization` keys. The allowed keys are currently:

- `authorized`
- `applicationRoot`
- `authority`
- `rationale`
- `slice0`
- `slice1`
- `slice2`

Adding a C1 or product-shell object without a coordinated validator and test change would fail closed. That fail-closed behaviour is correct. It also means scoped C1 cannot be expressed by dropping a new JSON field into the current contract and leaving the validator unchanged.

### 1.4 Archive review freezes the current contract and the whole `apps/civic` tree

`validateCivicArchiveReview` is the CI doctrine check. It:

- requires `authorized === false`;
- fingerprints `governance/foundations/civic-oci-doctrine.contract.json` in `docs/public-service/operations/civic-archive/CIVIC_PORTFOLIO_PATH_MANIFEST.json`;
- fingerprints `apps/civic/src/kernel.ts` and the rest of the terminated proof tree;
- treats any new file under `apps/civic` as `CIVIC_SLICE0_ARCHIVE_INVALID`.

Therefore:

- changing the doctrine contract without an owner-authorized archive-packaging update would fail CI;
- adding `apps/civic/app` or any other product-shell file today would fail archive review and runtime scanning;
- `kernel.ts` must remain byte-stable unless a later amendment explicitly keeps that fingerprint while allowing a separately named shell path.

### 1.5 Public runtime and first-touch posture are still closed

Adversarial acceptance records: no live CIVIC route may be added while `runtimeAuthorization.authorized = false`. First-touch CIVIC pages remain feedback-only. C01 remains open. C1 development authorization does not amend that public posture.

---

## 2. Required properties of a later amendment

A later owner-authorized amendment may proceed only if all of the following remain true after the change.

1. `runtimeAuthorization.authorized` stays `false`.
2. Historical `slice0`, `slice1`, and `slice2` objects stay byte-equivalent to the terminated grants. They are not re-enabled.
3. Slice 3 remains absent and unauthorized.
4. `apps/civic/src/kernel.ts` remains unchanged. `syntheticOnly` and `assertRuntimeAuthorization()` stay in force. `assertCivicSlice0Authorized` continues to refuse execution.
5. Public CIVIC runtime stays closed. `CIVIC_PRODUCT_GO_LIVE` stays `NO_GO`. No public route, public hosting, or first-touch posture change is admitted.
6. Private fictional demonstration stays a later gate. The amendment must not treat C1 as demo admission.
7. Product release stays a later gate. C5 and C6 remain separate.
8. The product-shell path is named separately from the frozen kernel and from `applicationRoot` as a whole.
9. Union Eyes paths remain out of scope. CIVIC aliases in other apps remain unauthorized.
10. Tests continue to fail closed for the frozen kernel, historical slices, unrestricted `authorized=true`, public runtime, and new un-named `apps/civic` files.

If any of those properties cannot be preserved, the amendment must stop.

---

## 3. Implemented bounded contract shape

The following shape was proposed for a later owner-authorized amendment and is now applied. The implemented object also binds `effectiveAt`, `expiresAt`, `revokedAt`, `authorizedPaths`, and `permittedActions` so the permission is enforceable rather than a second boolean.

Keep the existing general flag closed:

```json
"runtimeAuthorization": {
  "authorized": false,
  "applicationRoot": "apps/civic",
  "slice0": { "...terminated historical grant unchanged..." },
  "slice1": { "...terminated historical grant unchanged..." },
  "slice2": { "...terminated historical grant unchanged..." },
  "c1ProductShell": {
    "enabled": true,
    "scope": "c1-protected-product-shell-development",
    "decisionArtifact": "docs/public-service/operations/CIVIC_C1_OWNER_GRANT_2026-12-24.md",
    "ownerDecision": "ACCEPT_C1_AS_SCOPED",
    "status": "C1_GRANTED_AS_SCOPED",
    "developmentAuthorized": true,
    "privateFictionalDemonstrationAuthorized": false,
    "productReleaseAuthorized": false,
    "publicRuntimeAuthorized": false,
    "frozenKernelPath": "apps/civic/src/kernel.ts",
    "frozenKernelMutable": false,
    "productShellRoot": "apps/civic/product-shell",
    "dataBoundary": "FICTIONAL_SYNTHETIC_ONLY",
    "environment": "DEDICATED_SAGE_STAGING_OR_LOCAL_SYNTHETIC",
    "production": false,
    "deployment": false,
    "personas": "FICTIONAL_DEMONSTRATION_OPERATORS_ONLY",
    "reuseHistoricalSlices": false,
    "slice3": false
  }
}
```

Notes on the proposed names:

- `c1ProductShell` is a scoped development grant. It is not a substitute for `authorized`.
- `productShellRoot` is deliberately not `apps/civic` and not `apps/civic/src`. The frozen kernel lives under `apps/civic/src`. A later implementation may choose another dedicated directory, but it must be named, must not include `apps/civic/src/kernel.ts`, and must not be inferred from `applicationRoot`.
- `privateFictionalDemonstrationAuthorized` and `productReleaseAuthorized` stay `false` so later gates cannot be inferred from C1.
- `authorized` stays `false` so current fail-closed checks for general/public runtime continue to hold.

SAGE development paths (`packages/sage-core`, `apps/platform-admin` SAGE surfaces) are outside `apps/civic` runtime scanning. They do not require `authorized=true`. They still require the owner grant’s path, data, and environment bounds, plus later migration/CI ownership reconciliation.

---

## 4. Proposed validator and archive changes

The owner-authorized implementation applies the following.

### 4.1 Contract and validator

- Extend the closed `runtimeAuthorization` key set to include `c1ProductShell` only when the object matches the exact owner grant.
- Keep `validateContract` requiring `authorized === false`.
- Add a dedicated C1 admission function that fail-closes unless:
  - owner decision is `ACCEPT_C1_AS_SCOPED`;
  - status is `C1_GRANTED_AS_SCOPED`;
  - development is true;
  - demonstration, release, public runtime, production, and deployment are false;
  - data boundary is `FICTIONAL_SYNTHETIC_ONLY`;
  - frozen kernel path is `apps/civic/src/kernel.ts` and `frozenKernelMutable` is false;
  - product-shell root is the named separate path;
  - historical slices remain terminated.
- Teach `validateRuntime` and `validateArchivedSlice0` to keep every current `apps/civic` proof file frozen, while allowing only files under the named product-shell root.
- Continue to reject `apps/civic/app` or any other unnamed runtime directory.
- Continue to reject CIVIC aliases in `apps/union-eyes`, `apps/platform-admin`, or any other app.
- Keep `assertCivicSlice0Authorized`, `assertCivicSlice1Authorized`, and `assertCivicSlice2Authorized` refusing execution.

### 4.2 Archive packaging

- Update `CIVIC_PORTFOLIO_PATH_MANIFEST.json` and `ARCHIVE_PATH_MANIFEST_SHA256` only as part of the same owner-authorized amendment.
- Keep `apps/civic/src/kernel.ts` fingerprint unchanged.
- Record the doctrine-contract fingerprint change as a governance amendment, not as a silent proof-source edit.

### 4.3 Tests that must still fail closed

Existing and new tests must continue to reject:

- `runtimeAuthorization.authorized = true`;
- mutation of `apps/civic/src/kernel.ts`;
- reopening Slice 0, Slice 1, or Slice 2;
- adding Slice 3;
- new files under `apps/civic/src` other than the frozen archive;
- public routes, production flags, deployment flags, or real-data boundaries;
- CIVIC runtime aliases outside the canonical root;
- product-shell files outside the named product-shell root;
- any C1 object that sets demonstration, release, or public runtime to true.

A passing C1 fixture, if later added, must still show `authorized === false` and must still throw from the historical slice assertion functions.

### 4.4 Kernel lock

`apps/civic/src/kernel.ts` currently constructs `CivicKernel` only after `assertRuntimeAuthorization()`, which calls `assertCivicSlice0Authorized`. That execution path must remain terminated. Product-shell code must not import the frozen kernel as a live runtime, must not strip `syntheticOnly`, and must not treat kernel construction as C1 admission.

---

## 5. What this proposal does not authorize

This proposal does not:

- amend the doctrine contract;
- change `scripts/lib/civic-oci-doctrine.ts` or the integrity tests;
- set `runtimeAuthorization.authorized` to `true`;
- unlock `apps/civic/src/kernel.ts`;
- add `apps/civic` product-shell files;
- admit private fictional demonstration;
- grant product release, C4, C5, or C6;
- deploy staging, change Azure, or change DNS;
- edit `apps/union-eyes`;
- merge OCI draft PRs #6–#25.

---

## 6. Machine gate after implementation

The owner authorized this bounded amendment on 2026-12-24. After implementation:

- `runtimeAuthorization.authorized` remains `false`;
- `runtimeAuthorization.c1ProductShell` is the scoped development permission;
- files under `apps/civic/product-shell` are machine-permitted only while that grant remains exact, effective, unrevoked, and in scope;
- unnamed `apps/civic` paths, including `apps/civic/app` and `apps/civic/src`, remain fail-closed;
- the frozen kernel stays locked; historical slices stay terminated; public CIVIC launch stays `NO_GO`;
- private fictional demonstration, product release, C4, C5, and C6 remain later gates.

This amendment does not add product-shell UI. Later product-shell work may proceed only under the named path and the C1 bounds.
