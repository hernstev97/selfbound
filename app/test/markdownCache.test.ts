// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { syntaxSet } from '../src/lib/look/syntax.ts';
import { look } from '../src/lib/look/index.ts';
import { loadGrammars } from '../src/lib/highlightLoad.ts';
import { highlightChanged, highlightVersion, loadMarkdown, onHighlightChange, renderMarkdown } from '../src/lib/markdown.ts';

describe('markdown & highlight selective cache eviction', () => {
  it('does not bump version on already-loaded grammars and preserves code-free & unrelated cache entries', async () => {
    look.syntax.set(syntaxSet(1, null, null));
    await loadMarkdown();

    const plainDoc = 'Just a **plain** comment without code fences.';
    const tsDoc = '```ts\nconst answer: number = 42;\n```';
    const pyDoc = '```py\ndef answer():\n    return 42\n```';

    // Render before highlighting loads: all neutral.
    const plainBefore = renderMarkdown(plainDoc)!;
    const tsBefore = renderMarkdown(tsDoc)!;
    const pyBefore = renderMarkdown(pyDoc)!;
    expect(tsBefore).not.toContain('class="tk"');
    expect(pyBefore).not.toContain('class="tk"');

    // Load TypeScript: notifies with ['typescript'] and re-colors TS, leaving Python neutral.
    const events: (readonly string[] | undefined)[] = [];
    const stop = onHighlightChange((loaded) => events.push(loaded));
    await loadGrammars(['typescript']);
    expect(events).toEqual([['typescript']]);
    const verAfterTs = highlightVersion();
    const tsAfter = renderMarkdown(tsDoc)!;
    expect(tsAfter).toContain('class="tk"');
    expect(renderMarkdown(pyDoc)).toBe(pyBefore);
    expect(renderMarkdown(plainDoc)).toBe(plainBefore);

    // Repeating loadGrammars for an already-loaded grammar (or empty list) is a no-op.
    await loadGrammars(['typescript']);
    await loadGrammars([]);
    expect(highlightVersion()).toBe(verAfterTs);
    expect(events).toHaveLength(1);

    // Loading an unrelated grammar (python) evicts only Python docs, keeping plain & TS cached.
    const spy = vi.spyOn(document, 'createElement');
    await loadGrammars(['python']);
    expect(events).toEqual([['typescript'], ['python']]);
    expect(highlightVersion()).toBe(verAfterTs + 1);

    spy.mockClear();
    // Plain doc & TS doc stay cached (no DOMPurify DOM work).
    expect(renderMarkdown(plainDoc)).toBe(plainBefore);
    expect(renderMarkdown(tsDoc)).toBe(tsAfter);
    expect(spy).not.toHaveBeenCalled();

    // Python doc was evicted and is now syntax-highlighted.
    const pyAfter = renderMarkdown(pyDoc)!;
    expect(pyAfter).toContain('class="tk"');

    // Full theme change (highlightChanged() with no args) still keeps code-free docs cached.
    highlightChanged();
    spy.mockClear();
    expect(renderMarkdown(plainDoc)).toBe(plainBefore);
    expect(spy).not.toHaveBeenCalled();

    // Empty loaded array is ignored.
    const verNow = highlightVersion();
    highlightChanged([]);
    expect(highlightVersion()).toBe(verNow);

    stop();
    spy.mockRestore();
  });
});
