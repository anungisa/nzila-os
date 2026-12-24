# CIVIC product shell (C1 development)

Protected institutional product shell for CCS-UDP-01. This directory is the only
named C1 product-shell path: `apps/civic/product-shell`.

- Data: fictional / synthetic demonstration records only
- Runtime: local development. Private demonstration, product release, and public launch remain unauthorized
- `CIVIC_PRODUCT_GO_LIVE = NO_GO`
- Frozen kernel `apps/civic/src/kernel.ts` is not imported
- SAGE business logic is consumed from `@nzila/sage-core` (K1–K8). This shell does not reimplement those contracts

This package is self-contained because the monorepo workspace glob `apps/*` does
not include `apps/civic/product-shell`, and C1 authorized paths do not include
root workspace files.

```bash
cd apps/civic/product-shell
pnpm install --ignore-workspace
pnpm test
pnpm exec tsc --noEmit
pnpm dev
```

The monorepo workspace glob is `apps/*`, so this nested package is not a
workspace member. Root `pnpm-workspace.yaml` is outside C1 authorized paths and
was not edited.

Local URL: `http://127.0.0.1:3026`
