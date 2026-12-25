import { describe, expect, test } from 'vitest';
import { hasAllTerms, searchTerms, snippet } from '../../convex/lib/search';

/** Reference word-splitting implementation to verify exact prefix semantics across edge cases. */
function referenceHasAllTerms(source: string, terms: string[]) {
  if (terms.length === 0) return false;
  const words = source.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return terms.every((term) => words.some((word) => word.startsWith(term)));
}

describe('search helpers', () => {
  test('searchTerms splits on punctuation and lowercases Unicode words', () => {
    expect(searchTerms('')).toEqual([]);
    expect(searchTerms('   --- !!!  ')).toEqual([]);
    expect(searchTerms('Speed-up: Über_Indexer (v2.0)!')).toEqual(['speed', 'up', 'über', 'indexer', 'v2', '0']);
  });

  test('hasAllTerms matches word prefixes across ASCII, punctuation, and Unicode boundaries', () => {
    expect(hasAllTerms('Speed up the indexer', [])).toBe(false);
    expect(hasAllTerms('', ['index'])).toBe(false);

    // Exact and prefix matches
    expect(hasAllTerms('indexer is slow', ['index'])).toBe(true);
    expect(hasAllTerms('The indexing pipeline', ['index', 'pipe'])).toBe(true);
    expect(hasAllTerms('re-index and foo_bar', ['index', 'bar'])).toBe(true);
    expect(hasAllTerms('(INDEX) "Quoted"', ['index', 'quot'])).toBe(true);
    expect(hasAllTerms('🚀launch v2', ['launch', 'v2'])).toBe(true);

    // Mid-word substrings must NOT match
    expect(hasAllTerms('reindexer', ['index'])).toBe(false);
    expect(hasAllTerms('v2indexer', ['index'])).toBe(false);
    expect(hasAllTerms('tüber', ['über'])).toBe(false);
    expect(hasAllTerms('123abc', ['abc'])).toBe(false);

    // Unicode case folding (German umlauts, ß/ẞ, accented Latin, Cyrillic)
    expect(hasAllTerms('Überraschung in der Straße', ['über', 'straß'])).toBe(true);
    expect(hasAllTerms('ÜBERRASCHUNG STRAẞE', ['über', 'straß'])).toBe(true);
    expect(hasAllTerms('CAFÉ résumé', ['café', 'rés'])).toBe(true);
    expect(hasAllTerms('Привет мир', ['прив', 'мир'])).toBe(true);

    // All terms required (order-independent)
    expect(hasAllTerms('spike when first opening', ['opening', 'spike', 'first'])).toBe(true);
    expect(hasAllTerms('spike when first opening', ['opening', 'spike', 'missing'])).toBe(false);

    // Regex metacharacters in raw terms are escaped safely
    expect(hasAllTerms('cost is (10+2) [usd]', ['10'])).toBe(true);
    expect(hasAllTerms('foo.bar', ['foo.b'])).toBe(true);
    expect(hasAllTerms('fooXbar', ['foo.b'])).toBe(false);
  });

  test('hasAllTerms matches the reference word-array implementation across diverse inputs', () => {
    const sources = [
      '',
      '---',
      'Speed up the indexer in selfbound',
      'foo_bar-baz/qux.quux (alpha) [beta] "gamma"',
      'reindexer v2indexer pre_indexer post-indexer',
      'Übung macht den Meister: Größe und STRAẞE',
      'Привет, мир! 42 версии v42',
      '🚀launch 🔥fast_start',
      'Multi\nline\ttext with\r\nCR/LF boundaries',
    ];
    const queries = [
      '',
      '---',
      'index',
      'speed index',
      'bar baz',
      'alpha gamma',
      'üb meister',
      'größ straß',
      'прив 42',
      'v4',
      'launch fast',
      'line cr',
      'missing',
    ];
    for (const source of sources) {
      for (const query of queries) {
        const terms = searchTerms(query);
        expect(hasAllTerms(source, terms), `source=${JSON.stringify(source)} query=${JSON.stringify(query)}`).toBe(
          referenceHasAllTerms(source, terms),
        );
      }
    }
  });

  test('snippet returns an excerpt around the earliest matching term', () => {
    const text = 'prefix '.repeat(20) + 'target word here ' + 'suffix '.repeat(30);
    const out = snippet(text, ['target']);
    expect(out.startsWith('…')).toBe(true);
    expect(out.endsWith('…')).toBe(true);
    expect(out).toContain('target word');
  });
});
