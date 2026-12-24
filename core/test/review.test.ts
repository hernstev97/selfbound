import { describe, expect, test, vi } from 'vitest';
import { App } from '../src/app/index.ts';
import { Auth } from '../src/auth.ts';
import { pagePath, parsePath, withCurrentTeamKeys } from '../src/route.ts';
import { collectScreenshots } from '../src/app/testing.ts';
import { historyText } from '../src/app/historyText.ts';
import { OWNER_KIND, type CommentDoc, type Meta } from '../src/types.ts';
import type { IssueStore } from '../src/store.ts';
import { callName, doc, fakeClient, flush, meta as baseMeta } from './helpers.ts';

const calls = (client: ReturnType<typeof fakeClient>, name: string) => client.mutation.mock.calls.filter((c) => callName(c) === name);

function reviewMeta(): Meta {
  return {
    ...baseMeta,
    teams: baseMeta.teams.map((t) => (t._id === 't1' ? { ...t, decisions: true, testing: true } : t)),
  } as Meta;
}

let testN = 0;
async function setupReview(issues = [doc(0, { teamId: 't1' as never, status: 'in_review' })]) {
  const client = fakeClient();
  const app = new App({ client: client as never, auth: new Auth({ devToken: 'x' }), debug: true, perf: false, cacheName: `review-${++testN}` });
  app.start();
  await flush();
  client.push('meta:get', {}, reviewMeta());
  client.push('meta:counter', {}, { maxSeq: issues.length });
  client.push('agents:list', {}, []);
  client.push('inbox:list', {}, []);
  client.push('issues:bucket', { bucket: 0 }, issues);
  await flush();
  return { client, app };
}

describe('acceptance routes (decisions & testing)', () => {
  test('parsePath and pagePath round-trip with optional deep links', () => {
    const cases = [
      ['/team/SELF/decisions', { name: 'decisions', team: 'SELF' }],
      ['/team/SELF/decisions/dec123', { name: 'decisions', team: 'SELF', id: 'dec123' }],
      ['/team/SELF/testing', { name: 'testing', team: 'SELF' }],
      ['/team/SELF/testing/SELF-42', { name: 'testing', team: 'SELF', key: 'SELF-42' }],
    ] as const;

    for (const [path, page] of cases) {
      expect(parsePath(path)).toEqual(page);
      expect(pagePath(page)).toBe(path);
    }

    // Team keys and issue keys normalize to uppercase.
    expect(parsePath('/team/self/testing/self-7')).toEqual({ name: 'testing', team: 'SELF', key: 'SELF-7' });
    expect(withCurrentTeamKeys({ name: 'decisions', team: 'OLD', id: 'd1' }, (k) => (k === 'OLD' ? 'NEW' : k))).toEqual({
      name: 'decisions',
      team: 'NEW',
      id: 'd1',
    });
    expect(withCurrentTeamKeys({ name: 'testing', team: 'OLD', key: 'OLD-1' }, (k) => (k === 'OLD' ? 'NEW' : k))).toEqual({
      name: 'testing',
      team: 'NEW',
      key: 'OLD-1',
    });
  });
});

describe('collectScreenshots', () => {
  test('extracts images in order notes -> description -> comments, deduplicates, skips deleted comments', () => {
    const comments: CommentDoc[] = [
      { _id: 'c1', _creationTime: 1, issueId: 'i1' as never, body: '![From comment](/img/c1) and ![Dup](/img/n1)', author: { kind: OWNER_KIND }, createdAt: 1 },
      { _id: 'c2', _creationTime: 2, issueId: 'i1' as never, body: '![Deleted](/img/del)', author: { kind: OWNER_KIND }, createdAt: 2, deletedAt: 3 },
    ];
    const shots = collectScreenshots('![Note shot](/img/n1)', 'Text ![Desc shot](https://example.com/d.png)', comments);
    expect(shots).toEqual([
      { src: '/img/n1', alt: 'Note shot', source: 'notes' },
      { src: 'https://example.com/d.png', alt: 'Desc shot', source: 'description' },
      { src: '/img/c1', alt: 'From comment', source: 'comment' },
    ]);
  });
});

describe('historyText for testing fields', () => {
  const fakeStore = { meta: { get: () => baseMeta }, get: () => undefined } as unknown as IssueStore;

  test('renders persisted testSteps counts and testingNotes objects for owner and agents', () => {
    expect(historyText({ field: 'testSteps', to: 2, actor: { kind: OWNER_KIND } }, fakeStore)).toBe('updated the test steps');
    expect(historyText({ field: 'testSteps', to: undefined, actor: { kind: 'agent', agentId: 'a1' as never } }, fakeStore)).toBe('cleared the test steps');
    expect(historyText({ field: 'testingNotes', to: { preview: 'Notes' }, actor: { kind: OWNER_KIND } }, fakeStore)).toBe('updated the testing notes');
    expect(historyText({ field: 'testingNotes', to: undefined, actor: { kind: 'agent', agentId: 'a1' as never } }, fakeStore)).toBe('removed the testing notes');
  });
});

describe('DecisionsController edge cases', () => {
  const dec = (id: string, status: 'open' | 'decided', patch: Record<string, unknown> = {}) => ({
    _id: id,
    _creationTime: 1,
    teamId: 't1',
    title: `Decision ${id}`,
    options: [{ id: 'A', label: 'Option A' }, { id: 'B', label: 'Option B' }],
    status,
    createdBy: { kind: OWNER_KIND },
    createdAt: 1,
    updatedAt: 1,
    issueIdentifier: null,
    issueTitle: null,
    ...patch,
  });

  test('applies same-team deep links immediately, opens mobile detail on cold deep link, preserves next draft, and supports Undo after leaving', async () => {
    const { client, app } = await setupReview();
    app.mobile.set(true);

    // Cold mobile deep link before rows arrive: opens mobile detail once data arrives.
    app.nav.go({ name: 'decisions', team: 'ACME', id: 'd2' });
    await app.loadDecisions();
    expect(app.decisions.state.get().mobileDetail).toBe(false);
    client.push('decisions:list', { teamId: 't1' }, {
      decisions: [dec('d1', 'open'), dec('d2', 'decided', { chosenOptionId: 'A' }), dec('d3', 'open')],
      openCount: 2,
      more: false,
    });
    expect(app.decisions.state.get()).toMatchObject({ selectedId: 'd2', filter: 'all', mobileDetail: true });

    // Same-team deep link while reusing subscription and filtered to Open still resolves immediately.
    app.decisions.setFilter('open');
    expect(app.decisions.state.get().selectedId).toBe('d1');
    app.nav.go({ name: 'decisions', team: 'ACME', id: 'd2' });
    expect(app.decisions.state.get()).toMatchObject({ selectedId: 'd2', filter: 'all', mobileDetail: true });

    // Switching to another decision and typing while confirm() is in flight preserves the newer draft.
    app.decisions.setFilter('open');
    app.decisions.select('d1' as never);
    app.decisions.pickOption('A');
    let finishResolve!: () => void;
    client.mutation.mockImplementationOnce(() => new Promise((r) => (finishResolve = () => r({ decisionId: 'd1', status: 'decided' }))));
    const pending = app.decisions.confirm();
    app.decisions.select('d3' as never);
    app.decisions.setCustomAnswer('Draft for d3');
    app.decisions.setNote('Keep this note');
    finishResolve();
    await pending;
    expect(app.decisions.state.get()).toMatchObject({ selectedId: 'd3', customAnswer: 'Draft for d3', note: 'Keep this note' });

    // Navigate away (clears #raw) and trigger the Undo toast: still calls decisions:reopen.
    const undoToast = app.toasts.list.get().at(-1);
    expect(undoToast?.action?.label).toBe('Undo');
    app.nav.goView({ kind: 'active', team: 'ACME' });
    undoToast!.action!.run();
    await flush();
    expect(calls(client, 'decisions:reopen').at(-1)?.[1]).toMatchObject({ id: 'd1' });
  });
});

describe('TestingController & DetailController edge cases', () => {
  test('removes moved issues without a test plan from the queue and restores failed rework notes to the original issue', async () => {
    const i0 = doc(0, { teamId: 't1' as never, status: 'in_review', priority: 1 });
    const i1 = doc(1, { teamId: 't1' as never, status: 'in_review', priority: 2 });
    const { client, app } = await setupReview([i0, i1]);

    app.nav.go({ name: 'testing', team: 'ACME' });
    await app.loadTesting();
    client.push('testing:plans', { teamId: 't1', inReviewOnly: true }, []);
    await flush();
    expect(app.testing.state.get().queue.map((x) => x.id)).toEqual(['i0', 'i1']);

    // Move i1 (no test plan) to team t2: queue recomputes and removes it.
    client.push('issues:bucket', { bucket: 0 }, [i0, doc(1, { teamId: 't2' as never, status: 'in_review', priority: 2 })]);
    await flush();
    await flush();
    expect(app.testing.state.get().queue.map((x) => x.id)).toEqual(['i0']);

    // Failed rework executing the real optimisticUpdate callback + rollback restores the typed note
    // AND mobile detail onto the original issue (even when it was the last visible item in the queue).
    const movedI1 = doc(1, { teamId: 't2' as never, status: 'in_review', priority: 2 });
    const snapshot = [i0, movedI1];
    app.mobile.set(true);
    app.testing.select('i0' as never, { openMobile: true });
    app.testing.openRework();
    app.testing.setReworkNote('Button overlaps footer');
    let rejectRework!: (err: Error) => void;
    let optimisticApplied = false;
    client.mutation.mockImplementationOnce((_fn: unknown, _args: unknown, rawOpts?: unknown) => {
      const opts = rawOpts as { optimisticUpdate?: (store: unknown) => void } | undefined;
      let current = snapshot;
      opts?.optimisticUpdate?.({
        getQuery: () => current,
        setQuery: (_q: unknown, _a: unknown, next: typeof snapshot) => {
          optimisticApplied = true;
          current = next;
          client.push('issues:bucket', { bucket: 0 }, next);
        },
      });
      return new Promise((_, rej) => {
        rejectRework = (err: Error) => {
          client.push('issues:bucket', { bucket: 0 }, snapshot);
          rej(err);
        };
      });
    });
    const pendingRework = app.testing.submitRework();
    await flush();
    await flush();
    expect(optimisticApplied).toBe(true);
    expect(app.testing.state.get()).toMatchObject({ selectedId: null, mobileDetail: false, reworkOpen: false, reworkNote: '' });
    rejectRework(new Error('network failed'));
    await pendingRework;
    await flush();
    await flush();
    expect(app.testing.state.get()).toMatchObject({ selectedId: 'i0', mobileDetail: true, reworkOpen: true, reworkNote: 'Button overlaps footer' });
  });

  test('shows an error toast with retry when lazy body-edit load fails', async () => {
    const { client, app } = await setupReview([doc(0, { teamId: 't1' as never, status: 'todo' })]);
    app.nav.go({ name: 'issue', key: 'ACME-1' });
    client.push('issues:detail', { id: 'i0' }, { id: 'i0', identifier: 'ACME-1', body: { markdown: 'Old', version: 1, updatedAt: 1, updatedBy: { kind: OWNER_KIND } }, comments: [], relations: [], pullRequests: [], history: [], sprints: [] });
    vi.spyOn(app.detail, 'loadBodyEdit').mockRejectedValueOnce(new Error('offline chunk'));
    app.detail.startEdit();
    await flush();
    const toast = app.toasts.list.get().at(-1);
    expect(toast?.text).toBe('Editor not loaded');
    expect(toast?.action).toBeDefined();
  });
});
