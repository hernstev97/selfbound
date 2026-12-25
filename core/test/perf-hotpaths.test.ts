// Regression tests for core hot-path optimizations:
// warm-start mirror dirty checks, cold-start bucket coalescing, incremental IssueSearch,
// display/column/theme fast paths, O(1) Shift+J selection, and team-add meta fast path.
import 'fake-indexeddb/auto';
import { describe, expect, test, vi } from 'vitest';
import { App } from '../src/app/index.ts';
import { Auth } from '../src/auth.ts';
import { Mirror } from '../src/idb.ts';
import { IssueSearch, loadFuzzy } from '../src/search.ts';
import { IssueStore } from '../src/store.ts';
import type { Issue, IssueDoc, IssueId, Meta } from '../src/types.ts';
import { doc, entry, fakeClient, flush, meta } from './helpers.ts';

await loadFuzzy();

let seq = 0;
const cache = (tag: string) => `perf-${tag}-${++seq}`;

describe('warm-start mirror dirty checks', () => {
  test('unchanged server buckets, meta, maxSeq, and inbox trigger zero mirror writes', async () => {
    const name = cache('warm-noop');
    const b0 = Array.from({ length: 64 }, (_, i) => doc(i));
    const b1 = Array.from({ length: 64 }, (_, i) => doc(64 + i));
    const b2 = Array.from({ length: 10 }, (_, i) => doc(128 + i));
    const seed = new Mirror(name, 0);
    seed.setMeta(meta);
    seed.setMaxSeq(137);
    seed.setInbox([entry('i0')]);
    seed.setBucket(0, b0);
    seed.setBucket(1, b1);
    seed.setBucket(2, b2);
    await seed.flush();

    const client = fakeClient();
    const store = new IssueStore(client as never, { cacheName: name });
    await store.start();
    expect(store.sync.get().phase).toBe('cache');

    const setBucket = vi.spyOn(Mirror.prototype, 'setBucket');
    const setMeta = vi.spyOn(Mirror.prototype, 'setMeta');
    const setMaxSeq = vi.spyOn(Mirror.prototype, 'setMaxSeq');
    const setInbox = vi.spyOn(Mirror.prototype, 'setInbox');
    try {
      client.push('meta:get', {}, structuredClone(meta));
      client.push('meta:counter', {}, { maxSeq: 137 });
      client.push('inbox:list', {}, [entry('i0')]);
      client.push('issues:bucket', { bucket: 2 }, structuredClone(b2));
      client.push('issues:bucket', { bucket: 1 }, structuredClone(b1));
      client.push('issues:bucket', { bucket: 0 }, structuredClone(b0));
      await flush();

      expect(store.sync.get().phase).toBe('live');
      expect(setBucket).not.toHaveBeenCalled();
      expect(setMeta).not.toHaveBeenCalled();
      expect(setMaxSeq).not.toHaveBeenCalled();
      expect(setInbox).not.toHaveBeenCalled();
    } finally {
      store.stop();
      setBucket.mockRestore();
      setMeta.mockRestore();
      setMaxSeq.mockRestore();
      setInbox.mockRestore();
    }
  });

  test('only buckets with actual changes are written back to the mirror', async () => {
    const name = cache('warm-partial');
    const b0 = [doc(0), doc(1)];
    const b1 = [doc(64), doc(65)];
    const seed = new Mirror(name, 0);
    seed.setMeta(meta);
    seed.setMaxSeq(65);
    seed.setInbox([]);
    seed.setBucket(0, b0);
    seed.setBucket(1, b1);
    await seed.flush();

    const client = fakeClient();
    const store = new IssueStore(client as never, { cacheName: name });
    await store.start();

    const setBucket = vi.spyOn(Mirror.prototype, 'setBucket');
    try {
      client.push('meta:get', {}, structuredClone(meta));
      client.push('meta:counter', {}, { maxSeq: 65 });
      client.push('inbox:list', {}, []);
      client.push('issues:bucket', { bucket: 0 }, structuredClone(b0));
      client.push('issues:bucket', { bucket: 1 }, [doc(64, { title: 'Changed on server' }), doc(65)]);
      await flush();

      expect(setBucket).toHaveBeenCalledTimes(1);
      expect(setBucket).toHaveBeenCalledWith(1, expect.any(Array));
    } finally {
      store.stop();
      setBucket.mockRestore();
    }
  });

  test('head updating a mirrored bucket still persists when the server bucket confirms', async () => {
    const name = cache('warm-head');
    const seed = new Mirror(name, 0);
    seed.setMeta(meta);
    seed.setMaxSeq(1);
    seed.setInbox([]);
    seed.setBucket(0, [doc(0, { title: 'Old title' }), doc(1)]);
    await seed.flush();

    const client = fakeClient();
    const store = new IssueStore(client as never, { cacheName: name });
    await store.start();

    const updated = [doc(0, { title: 'New from head' }), doc(1)];
    // Head updates memory before issues.bucket arrives; mirror still holds 'Old title'.
    client.push('issues:head', {}, { maxSeq: 1, buckets: [{ bucket: 0, docs: structuredClone(updated) }] });
    await flush();
    expect(store.get('i0' as IssueId)?.title).toBe('New from head');

    const setBucket = vi.spyOn(Mirror.prototype, 'setBucket');
    try {
      client.push('meta:get', {}, structuredClone(meta));
      client.push('issues:bucket', { bucket: 0 }, structuredClone(updated));
      await flush();
      expect(setBucket).toHaveBeenCalledTimes(1);
      expect(setBucket).toHaveBeenCalledWith(0, expect.any(Array));
    } finally {
      store.stop();
      setBucket.mockRestore();
    }
  });

  test('Mirror.flush writes all dirty buckets across chunk boundaries', async () => {
    const name = cache('chunked');
    const mirror = new Mirror(name, 0);
    mirror.setMaxSeq(64 * 12 - 1);
    for (let b = 0; b < 12; b++) mirror.setBucket(b, [doc(b * 64)]);
    await mirror.flush(5);
    const snap = await new Mirror(name).read();
    expect(Object.keys(snap!.buckets).map(Number).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });
});

describe('cold-start bucket cascade coalescing', () => {
  test('first bucket paints immediately, intermediate buckets coalesce, and live flushes immediately', async () => {
    const client = fakeClient();
    const app = new App({ client: client as never, auth: new Auth({ devToken: 'x' }), debug: false, perf: false, cacheName: cache('cold') });
    app.start();
    await flush();
    app.nav.goView({ kind: 'all', team: null }, { group: 'status', order: 'priority' });

    const recomputeSpy = vi.spyOn(app.main, 'recompute');
    const buckets = 20;
    client.push('meta:get', {}, meta);
    client.push('meta:counter', {}, { maxSeq: buckets * 64 - 1 });
    client.push('inbox:list', {}, []);
    client.push('agents:list', {}, []);
    await flush();
    recomputeSpy.mockClear();

    // Push newest bucket first: must flush on the very next microtask (instant first paint).
    client.push('issues:bucket', { bucket: buckets - 1 }, Array.from({ length: 64 }, (_, i) => doc((buckets - 1) * 64 + i)));
    await Promise.resolve();
    expect(app.main.list.get().count).toBe(64);
    expect(recomputeSpy).toHaveBeenCalledTimes(1);

    // Push intermediate buckets across separate microtasks: coalesced while syncing.
    for (let b = buckets - 2; b >= 1; b--) {
      client.push('issues:bucket', { bucket: b }, Array.from({ length: 64 }, (_, i) => doc(b * 64 + i)));
      await Promise.resolve();
    }
    expect(recomputeSpy).toHaveBeenCalledTimes(1);

    // Final bucket transitions to live and flushes immediately.
    client.push('issues:bucket', { bucket: 0 }, Array.from({ length: 64 }, (_, i) => doc(i)));
    await Promise.resolve();
    expect(app.store.sync.get().phase).toBe('live');
    expect(app.main.list.get().count).toBe(buckets * 64);
    expect(recomputeSpy).toHaveBeenCalledTimes(2);
    app.dispose();
  });

  test('meta arriving after all buckets transitions to live and flushes coalesced buckets immediately', async () => {
    const client = fakeClient();
    const store = new IssueStore(client as never, { cacheName: cache('meta-last') });
    await store.start();
    client.push('meta:counter', {}, { maxSeq: 64 * 4 - 1 });
    let flushes = 0;
    store.onChange(() => flushes++);
    for (let b = 3; b >= 0; b--) {
      client.push('issues:bucket', { bucket: b }, [doc(b * 64)]);
      await Promise.resolve();
    }
    expect(flushes).toBe(1);
    expect(store.sync.get().phase).toBe('syncing');

    client.push('meta:get', {}, meta);
    await Promise.resolve();
    expect(store.sync.get().phase).toBe('live');
    expect(flushes).toBe(2);
    expect(store.get('i0' as IssueId)?.key).toBe('ACME-1');
    store.stop();
  });
});

describe('incremental IssueSearch and store.searchVersion', () => {
  test('status, priority, label, and inbox edits do not bump searchVersion; title, delete, restore, and rename do', async () => {
    const client = fakeClient();
    const app = new App({ client: client as never, auth: new Auth({ devToken: 'x' }), debug: false, perf: false, cacheName: cache('search-ver') });
    app.start();
    await flush();
    const initial = [doc(0, { status: 'todo', priority: 3, title: 'Original title' }), doc(1, { status: 'backlog', title: 'Second issue' })];
    client.push('meta:get', {}, meta);
    client.push('meta:counter', {}, { maxSeq: 1 });
    client.push('inbox:list', {}, []);
    client.push('issues:bucket', { bucket: 0 }, initial);
    await flush();

    const v0 = app.store.version.get();
    const sv0 = app.store.searchVersion.get();
    expect(sv0).toBeGreaterThan(0);

    // Status, priority, and label edit: version bumps, searchVersion stays put.
    client.push('issues:bucket', { bucket: 0 }, [doc(0, { status: 'done', priority: 0, labelIds: ['l1', 'l3'] as never, title: 'Original title' }), initial[1]]);
    await flush();
    expect(app.store.version.get()).toBe(v0 + 1);
    expect(app.store.searchVersion.get()).toBe(sv0);

    // Inbox entry change: version bumps, searchVersion stays put.
    client.push('inbox:list', {}, [entry('i0')]);
    await flush();
    expect(app.store.version.get()).toBe(v0 + 2);
    expect(app.store.searchVersion.get()).toBe(sv0);

    // Palette search still reflects the fresh status and never duplicates exact identifier hits.
    app.palette.open('search');
    app.palette.setQuery('ACME-1');
    const items = app.palette.state.get()!.items;
    expect(items.filter((i) => i.preview === 'i0')).toHaveLength(1);
    expect(items[0].icon).toContain('s-done');

    // Title edit bumps searchVersion and updates search results.
    client.push('issues:bucket', { bucket: 0 }, [doc(0, { status: 'done', priority: 0, title: 'Renamed title' }), initial[1]]);
    await flush();
    expect(app.store.searchVersion.get()).toBe(sv0 + 1);
    app.palette.setQuery('Renamed title');
    expect(app.palette.state.get()!.items[0].preview).toBe('i0');

    // Deleting an issue bumps searchVersion and removes it from both fuzzy and exact search.
    client.push('issues:bucket', { bucket: 0 }, [doc(0, { status: 'done', priority: 0, title: 'Renamed title', deletedAt: 100 }), initial[1]]);
    await flush();
    expect(app.store.searchVersion.get()).toBe(sv0 + 2);
    app.palette.setQuery('ACME-1');
    expect(app.palette.state.get()!.items.some((i) => i.preview === 'i0')).toBe(false);

    // Restoring brings it back.
    client.push('issues:bucket', { bucket: 0 }, [doc(0, { status: 'done', priority: 0, title: 'Renamed title' }), initial[1]]);
    await flush();
    expect(app.store.searchVersion.get()).toBe(sv0 + 3);
    app.palette.setQuery('ACME-1');
    expect(app.palette.state.get()!.items[0].preview).toBe('i0');
    app.dispose();
  });

  test('IssueSearch with exactLookup avoids calling all() when version matches and filters deleted issues', () => {
    const search = new IssueSearch();
    const alive = Object.freeze({ ...doc(0), key: 'ACME-1' }) as Issue;
    const deleted = Object.freeze({ ...doc(1, { deletedAt: 5 }), key: 'PX-2' }) as Issue;
    const byKey = new Map<string, Issue>([['ACME-1', alive], ['PX-2', deleted]]);
    const allFn = vi.fn(() => [alive, deleted]);

    search.prepare(1, allFn, new Map([['OLD', 'ACME']]), (k) => byKey.get(k.toUpperCase()));
    expect(allFn).toHaveBeenCalledTimes(1);
    expect(search.exact('acme-1')).toBe(alive);
    expect(search.exact('old-1')).toBe(alive);
    expect(search.exact('px-2')).toBeNull();

    // Same version: all() is not even invoked.
    search.prepare(1, allFn, new Map([['OLD', 'ACME']]), (k) => byKey.get(k.toUpperCase()));
    expect(allFn).toHaveBeenCalledTimes(1);
  });
});

describe('ListController fast paths and team-add meta optimization', () => {
  async function setupApp(count = 20) {
    const client = fakeClient();
    const app = new App({ client: client as never, auth: new Auth({ devToken: 'x' }), debug: false, perf: false, cacheName: cache('list-fast') });
    app.start();
    await flush();
    const docs = Array.from({ length: count }, (_, i) => doc(i));
    client.push('meta:get', {}, meta);
    client.push('meta:counter', {}, { maxSeq: count - 1 });
    client.push('inbox:list', {}, []);
    client.push('agents:list', {}, []);
    client.push('issues:bucket', { bucket: 0 }, docs);
    await flush();
    app.nav.goView({ kind: 'all', team: null }, { group: 'status', order: 'priority' });
    return { client, app, docs };
  }

  test('toggleProp skips recompute while updating view and header.displayChanged', async () => {
    const { app } = await setupApp();
    const recomputeSpy = vi.spyOn(app.main, 'recompute');
    const listBefore = app.main.list.get();

    app.main.toggleProp('model');
    expect(recomputeSpy).not.toHaveBeenCalled();
    expect(app.main.list.get()).toBe(listBefore);
    expect(app.main.view.get().display.props).toContain('model');
    expect(app.main.header.get().displayChanged).toBe(true);

    // Changing ordering or grouping still triggers recompute.
    app.main.setDisplay({ ordering: 'updated' });
    expect(recomputeSpy).toHaveBeenCalledTimes(1);
    app.dispose();
  });

  test('toggleColumn on board skips recompute, reuses untouched columns and ids, and fixes focus', async () => {
    const { app } = await setupApp();
    app.main.toggleLayout();
    const boardBefore = app.main.board.get()!;
    const todo = boardBefore.columns.find((c) => c.label === 'Todo')!;
    const inProgress = boardBefore.columns.find((c) => c.label === 'In Progress')!;
    app.main.focus(todo.ids[0]);

    const recomputeSpy = vi.spyOn(app.main, 'recompute');
    app.main.toggleColumn(todo.key);
    expect(recomputeSpy).not.toHaveBeenCalled();

    const boardAfter = app.main.board.get()!;
    const todoAfter = boardAfter.columns.find((c) => c.key === todo.key)!;
    const inProgressAfter = boardAfter.columns.find((c) => c.key === inProgress.key)!;
    expect(todoAfter.collapsed).toBe(true);
    expect(todoAfter.ids).toBe(todo.ids);
    expect(inProgressAfter).toBe(inProgress);
    expect(app.main.order()).not.toContain(todo.ids[0]);
    // Focus moved out of the collapsed column.
    expect(todo.ids).not.toContain(app.main.focusId());

    // Expanding brings the column's issues back into order.
    app.main.toggleColumn(todo.key);
    expect(recomputeSpy).not.toHaveBeenCalled();
    expect(app.main.order()).toContain(todo.ids[0]);
    app.dispose();
  });

  test('onTheme skips recompute while refreshing observed rows, header logo, and team group badges', async () => {
    const darkMeta: Meta = {
      ...meta,
      teams: meta.teams.map((t) => (t._id === 't2' ? { ...t, logoUrl: 'https://x/light.svg', logoDarkUrl: 'https://x/dark.svg' } : t)),
    };
    const { client, app } = await setupApp();
    client.push('meta:get', {}, darkMeta);
    await flush();
    app.nav.goView({ kind: 'all', team: null }, { group: 'team', order: 'created' });
    const rowSlice = app.main.rows.get('i1' as IssueId);
    const seenLogos: (string | null | undefined)[] = [];
    const stop = rowSlice.subscribe(() => seenLogos.push(rowSlice.get()?.team.logo));

    const recomputeSpy = vi.spyOn(app.main, 'recompute');
    const beforeDark = app.prefs.dark.get();
    app.prefs.set({ theme: beforeDark ? 'light' : 'dark' });
    expect(recomputeSpy).not.toHaveBeenCalled();

    const expectedLogo = beforeDark ? 'https://x/light.svg' : 'https://x/dark.svg';
    expect(seenLogos).toEqual([expectedLogo]);
    const pxGroup = app.main.list.get().rows.find((r) => r.kind === 'group' && r.group.value === 't2');
    expect(pxGroup?.kind === 'group' && pxGroup.group.team?.logo).toBe(expectedLogo);
    stop();
    app.dispose();
  });

  test('extendSelection, toggleSelect, selectAll, and clearSelection update observed rows accurately', async () => {
    const { app } = await setupApp(24);
    const order = app.main.order();
    const s0 = app.main.rows.get(order[0]);
    const s1 = app.main.rows.get(order[1]);
    const s2 = app.main.rows.get(order[2]);
    const stops = [s0.subscribe(() => {}), s1.subscribe(() => {}), s2.subscribe(() => {})];

    app.main.focus(order[0]);
    app.main.extendSelection(1);
    expect(app.main.focusId()).toBe(order[1]);
    expect(app.main.selectionCount.get()).toBe(2);
    expect([s0.get()!.selected, s1.get()!.selected, s2.get()!.selected]).toEqual([true, true, false]);

    app.main.extendSelection(1);
    expect(app.main.focusId()).toBe(order[2]);
    expect(app.main.selectionCount.get()).toBe(3);
    expect(s2.get()!.selected).toBe(true);

    app.main.toggleSelect(order[1]);
    expect(app.main.selectionCount.get()).toBe(2);
    expect(s1.get()!.selected).toBe(false);

    app.main.selectAll();
    expect(app.main.selectionCount.get()).toBe(order.length);
    expect(s1.get()!.selected).toBe(true);

    app.main.clearSelection();
    expect(app.main.selectionCount.get()).toBe(0);
    expect([s0.get()!.selected, s1.get()!.selected, s2.get()!.selected]).toEqual([false, false, false]);
    for (const s of stops) s();
    app.dispose();
  });

  test('#applyMeta adding a new team touches zero existing issues; renaming a team only re-enriches that team', async () => {
    const { client, app } = await setupApp(10);
    const acmeBefore = app.store.get('i0' as IssueId)!;
    const pxBefore = app.store.get('i1' as IssueId)!;
    const changes: number[] = [];
    const stop = app.store.onChange((ids) => changes.push(ids.size));
    const vBefore = app.store.version.get();
    const svBefore = app.store.searchVersion.get();

    // Add a brand-new team: 0 issues re-enriched, 0 onChange notifications.
    const withNewTeam: Meta = {
      ...meta,
      teams: [
        ...meta.teams,
        { _id: 't4', _creationTime: 0, key: 'DELTA', name: 'Delta', hue: 120, dormant: false, order: 3, updatedAt: 0, logoUrl: null, logoDarkUrl: null } as unknown as Meta['teams'][number],
      ],
    };
    client.push('meta:get', {}, withNewTeam);
    await flush();
    expect(changes).toEqual([]);
    expect(app.store.version.get()).toBe(vBefore);
    expect(app.store.searchVersion.get()).toBe(svBefore);
    expect(app.store.get('i0' as IssueId)).toBe(acmeBefore);
    expect(app.store.get('i1' as IssueId)).toBe(pxBefore);

    // Rename only t1 (ACME -> NOVA): only t1's 5 issues change, t2's issues stay untouched.
    const renamed: Meta = {
      ...withNewTeam,
      teams: withNewTeam.teams.map((t) => (t._id === 't1' ? { ...t, key: 'NOVA', previousKeys: ['ACME'] } : t)),
    };
    client.push('meta:get', {}, renamed);
    await flush();
    expect(changes).toEqual([5]);
    expect(app.store.get('i0' as IssueId)?.key).toBe('NOVA-1');
    expect(app.store.get('i1' as IssueId)).toBe(pxBefore);
    expect(app.store.byKey('NOVA-1')?._id).toBe('i0');
    expect(app.store.byKey('ACME-1')?._id).toBe('i0');
    expect(app.store.searchVersion.get()).toBe(svBefore + 1);
    stop();
    app.dispose();
  });

  test('#applyMeta handles cold-start bucket arriving before meta.get', async () => {
    const client = fakeClient();
    const store = new IssueStore(client as never, { cacheName: cache('bucket-before-meta') });
    await store.start();
    client.push('meta:counter', {}, { maxSeq: 1 });
    client.push('issues:bucket', { bucket: 0 }, [doc(0), doc(1)]);
    await flush();
    expect(store.get('i0' as IssueId)?.key).toBe('???-1');

    client.push('meta:get', {}, meta);
    await flush();
    expect(store.get('i0' as IssueId)?.key).toBe('ACME-1');
    expect(store.get('i1' as IssueId)?.key).toBe('PX-2');
    expect(store.byKey('ACME-1')?._id).toBe('i0');
    store.stop();
  });
});
