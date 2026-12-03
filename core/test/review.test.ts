import { describe, expect, test } from 'vitest';
import { pagePath, parsePath, withCurrentTeamKeys } from '../src/route.ts';
import { collectScreenshots } from '../src/app/testing.ts';
import { historyText } from '../src/app/historyText.ts';
import { OWNER_KIND, type CommentDoc } from '../src/types.ts';
import type { IssueStore } from '../src/store.ts';
import { meta as baseMeta } from './helpers.ts';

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

  test('renders testSteps and testingNotes changes for owner and agents', () => {
    expect(historyText({ field: 'testSteps', to: [{ id: '1', text: 'Check', done: false }], actor: { kind: OWNER_KIND } }, fakeStore)).toBe('updated the test steps');
    expect(historyText({ field: 'testSteps', to: [], actor: { kind: 'agent', agentId: 'a1' as never } }, fakeStore)).toBe('cleared the test steps');
    expect(historyText({ field: 'testingNotes', to: 'Notes', actor: { kind: OWNER_KIND } }, fakeStore)).toBe('updated the testing notes');
    expect(historyText({ field: 'testingNotes', to: undefined, actor: { kind: 'agent', agentId: 'a1' as never } }, fakeStore)).toBe('removed the testing notes');
  });
});
