/** CSV helpers shared by every export. */

/** Quote a cell and neutralise spreadsheet formula injection (=, +, -, @, tab, CR). */
export function csvCell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** UTF-8 CSV with BOM (so Excel detects the encoding) and CRLF line endings. */
export function toCsvString(
  header: readonly string[],
  rows: ReadonlyArray<readonly string[]>,
): string {
  return '﻿' + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
