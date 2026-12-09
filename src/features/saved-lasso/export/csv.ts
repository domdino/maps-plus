import { toCsvString } from '@/shared/csv';
import { COLUMNS, row, type ExportPlace } from './common';

/** UTF-8 CSV with BOM so Excel detects the encoding. */
export function toCsv(places: ExportPlace[]): string {
  return toCsvString(
    COLUMNS,
    places.map((p) => {
      const r = row(p);
      return COLUMNS.map((c) => r[c]);
    }),
  );
}
