/**
 * A table list for a sentence or a line of a report: the first names, then how many more there are. The row-level-security measurement lists every
 * protected table, which is hundreds of names; the count stays exact in the metric, the text stays readable.
 */
export function formatTableList(
  tables: readonly string[],
  limit = 12,
  words: { none: string; more: (count: number) => string } = { none: 'None reported', more: (count) => `and ${count} more` },
): string {
  if (tables.length === 0) return words.none;
  if (tables.length <= limit) return tables.join(', ');
  return `${tables.slice(0, limit).join(', ')} ${words.more(tables.length - limit)}`;
}
