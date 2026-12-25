// Shared helpers for full-text search (issues and knowledge base).

const WORD_CHAR = /[\p{L}\p{N}]/u;
const REGEX_CACHE_MAX = 512;
const prefixRegexCache = new Map<string, RegExp>();

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Word-prefix Unicode matcher for a single term (stateless, cached to avoid per-row recompilation). */
function prefixRegex(term: string): RegExp {
  let re = prefixRegexCache.get(term);
  if (!re) {
    if (prefixRegexCache.size >= REGEX_CACHE_MAX) prefixRegexCache.clear();
    re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(term)}`, 'iu');
    prefixRegexCache.set(term, re);
  }
  return re;
}

/** Search terms, lowercased, without punctuation (like the search indexes: word prefixes). */
export function searchTerms(query: string) {
  return query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Does the text contain every search term as a word prefix? */
export function hasAllTerms(source: string, terms: string[]) {
  if (terms.length === 0) return false;
  for (const term of terms) {
    if (term.length === 0) {
      if (!WORD_CHAR.test(source)) return false;
      continue;
    }
    if (!prefixRegex(term).test(source)) return false;
  }
  return true;
}

/** Short excerpt around the first matching search term (for the result list). */
export function snippet(source: string, terms: string[]) {
  const lower = source.toLowerCase();
  const hits = terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0);
  const at = hits.length ? Math.min(...hits) : 0;
  const start = Math.max(0, at - 40);
  const text = source.slice(start, start + 140).replace(/\s+/g, ' ').trim();
  return (start > 0 ? '…' : '') + text + (start + 140 < source.length ? '…' : '');
}
