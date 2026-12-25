import { withApi, ApiError, z } from "@/lib/api/framework";
import { listAgreements } from "@/lib/services/cba-intelligence/extraction-service";
import { generateCSV } from "@/lib/csv-export";
import { localizedExportColumns, exportLocale } from "@/lib/export-locale";
import { NextResponse } from "next/server";
import { canReadUnreviewed, reviewStatusFilter } from "@/lib/services/cba-intelligence/review-visibility";

const LIST_PAGE_SIZE = 100;
const MAX_EXPORT_ROWS = 10000;

// ---------------------------------------------------------------------------
// GET /api/cba-intelligence/agreements/export — CSV export
// ---------------------------------------------------------------------------

const exportQuerySchema = z.object({
  locale: z.enum(["en-CA", "fr-CA"]).default("en-CA"),
  search: z.string().max(200).optional(),
  jurisdiction: z.string().optional(),
  sector: z.string().optional(),
  reviewStatus: z.string().optional(),
});

const CSV_COLUMNS = [
  "id",
  "title",
  "employer_normalized",
  "union_normalized",
  "local_entity",
  "jurisdiction",
  "sector",
  "effective_date",
  "expiry_date",
  "term_months",
  "employee_coverage",
  "review_status",
  "overall_confidence",
  "source_url",
  "created_at",
] as const;

export const GET = withApi(
  {
    auth: { minRole: "member" },
    entitlement: "commercial_reporting",
    query: exportQuerySchema,
    openapi: {
      tags: ["CBA Intelligence"],
      summary: "Export CBA agreements as CSV",
    },
  },
  async ({ query: requested, userId, organizationId }) => {
    const { locale: requestedLocale, ...filters } = requested;
    const locale = exportLocale(requestedLocale ?? "en-CA");
    const query = { ...filters, reviewStatus: reviewStatusFilter(await canReadUnreviewed(userId, organizationId), requested.reviewStatus) };
    // listAgreements serves at most 100 rows a page whatever limit is asked, so the export reads every page. When the
    // matching set is larger than the export bound the request is refused: a file that silently stops at the first page is not
    // the export that was asked for.
    const first = await listAgreements(query, { page: 1, limit: LIST_PAGE_SIZE });
    if (first.total > MAX_EXPORT_ROWS) {
      throw ApiError.badRequest(
        locale === "fr-CA"
          ? `L’exportation contiendrait ${first.total} conventions, au-delà de la limite de ${MAX_EXPORT_ROWS}. Précisez les filtres et réessayez.`
          : `The export would contain ${first.total} agreements, over the limit of ${MAX_EXPORT_ROWS}. Narrow the filters and try again.`,
      );
    }
    const rows = [...first.items];
    for (let page = 2; rows.length < first.total; page += 1) {
      const next = await listAgreements(query, { page, limit: LIST_PAGE_SIZE });
      if (next.items.length === 0) break;
      rows.push(...next.items);
    }

    const values = rows.map(row => [
      row.id, row.title, row.employerNormalized, row.unionNormalized, row.localEntity,
      row.jurisdiction, row.sector, row.effectiveDate?.toISOString() ?? null,
      row.expiryDate?.toISOString() ?? null, row.termMonths, row.employeeCoverage,
      row.reviewStatus, row.overallConfidence, row.sourceUrl, row.createdAt?.toISOString() ?? null,
    ]);
    const columns = CSV_COLUMNS.map((header, index) => ({ header, accessor: (row: (string | number | null)[]) => row[index] }));
    const csv = generateCSV(values, localizedExportColumns(columns, locale));

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Language": locale,
        "Cache-Control": "private, no-store",
        "Content-Disposition": `attachment; filename="cba-agreements-${new Date().toISOString().split("T")[0]}.csv"`,
      },
    });
  },
);
