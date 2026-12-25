// Markdown rendering: `marked` + `DOMPurify`, loaded on demand (not in the start bundle).
// Output is always sanitized; links open in a new tab; task lists render as checkboxes.
// Code blocks with a language get colored once the highlighter (`highlight.ts`, loaded by
// highlightLoad.ts) is there; until then they are neutral text in the same place.
// The setup (rules, code blocks, images, Drive videos) lives in markdownRender.ts and loads with it.

let highlighter: typeof import('./highlight.ts') | null = null;
const highlightListeners = new Set<(loaded?: readonly string[]) => void>();
let version = 0;

/** Highlighted HTML for code in a known language, or null while it is not ready. */
export const highlightedCode = (code: string, info: string) => highlighter?.highlightCode(code, info) ?? null;

/** Changes when colors can come out differently (loaded, other theme); rendered HTML from before is stale then. */
export const highlightVersion = () => version;

/** Called after highlighting became available or changed (a new version). Returns the unsubscribe function. */
export function onHighlightChange(listener: (loaded?: readonly string[]) => void) {
  highlightListeners.add(listener);
  return () => void highlightListeners.delete(listener);
}

/** For highlightLoad.ts: the loaded highlighter. */
export function setHighlighter(module: typeof import('./highlight.ts')) {
  highlighter = module;
}

/**
 * For highlightLoad.ts: grammars or theme changed. Evicts only cached documents whose code blocks
 * could change, keeping code-free documents (and unrelated grammars) cached.
 */
export function highlightChanged(loaded?: readonly string[]) {
  if (loaded && loaded.length === 0) return;
  version++;
  if (loaded) {
    const loadedSet = new Set(loaded);
    for (const [key, entry] of cache) {
      if (!entry.langs) continue;
      if (!highlighter || entry.langs.some((lang) => loadedSet.has(highlighter!.languageOf(lang) ?? ''))) {
        cache.delete(key);
      }
    }
  } else {
    for (const [key, entry] of cache) {
      if (entry.langs) cache.delete(key);
    }
  }
  for (const listener of [...highlightListeners]) listener(loaded);
}

let render: ((markdown: string, teamKeys: ReadonlySet<string>) => string) | null = null;
let embeds: ((root: HTMLElement) => (() => void) | undefined) | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
let activeLangs: Set<string> | null = null;

export function loadMarkdown(): Promise<void> {
  loading ??= Promise.all([import('marked'), import('dompurify'), import('./markdownRender.ts')])
    .then(([{ Marked }, { default: DOMPurify }, setup]) => {
      render = setup.createRender(Marked, DOMPurify, (text, lang) => {
        if (lang) activeLangs?.add(lang);
        return highlighter?.highlightCode(text, lang) ?? null;
      });
      embeds = setup.driveEmbeds;
      for (const l of listeners) l();
      listeners.clear();
    })
    .catch((error: unknown) => {
      loading = null;
      throw error;
    });
  return loading;
}

export function markdownReady() {
  return render !== null;
}

interface CacheEntry {
  html: string;
  /** Info strings of highlighted code blocks in the document, or null when code-free. */
  langs: readonly string[] | null;
}

// Remember recently rendered texts: peek and detail show the same description, and switching between
// list and issue often reopens the same one (marked + DOMPurify cost ~2 ms per text).
const cache = new Map<string, CacheEntry>();
const CACHE_SIZE = 64;

/** Team keys: bare identifiers with these keys ("ACME-106") become links. */
let teamKeys: ReadonlySet<string> = new Set();
export function setLinkKeys(keys: readonly string[]) {
  const next = [...keys].sort().join(',');
  if (next === [...teamKeys].sort().join(',')) return;
  teamKeys = new Set(keys);
  cache.clear();
}

/** Sanitized HTML, or null while the library is loading. */
export function renderMarkdown(markdown: string): string | null {
  if (!render) return null;
  let entry = cache.get(markdown);
  if (entry !== undefined) {
    cache.delete(markdown);
  } else {
    const langs = new Set<string>();
    activeLangs = langs;
    let html: string;
    try {
      html = render(markdown, teamKeys);
    } finally {
      activeLangs = null;
    }
    entry = { html, langs: langs.size > 0 ? [...langs] : null };
    if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value!);
  }
  cache.set(markdown, entry);
  return entry.html;
}

export function onMarkdownReady(cb: () => void): () => void {
  if (render) {
    cb();
    return () => {};
  }
  listeners.add(cb);
  void loadMarkdown().catch(() => {});
  return () => {
    listeners.delete(cb);
  };
}

/** Insert Drive players into rendered Markdown once visible (markdownRender.ts). */
export function driveEmbeds(root: HTMLElement): (() => void) | undefined {
  return embeds?.(root);
}

/** Cards for YouTube and X links (embedCards.ts, own chunk, loaded only for texts that have one). */
export function cardEmbeds(root: HTMLElement): (() => void) | undefined {
  if (!root.querySelector('.embed[data-embed]')) return;
  let stop: (() => void) | undefined;
  let dead = false;
  void import('./embedCards.ts').then(
    (module) => {
      if (!dead) stop = module.mountEmbeds(root);
    },
    () => {}, // the links stay links
  );
  return () => {
    dead = true;
    stop?.();
  };
}

/**
 * The text without agent details (shown closed once rendered), for plain-text views: a quote starting
 * with `[!AGENT]` up to the next blank line (lazy continuation lines included), not inside code fences.
 */
export function withoutAgentDetails(markdown: string) {
  if (!/\[!agent\]/i.test(markdown)) return markdown;
  const kept: string[] = [];
  let fence = '';
  let skipping = false;
  for (const line of markdown.split('\n')) {
    if (skipping && line.trim()) continue;
    skipping = false;
    const run = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (run?.[0] === fence[0] && run.length >= fence.length) fence = '';
    } else if (run) fence = run;
    else if (/^ {0,3}>[ \t]*\[!agent\]/i.test(line)) {
      skipping = true;
      continue;
    }
    kept.push(line);
  }
  return kept.join('\n');
}

/** Short plain version without Markdown syntax (peek, preview). Agent details are left out. */
export function plainText(markdown: string, max = 600) {
  return withoutAgentDetails(markdown)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_`>~]/g, '')
    .replace(/^\s*\[![A-Za-z]+\]\s*/gm, '') // info panel marker (the title stays)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s*[-+]\s+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}
