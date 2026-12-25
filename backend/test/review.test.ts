import { describe, expect, test } from 'vitest';
import { api } from '../convex/_generated/api';
import { purgeIssue } from '../convex/ops/issues';
import { approveIssue, requestRework } from '../convex/ops/testing';
import { defaultOptionId, extractMarkdownImages, formatReworkComment, REWORK_MARKER } from '../convex/shared/review';
import { createOne, expectCode, fixture, getIssue, historyOf, setup, stateId, type Client, type T } from './helpers';

// Acceptance areas per team (SELF-117): independent decisions & testing feature toggles (UI + MCP),
// decisions CRUD/resolve/reopen/fileRefs/idempotency, and testing protocol testSteps/testingNotes/verdicts.

type Json = Record<string, any>;

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

function mcpClient(t: T, key: string) {
  let id = 0;
  return async (name: string, args: Json = {}) => {
    const response = await t.fetch('/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${key}`,
        'MCP-Protocol-Version': '2025-11-25',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }),
    });
    expect(response.status).toBe(200);
    const result = ((await response.json()) as Json).result as Json;
    if (result.isError) return { ok: false as const, error: String(result.content[0].text), value: undefined as any };
    return { ok: true as const, value: result.structuredContent as any, error: '' };
  };
}

async function agentCall(t: T, owner: Client) {
  const { key } = await owner.action(api.agents.create, { name: 'Aleister' });
  return mcpClient(t, key);
}

async function uploadImage(call: Awaited<ReturnType<typeof agentCall>>, filename = 'shot.png') {
  const result = await call('upload_image', { data: b64(PNG), filename });
  expect(result.ok, result.error).toBe(true);
  const token = String(result.value.url).split('/img/')[1]!;
  return { url: result.value.url as string, markdown: result.value.markdown as string, token };
}

describe('shared/review', () => {
  test('defaultOptionId, formatReworkComment and extractMarkdownImages', () => {
    expect([0, 1, 2, 25, 26].map(defaultOptionId)).toEqual(['A', 'B', 'C', 'Z', '27']);
    expect(formatReworkComment('Button overlaps\non mobile')).toBe(`> ${REWORK_MARKER}\n> Button overlaps\n> on mobile`);

    const md = [
      'Before ![First](/img/abc123) and ![Second](https://example.com/a.png "title").',
      'Skip `![InlineCode](/img/skip1)` and ![Pending](#upload-1).',
      'Unmatched ` backtick before ![AfterTick](/img/tick1).',
      'Skip ``double ` ![SkipDouble](/img/skip3)`` end.',
      '```md',
      '![Fenced](/img/skip2)',
      '```',
      '~~~',
      '![TildeFenced](/img/skip4)',
      '~~',
      '![StillFenced](/img/skip5)',
      '~~~~',
      'After ![Third](</img/def456>).',
    ].join('\n');
    expect(extractMarkdownImages(md)).toEqual([
      { src: '/img/abc123', alt: 'First' },
      { src: 'https://example.com/a.png', alt: 'Second' },
      { src: '/img/tick1', alt: 'AfterTick' },
      { src: '/img/def456', alt: 'Third' },
    ]);
  });
});

describe('per-team acceptance feature toggles (UI + MCP)', () => {
  test('default off; independently switchable via teams.update and MCP update_team_features', async () => {
    const { t, owner } = setup();
    const f = await fixture(owner);
    const call = await agentCall(t, owner);

    const initial = await call('list_teams');
    expect(initial.ok, initial.error).toBe(true);
    const orb0 = initial.value.teams.find((x: Json) => x.key === 'ORB');
    expect(orb0).toMatchObject({ decisions: false, testing: false });

    // Enable only Decisions via MCP: Testing stays off.
    const onDec = await call('update_team_features', { team: 'orb', decisions: true });
    expect(onDec.ok, onDec.error).toBe(true);
    expect(onDec.value).toMatchObject({ team: 'ORB', decisions: true, testing: false });

    // Enable Testing via UI teams.update: Decisions stays on.
    await owner.mutation(api.teams.update, { teamId: f.orb, testing: true });
    const both = await call('list_teams');
    expect(both.value.teams.find((x: Json) => x.key === 'ORB')).toMatchObject({ decisions: true, testing: true });

    // Disable Decisions via MCP: Testing stays on, stored boolean unset cleanly.
    const offDec = await call('update_team_features', { team: 'ORB', decisions: false });
    expect(offDec.ok, offDec.error).toBe(true);
    expect(offDec.value).toMatchObject({ decisions: false, testing: true });
    const orbDoc = await t.run(async (ctx) => await ctx.db.get('teams', f.orb));
    expect(orbDoc?.decisions).toBeUndefined();
    expect(orbDoc?.testing).toBe(true);
  });

  test('wiki-only team allows decisions but rejects testing', async () => {
    const { t, owner } = setup();
    const { teamId } = await owner.mutation(api.teams.create, { key: 'DOC', name: 'Docs', wiki: 'only' });
    const call = await agentCall(t, owner);

    const decOk = await call('update_team_features', { team: 'DOC', decisions: true });
    expect(decOk.ok, decOk.error).toBe(true);
    expect(decOk.value).toMatchObject({ team: 'DOC', decisions: true, testing: false });

    const testFail = await call('update_team_features', { team: 'DOC', testing: true });
    expect(testFail.ok).toBe(false);
    expect(testFail.error).toContain('knowledge-only');

    await expectCode(owner.mutation(api.teams.update, { teamId, testing: true }), 'invalid');

    // Switching an existing team with testing=true to wiki='only' clears testing while keeping decisions.
    const { teamId: emptyId } = await owner.mutation(api.teams.create, { key: 'CLN', name: 'Clean' });
    await owner.mutation(api.teams.update, { teamId: emptyId, decisions: true, testing: true });
    await owner.mutation(api.teams.update, { teamId: emptyId, wiki: 'only' });
    const after = await t.run(async (ctx) => await ctx.db.get('teams', emptyId));
    expect(after?.wiki).toBe('only');
    expect(after?.decisions).toBe(true);
    expect(after?.testing).toBeUndefined();
  });
});

describe('decisions (UI ops + MCP)', () => {
  test('full lifecycle: gated by feature, idempotent create, fileRefs, filter, resolve, reopen, issue purge unlinks', async () => {
    const { t, owner } = setup();
    const f = await fixture(owner);
    const call = await agentCall(t, owner);
    const issue = await createOne(owner, f.orb, { title: 'Checkout layout', projectId: f.orbProject });

    // Rejected while Decisions is off for ORB.
    const blocked = await call('create_decision', { requestId: 'dec-off-0001', team: 'ORB', title: 'Should we ship?' });
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toContain('does not have Decisions enabled');

    await call('update_team_features', { team: 'ORB', decisions: true });
    const shot = await uploadImage(call, 'mockup.png');

    // Create decision via MCP with requestId idempotency.
    const args = {
      requestId: 'dec-create-0001',
      team: 'ORB',
      title: 'Which payment flow should we launch first?',
      context: `Compare layouts:\n\n${shot.markdown}`,
      options: [
        { label: 'Single-page checkout', description: 'Faster on mobile', recommended: true },
        { label: 'Two-step wizard', description: 'More space for shipping options' },
      ],
      project: 'Orbit · Search',
      issue: 'ORB-1',
    };
    const first = await call('create_decision', args);
    expect(first.ok, first.error).toBe(true);
    const second = await call('create_decision', args);
    expect(second.ok, second.error).toBe(true);
    expect(second.value.id).toBe(first.value.id);
    const decisionId = first.value.id;

    // Embedded image is referenced in fileRefs (not scheduled for deletion).
    const fileBefore = await t.run(async (ctx) => await ctx.db.query('files').withIndex('by_token', (q) => q.eq('token', shot.token)).unique());
    expect(fileBefore?.deleteAfter).toBeUndefined();

    // openCounts & list_decisions filters.
    expect(await owner.query(api.decisions.openCounts, {})).toEqual({ [f.orb]: 1 });
    const listed = await call('list_decisions', { team: 'ORB', status: 'open', project: 'Orbit · Search', issue: 'ORB-1' });
    expect(listed.ok, listed.error).toBe(true);
    expect(listed.value.openCount).toBe(1);
    expect(listed.value.decisions).toHaveLength(1);
    expect(listed.value.decisions[0]).toMatchObject({
      id: decisionId,
      team: 'ORB',
      project: 'Orbit · Search',
      issue: 'ORB-1',
      status: 'open',
      options: [
        { id: 'A', label: 'Single-page checkout', description: 'Faster on mobile', recommended: true },
        { id: 'B', label: 'Two-step wizard', description: 'More space for shipping options' },
      ],
    });

    // Owner resolves via UI mutation (case-insensitive option id + note).
    await owner.mutation(api.decisions.resolve, {
      id: decisionId,
      chosenOptionId: 'a',
      note: 'Great for mobile conversion.',
      requestId: 'dec-resolve-0001',
    });
    expect(await owner.query(api.decisions.openCounts, {})).toEqual({});

    // Agent reads back the resolved outcome via get_decision.
    const got = await call('get_decision', { id: decisionId });
    expect(got.ok, got.error).toBe(true);
    expect(got.value).toMatchObject({
      status: 'decided',
      chosenOptionId: 'A',
      note: 'Great for mobile conversion.',
      issue: { identifier: 'ORB-1', title: 'Checkout layout' },
    });

    // Cannot mutate title, context, or options while decided (even if keeping chosenOptionId).
    for (const patch of [
      { title: 'Tampered question' },
      { context: 'Tampered context' },
      { options: [{ id: 'B', label: 'Only B' }] },
      { options: [{ id: 'A', label: 'Rewritten meaning of A' }] },
    ]) {
      const badUpdate = await call('update_decision', { id: decisionId, ...patch });
      expect(badUpdate.ok).toBe(false);
      expect(badUpdate.error).toContain('Reopen it first');
    }

    // Reopen via MCP, then dismiss via MCP.
    const reopened = await call('reopen_decision', { id: decisionId });
    expect(reopened.ok, reopened.error).toBe(true);
    expect(await owner.query(api.decisions.openCounts, {})).toEqual({ [f.orb]: 1 });

    const dismissed = await call('resolve_decision', { id: decisionId, status: 'dismissed', note: 'Deferred to Q3' });
    expect(dismissed.ok, dismissed.error).toBe(true);
    expect((await call('get_decision', { id: decisionId })).value).toMatchObject({ status: 'dismissed', note: 'Deferred to Q3' });
    // Dismissed decisions cannot have title/context/options edited without reopening either.
    const badDismissed = await call('update_decision', { id: decisionId, title: 'Edit dismissed' });
    expect(badDismissed.ok).toBe(false);
    expect(badDismissed.error).toContain('Reopen it first');

    // Purging the linked issue unlinks issueId without deleting the decision.
    await t.run(async (ctx) => {
      const doc = (await ctx.db.get('issues', issue.id))!;
      await purgeIssue(ctx, doc, Date.now());
    });
    const afterPurge = await call('get_decision', { id: decisionId });
    expect(afterPurge.ok, afterPurge.error).toBe(true);
    expect(afterPurge.value.issue).toBeUndefined();

    // Removing the decision clears fileRefs so the image gets a deleteAfter timestamp.
    await owner.mutation(api.decisions.remove, { id: decisionId });
    const fileAfter = await t.run(async (ctx) => await ctx.db.query('files').withIndex('by_token', (q) => q.eq('token', shot.token)).unique());
    expect(fileAfter?.deleteAfter).toBeDefined();
  });

  test('list_decisions filters status and project via indexes before applying limits', async () => {
    const { t, owner } = setup();
    const f = await fixture(owner);
    const call = await agentCall(t, owner);
    await call('update_team_features', { team: 'ORB', decisions: true });
    await call('update_team_features', { team: 'NOVA', decisions: true });

    // Create an older open decision in ORB's project, followed by newer decided decisions in NOVA and ORB.
    const openProj = await call('create_decision', {
      requestId: 'dec-idx-open',
      team: 'ORB',
      project: 'Orbit · Search',
      title: 'Older open decision in project',
      options: [{ label: 'A' }, { label: 'B' }],
    });
    expect(openProj.ok, openProj.error).toBe(true);

    for (let i = 0; i < 3; i++) {
      const created = await call('create_decision', {
        requestId: `dec-idx-decided-${i}`,
        team: i === 0 ? 'ORB' : 'NOVA',
        title: `Newer decided ${i}`,
        options: [{ label: 'Yes' }],
      });
      expect(created.ok, created.error).toBe(true);
      const resolved = await call('resolve_decision', { id: created.value.id, chosenOptionId: 'A' });
      expect(resolved.ok, resolved.error).toBe(true);
    }

    // Status filter without team argument uses by_status index and still finds the older open decision under limit=1.
    const openOnly = await call('list_decisions', { status: 'open', limit: 1 });
    expect(openOnly.ok, openOnly.error).toBe(true);
    expect(openOnly.value.openCount).toBe(1);
    expect(openOnly.value.more).toBeUndefined();
    expect(openOnly.value.decisions).toHaveLength(1);
    expect(openOnly.value.decisions[0].id).toBe(openProj.value.id);

    // Project filter with team uses by_project index and finds the project decision even with limit=1.
    const byProject = await call('list_decisions', { team: 'ORB', project: 'Orbit · Search', limit: 1 });
    expect(byProject.ok, byProject.error).toBe(true);
    expect(byProject.value.decisions).toHaveLength(1);
    expect(byProject.value.decisions[0].id).toBe(openProj.value.id);
    expect(byProject.value.more).toBeUndefined();
  });
});

describe('testing protocol (UI ops + MCP)', () => {
  test('testSteps & testingNotes via create_issues/update_issue/get_issue, step toggling, approve and rework (including strict workflow)', async () => {
    const { t, owner } = setup();
    const f = await fixture(owner);
    const call = await agentCall(t, owner);
    const shot = await uploadImage(call, 'verify.png');

    await call('update_team_features', { team: 'ORB', testing: true });

    // Agent creates two issues in_review: one with testSteps + testingNotes, one without (legacy fallback).
    const created = await call('create_issues', {
      requestId: 'tst-create-0001',
      issues: [
        {
          team: 'ORB',
          title: 'Mobile checkout keyboard overlap',
          status: 'in_review',
          testSteps: ['Open checkout on 390px viewport', 'Focus note field and verify button stays visible'],
          testingNotes: `Captured on mobile:\n\n${shot.markdown}`,
        },
        {
          team: 'ORB',
          title: 'Legacy review issue without steps',
          status: 'in_review',
          description: 'Plain description without structured test steps.',
        },
      ],
    });
    expect(created.ok, created.error).toBe(true);
    const firstId = (await owner.query(api.issues.resolve, { identifier: 'ORB-1' }))!.id;
    const secondId = (await owner.query(api.issues.resolve, { identifier: 'ORB-2' }))!.id;

    // Enable strict workflow now to confirm testing verdicts bypass strict step restrictions.
    await owner.mutation(api.workflowStates.setWorkflow, { teamId: f.orb, strict: true, exceptions: [] });

    // get_issue and issues.detail both expose testSteps and testingNotes.
    const got1 = await call('get_issue', { identifier: 'ORB-1' });
    expect(got1.ok, got1.error).toBe(true);
    expect(got1.value.testSteps).toEqual([
      { id: '1', text: 'Open checkout on 390px viewport', done: false },
      { id: '2', text: 'Focus note field and verify button stays visible', done: false },
    ]);
    expect(got1.value.testingNotes).toContain(shot.url);

    const detail1 = await owner.query(api.issues.detail, { id: firstId });
    expect(detail1?.testPlan?.steps).toHaveLength(2);
    expect(detail1?.testPlan?.notes).toContain(shot.url);

    // Owner checks step 1 via testing.toggleStep; plans query reflects it.
    await owner.mutation(api.testing.toggleStep, { issueId: firstId, stepId: '1', done: true });
    const plans = await owner.query(api.testing.plans, { teamId: f.orb });
    expect(plans).toHaveLength(1);
    expect(plans[0]?.steps[0]).toMatchObject({ id: '1', done: true });

    // Defense-in-depth: non-owner actors cannot call approveIssue or requestRework directly.
    const agentId = await t.run(async (ctx) => (await ctx.db.query('agents').first())!._id);
    await expectCode(
      t.run(async (ctx) => await approveIssue(ctx, { kind: 'agent', agentId }, { issueId: firstId })),
      'access_denied',
    );
    await expectCode(
      t.run(async (ctx) => await requestRework(ctx, { kind: 'agent', agentId }, { issueId: firstId, note: 'nope' })),
      'access_denied',
    );

    // Rework rejects empty note; with a note it posts warning comment, moves to todo, and clears inbox entry.
    await expectCode(owner.mutation(api.testing.requestRework, { issueId: firstId, note: '   ' }), 'invalid');
    const rework = await owner.mutation(api.testing.requestRework, {
      issueId: firstId,
      note: 'Submit button is clipped below MobileBar on 390px screens.',
      requestId: 'tst-rework-0001',
    });
    expect(rework).toMatchObject({ issueId: firstId, status: 'todo' });
    expect((await getIssue(t, firstId)).status).toBe('todo');
    const afterRework = await call('get_issue', { identifier: 'ORB-1' });
    expect(afterRework.value.comments.at(-1).body).toContain(REWORK_MARKER);
    expect(afterRework.value.comments.at(-1).body).toContain('clipped below MobileBar');

    // Open inbox entry was marked reviewed.
    const openInbox1 = await t.run(async (ctx) =>
      await ctx.db.query('inboxEntries').withIndex('by_issue', (q) => q.eq('issueId', firstId)).collect(),
    );
    expect(openInbox1.every((e) => e.removedAt !== undefined)).toBe(true);

    // Approve second (legacy) issue: moves to done even with strict workflow, marks inbox reviewed.
    const approved = await owner.mutation(api.testing.approve, { issueId: secondId, requestId: 'tst-approve-0001' });
    expect(approved).toMatchObject({ issueId: secondId, status: 'done' });
    expect((await getIssue(t, secondId)).status).toBe('done');

    // Concurrent verdict protection: verdicts on issues no longer in_review fail with conflict and no side effects.
    const commentsBefore = (await call('get_issue', { identifier: 'ORB-2' })).value.comments.length;
    await expectCode(owner.mutation(api.testing.requestRework, { issueId: secondId, note: 'Too late' }), 'conflict');
    expect((await getIssue(t, secondId)).status).toBe('done');
    expect((await call('get_issue', { identifier: 'ORB-2' })).value.comments.length).toBe(commentsBefore);
    await expectCode(owner.mutation(api.testing.approve, { issueId: firstId }), 'conflict');
    expect((await getIssue(t, firstId)).status).toBe('todo');

    // Explicit step IDs are reserved before generated IDs (["First", { id: "1", text: "Second" }]).
    const mixedSteps = await call('update_issue', {
      identifier: 'ORB-1',
      testSteps: ['First without id', { id: '1', text: 'Second with explicit 1' }],
    });
    expect(mixedSteps.ok, mixedSteps.error).toBe(true);
    const gotMixed = await call('get_issue', { identifier: 'ORB-1' });
    expect(gotMixed.value.testSteps).toEqual([
      { id: '2', text: 'First without id', done: false },
      { id: '1', text: 'Second with explicit 1', done: false },
    ]);
    // Duplicate explicit IDs are still rejected.
    const dupSteps = await call('update_issue', {
      identifier: 'ORB-1',
      testSteps: [{ id: '1', text: 'A' }, { id: '1', text: 'B' }],
    });
    expect(dupSteps.ok).toBe(false);

    const openInbox2 = await t.run(async (ctx) =>
      await ctx.db.query('inboxEntries').withIndex('by_issue', (q) => q.eq('issueId', secondId)).collect(),
    );
    expect(openInbox2.every((e) => e.removedAt !== undefined)).toBe(true);

    // Moving ORB-1 to NOVA moves its testPlan teamId too; clearing via update_issue deletes row and fileRefs.
    await owner.mutation(api.issues.moveTeam, { ids: [firstId], teamId: f.nova });
    expect(await owner.query(api.testing.plans, { teamId: f.orb })).toEqual([]);
    expect(await owner.query(api.testing.plans, { teamId: f.nova })).toHaveLength(1);
    // inReviewOnly omits non-in_review issues (NOVA-1 is currently `todo`).
    expect(await owner.query(api.testing.plans, { teamId: f.nova, inReviewOnly: true })).toEqual([]);

    const clear = await call('update_issue', { identifier: 'NOVA-1', testSteps: null, testingNotes: null });
    expect(clear.ok, clear.error).toBe(true);
    expect(await owner.query(api.testing.plans, { teamId: f.nova })).toEqual([]);
    const histFields = (await historyOf(t, firstId)).map((h) => h.field);
    expect(histFields).toEqual(expect.arrayContaining(['testSteps', 'testingNotes']));
    const fileAfter = await t.run(async (ctx) => await ctx.db.query('files').withIndex('by_token', (q) => q.eq('token', shot.token)).unique());
    expect(fileAfter?.deleteAfter).toBeDefined();

    // Ensure stateId lookup still works (smoke check for strict workflow team).
    expect(await stateId(t, f.orb, 'in_review')).toBeDefined();
  });
});
