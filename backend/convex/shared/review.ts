// Decisions and testing protocol per team (SELF-117): shared types, limits and pure helpers.
// This file must not import anything from Convex; it also runs in the browser.

export const DECISION_STATUSES = ['open', 'decided', 'dismissed'] as const;
export type DecisionStatus = (typeof DECISION_STATUSES)[number];

export interface DecisionOption {
  id: string;
  label: string;
  description?: string;
  recommended?: boolean;
}

export const DECISION_LIMITS = {
  titleMax: 300,
  contextMax: 50_000,
  optionsMax: 9,
  optionIdMax: 40,
  optionLabelMax: 200,
  optionDescriptionMax: 1000,
  customAnswerMax: 4000,
  noteMax: 4000,
  listMax: 500,
} as const;

export interface TestStep {
  id: string;
  text: string;
  done: boolean;
}

export const TEST_LIMITS = {
  stepsMax: 50,
  stepTextMax: 500,
  notesMax: 20_000,
} as const;

/** Default short ID for an option when none is given: A, B, C … */
export function defaultOptionId(index: number): string {
  return index >= 0 && index < 26 ? String.fromCharCode(65 + index) : String(index + 1);
}

/**
 * Marker line at the top of a rework comment from the testing protocol: renders as a warning panel
 * in the UI and lets agents spot testing findings directly in `get_issue` comments.
 */
export const REWORK_MARKER = '[!WARNING] Needs rework (Testing protocol)';

export function formatReworkComment(note: string): string {
  const lines = note.trim().replace(/\r\n?/g, '\n').split('\n');
  return [`> ${REWORK_MARKER}`, ...lines.map((line) => (line ? `> ${line}` : '>'))].join('\n');
}

export interface MarkdownImage {
  src: string;
  alt: string;
}

/**
 * Extracts embedded Markdown images `![alt](url)` from a text, skipping fenced code blocks,
 * inline code spans and in-flight `#upload-…` placeholders.
 */
export function extractMarkdownImages(markdown: string): MarkdownImage[] {
  if (!markdown || !markdown.includes('![')) return [];
  const out: MarkdownImage[] = [];
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;
  for (const line of lines) {
    const trimmed = line.trimStart();
    if (fenceChar) {
      let run = 0;
      while (trimmed[run] === fenceChar) run++;
      if (run >= fenceLen && trimmed.slice(run).trim() === '') {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }
    const open = /^(`{3,}|~{3,})/.exec(trimmed);
    if (open) {
      const marker = open[1]!;
      if (!(marker[0] === '`' && trimmed.slice(marker.length).includes('`'))) {
        fenceChar = marker[0] as '`' | '~';
        fenceLen = marker.length;
        continue;
      }
    }
    let i = 0;
    while (i < line.length) {
      if (line[i] === '`') {
        let ticks = 1;
        while (line[i + ticks] === '`') ticks++;
        // CommonMark inline code spans close on a run of the exact same backtick length.
        let pos = i + ticks;
        let close = -1;
        while (pos < line.length) {
          const next = line.indexOf('`', pos);
          if (next < 0) break;
          let len = 1;
          while (line[next + len] === '`') len++;
          if (len === ticks) {
            close = next;
            break;
          }
          pos = next + len;
        }
        i = close < 0 ? i + ticks : close + ticks;
        continue;
      }
      if (line[i] === '!' && line[i + 1] === '[') {
        const altEnd = line.indexOf(']', i + 2);
        if (altEnd > 0 && line[altEnd + 1] === '(') {
          const urlStart = altEnd + 2;
          let depth = 1;
          let j = urlStart;
          while (j < line.length && depth > 0) {
            if (line[j] === '(') depth++;
            else if (line[j] === ')') depth--;
            if (depth > 0) j++;
          }
          if (depth === 0) {
            const alt = line.slice(i + 2, altEnd).trim();
            let raw = line.slice(urlStart, j).trim();
            if (raw.startsWith('<')) {
              const gt = raw.indexOf('>');
              raw = gt > 0 ? raw.slice(1, gt).trim() : raw;
            } else {
              const space = raw.search(/\s/);
              if (space > 0) raw = raw.slice(0, space);
            }
            if (raw && !raw.startsWith('#') && /^(https?:\/\/|\/img\/|\/ghmedia\/)/i.test(raw)) {
              out.push({ src: raw, alt });
            }
            i = j + 1;
            continue;
          }
        }
      }
      i++;
    }
  }
  return out;
}
