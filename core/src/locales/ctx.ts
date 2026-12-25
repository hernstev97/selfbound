// Context key helper kept outside core/src/i18n.ts so lazy locale chunks (e.g. German loaded
// during startLocale's top-level await) do not import back into the startup chunk and deadlock.

/** Separator between context and text in keys of tc(), as in gettext. */
export const CONTEXT = '\u0004';

/** Dictionary key for tc(), for dictionary files: `[ctx('verb', 'Open')]: 'Öffnen'`. */
export function ctx(context: string, text: string): string {
  return `${context}${CONTEXT}${text}`;
}
