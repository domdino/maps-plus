/**
 * Localised text matchers for Google Maps UI strings. Only English is verified so far; add a
 * language once you've checked it in a real Maps session. Everything falls back to structural
 * detection when no matcher hits.
 */
export const IMAGE_CAPTURE_LABELS: Record<string, string[]> = {
  // Verified: 2026-11 (en-US)
  en: ['Image capture'],
};

/** All known prefixes, longest first. */
export function imageCapturePrefixes(): string[] {
  return Object.values(IMAGE_CAPTURE_LABELS)
    .flat()
    .sort((a, b) => b.length - a.length);
}

/** Does `text` look like "Image capture: Jun 2023"? */
export function isImageCaptureText(text: string): boolean {
  const t = text.trim();
  return imageCapturePrefixes().some((p) => t.startsWith(p));
}

/** The "Saved" nav-rail item. Verified: 2026-11-13 (en-US). */
export const SAVED_LABELS: Record<string, string[]> = {
  en: ['Saved'],
};

export function isSavedText(text: string): boolean {
  const t = text.trim();
  return Object.values(SAVED_LABELS).some((l) => l.includes(t));
}

/**
 * Status lines Maps shows in saved-list rows. Verified: 2026-12-09 (en-US), in the Starred list:
 * a row's text is `name | 4.7(123) | <category or status>`, with the status replacing the category.
 */
export const CLOSED_LABELS: Record<string, { permanent: string[]; temporary: string[] }> = {
  en: { permanent: ['Permanently closed'], temporary: ['Temporarily closed'] },
};

export function closedStatus(line: string): 'permanent' | 'temporary' | null {
  const t = line.trim().toLowerCase();
  for (const l of Object.values(CLOSED_LABELS)) {
    if (l.permanent.some((s) => s.toLowerCase() === t)) return 'permanent';
    if (l.temporary.some((s) => s.toLowerCase() === t)) return 'temporary';
  }
  return null;
}
