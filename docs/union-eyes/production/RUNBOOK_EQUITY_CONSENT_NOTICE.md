# Runbook — publish a reviewed equity consent notice

**Status:** the tool is implemented and exercised on a real PostgreSQL with synthetic wording. It has not been run
against production, and **no reviewed wording exists yet**: the text is a privacy and legal decision, not an engineering one.

Tool: `apps/union-eyes/scripts/production/equity-notice-cli.ts` (logic in `equity-notice-publication.ts`).
It is an operator tool only. There is no HTTP route, and the application role can only read the table.

## Why it exists

Members are asked nothing about equity until a reviewed notice is in force. Until then `GET /api/equity/consent`
answers 501 and the screen says that nothing is asked. The notice says why the question is asked, who can read the
answers, how long they are kept and how to withdraw; a member agrees to one exact version of it.

## Preconditions (otherwise stop)

- The wording is final in English and in French, with no blank left to fill in, and a named person with authority over
  privacy has reviewed that exact wording. Keep their sign-off with the institution's records; the tool stores their
  name and the date, and cannot check that the review took place.
- The retention period in the wording is the number given to `--retention-days`.
- The reviewer is not the operator who runs the command.
- A temporary operator login that can write `public.equity_consent_notice_versions` and the audit tables, used from the
  in-VNet operator host and granted for this step only (see `RUNBOOK_FIRST_ADMIN_BOOTSTRAP.md`, Preconditions).

## Command

Put the reviewed wording in a file, `{"en": "…", "fr": "…"}`, then look at the plan. Nothing is written without `--publish`.

```
set OPERATOR_DATABASE_URL=postgres://<operator>:<from Key Vault>@<fqdn>:5432/ue_v2_prod?sslmode=require
pnpm --dir apps/union-eyes exec tsx scripts/production/equity-notice-cli.ts ^
  --notice-file <reviewed.json> --reviewed-by "<name of the reviewer>" --reviewed-at 2026-01-15T15:00:00-05:00 ^
  --retention-days <days> --audit-organization-id <uuid of the operating organization> --operator <operator id>
```

The plan names the version, when it starts, and the version it ends. Run the same command with `--publish` to write it.

| Outcome | Meaning |
| --- | --- |
| `PLANNED` | What would be written. Nothing changed. |
| `PUBLISHED` | The version was written; the previous one ended at the moment this one starts. |
| `ALREADY_PUBLISHED` | This exact wording, review and retention are already in force or scheduled. Nothing changed. |
| `REFUSED` (exit 2) | A code and a reason on stderr. Nothing changed. |

`--effective-from <date and time with offset>` schedules a version; it can never start in the past.

## Verification (read-only)

```
SELECT version, status, reviewed_by, reviewed_at, effective_from, effective_until, retention_days
  FROM public.equity_consent_notice_versions WHERE purpose = 'equity_self_identification' ORDER BY version;
SELECT user_id, resource_id, details FROM public.audit_logs WHERE action = 'equity.consent_notice.published';
```

Then open the page as a member in English and in French: the wording shown is the reviewed wording. Members who agreed to
an earlier version are asked to read the new one before their agreement is renewed.

## Withdrawing or correcting a notice

A published version is never edited: publish the corrected wording as a new version. What members shared earlier stays
readable and erasable by them alone, whichever notice is in force.
