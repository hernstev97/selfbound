import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import type { Actor } from '../lib/actor';
import { fail, invalid, notFound } from '../lib/errors';
import { idempotent } from '../lib/idempotency';
import { isOwnerKind, LIMITS } from '../shared/constants';
import { formatReworkComment, TEST_LIMITS, type TestStep } from '../shared/review';
import { addCommentCore } from './comments';
import { syncFileRefs } from './files';
import { record } from './history';
import { openEntry } from './inboxChanges';
import { applyPatch } from './issues';
import { getIssue } from './validate';

// Testing protocol per team (SELF-117): optional structured test steps and testing notes for issues,
// plus atomic verdict actions (approve → done + mark reviewed; request rework → comment + todo).

export type TestStepInput = string | { id?: string; text: string; done?: boolean };

export interface TestPlanPatch {
  steps?: TestStepInput[] | null;
  notes?: string | null;
}

export interface TestPlanOut {
  steps: TestStep[];
  notes: string | null;
}

function checkSteps(raw: TestStepInput[] | null | undefined): TestStep[] {
  if (!raw || raw.length === 0) return [];
  if (raw.length > TEST_LIMITS.stepsMax) invalid(`At most ${TEST_LIMITS.stepsMax} test steps per issue.`);
  const normalized = raw.map((item, i) => {
    const rawText = typeof item === 'string' ? item : item.text;
    const text = rawText.replace(/\s+/g, ' ').trim();
    if (!text) invalid(`Test step ${i + 1} must not be empty.`);
    if (text.length > TEST_LIMITS.stepTextMax) {
      invalid(`Test step ${i + 1} is too long (at most ${TEST_LIMITS.stepTextMax} characters).`);
    }
    const id = (typeof item === 'string' ? '' : (item.id ?? '')).replace(/\s+/g, ' ').trim();
    return { id, text, done: typeof item === 'string' ? false : item.done === true };
  });
  // Reserve explicit IDs first so generated numeric IDs never collide with caller-supplied ones.
  const used = new Set<string>();
  for (const step of normalized) {
    if (!step.id) continue;
    if (used.has(step.id)) invalid(`Test step id "${step.id}" appears more than once.`);
    used.add(step.id);
  }
  let next = 1;
  return normalized.map((step) => {
    if (step.id) return step;
    while (used.has(String(next))) next++;
    const id = String(next++);
    used.add(id);
    return { ...step, id };
  });
}

function checkNotes(notes: string | null | undefined): string | undefined {
  if (notes === undefined || notes === null) return undefined;
  const s = notes.trim();
  if (!s) return undefined;
  if (s.length > TEST_LIMITS.notesMax) {
    invalid(`The testing notes are too long (at most ${TEST_LIMITS.notesMax.toLocaleString('en-US')} characters).`);
  }
  return s;
}

async function planRow(ctx: QueryCtx, issueId: Id<'issues'>) {
  return await ctx.db
    .query('issueTests')
    .withIndex('by_issue', (q) => q.eq('issueId', issueId))
    .unique();
}

export function planOut(row: Doc<'issueTests'> | null): TestPlanOut | null {
  if (!row) return null;
  return { steps: row.steps, notes: row.notes ?? null };
}

export async function testPlanOf(ctx: QueryCtx, issueId: Id<'issues'>): Promise<TestPlanOut | null> {
  return planOut(await planRow(ctx, issueId));
}

export async function testPlansOfTeam(ctx: QueryCtx, teamId: Id<'teams'>, opts: { inReviewOnly?: boolean } = {}) {
  if (opts.inReviewOnly) {
    // Testing page only renders active `in_review` issues: fetch only their plans instead of all historical rows.
    const inReview = (
      await ctx.db
        .query('issues')
        .withIndex('by_team_status', (q) => q.eq('teamId', teamId).eq('status', 'in_review'))
        .take(1000)
    ).filter((i) => i.deletedAt === undefined && i.snoozedUntil === undefined);
    const rows = await Promise.all(inReview.map((issue) => planRow(ctx, issue._id)));
    return rows
      .filter((row): row is Doc<'issueTests'> => row !== null)
      .map((row) => ({ issueId: row.issueId, steps: row.steps, notes: row.notes ?? null, updatedAt: row.updatedAt }));
  }
  const rows = await ctx.db
    .query('issueTests')
    .withIndex('by_team', (q) => q.eq('teamId', teamId))
    .take(5000);
  return rows.map((row) => ({ issueId: row.issueId, steps: row.steps, notes: row.notes ?? null, updatedAt: row.updatedAt }));
}

function sameSteps(a: readonly TestStep[], b: readonly TestStep[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i]!.id !== b[i]!.id || a[i]!.text !== b[i]!.text || a[i]!.done !== b[i]!.done) return false;
  }
  return true;
}

/**
 * Sets or clears structured test steps and/or testing notes on an issue.
 * Writes history rows for changed fields and syncs `fileRefs` for images inside notes.
 */
export async function setTestPlan(
  ctx: MutationCtx,
  actor: Actor,
  args: { id: Id<'issues'> } & TestPlanPatch,
  now: number,
  requestId?: string,
): Promise<{ changed: ('testSteps' | 'testingNotes')[] }> {
  const issue = await getIssue(ctx, args.id);
  const existing = await planRow(ctx, issue._id);
  const prevSteps = existing?.steps ?? [];
  const prevNotes = existing?.notes;

  const nextSteps = args.steps === undefined ? prevSteps : checkSteps(args.steps);
  const nextNotes = args.notes === undefined ? prevNotes : checkNotes(args.notes);

  const changed: ('testSteps' | 'testingNotes')[] = [];
  if (args.steps !== undefined && !sameSteps(prevSteps, nextSteps)) changed.push('testSteps');
  if (args.notes !== undefined && prevNotes !== nextNotes) changed.push('testingNotes');
  if (changed.length === 0) return { changed };

  const empty = nextSteps.length === 0 && nextNotes === undefined;
  let rowId = existing?._id;
  if (existing && empty) {
    await syncFileRefs(ctx, existing._id, null, now);
    await ctx.db.delete('issueTests', existing._id);
  } else if (existing) {
    await ctx.db.patch('issueTests', existing._id, { steps: nextSteps, notes: nextNotes, updatedAt: now, updatedBy: actor });
  } else if (!empty) {
    rowId = await ctx.db.insert('issueTests', {
      issueId: issue._id,
      teamId: issue.teamId,
      steps: nextSteps,
      ...(nextNotes ? { notes: nextNotes } : {}),
      updatedAt: now,
      updatedBy: actor,
    });
  }
  if (rowId && !empty && changed.includes('testingNotes')) {
    await syncFileRefs(ctx, rowId, nextNotes ?? null, now);
  }

  await ctx.db.patch('issues', issue._id, { updatedAt: now });
  if (changed.includes('testSteps')) {
    await record(ctx, actor, now, requestId, {
      issueId: issue._id,
      field: 'testSteps',
      from: prevSteps.length || undefined,
      to: nextSteps.length || undefined,
    });
  }
  if (changed.includes('testingNotes')) {
    await record(ctx, actor, now, requestId, {
      issueId: issue._id,
      field: 'testingNotes',
      from: prevNotes ? { preview: prevNotes.slice(0, 120) } : undefined,
      to: nextNotes ? { preview: nextNotes.slice(0, 120) } : undefined,
    });
  }
  return { changed };
}

/** Ticks or unticks a single test step from the testing UI without polluting issue history. */
export async function toggleTestStep(
  ctx: MutationCtx,
  actor: Actor,
  args: { issueId: Id<'issues'>; stepId: string; done: boolean },
) {
  await getIssue(ctx, args.issueId);
  const row = await planRow(ctx, args.issueId);
  if (!row) notFound('The test plan', { issueId: args.issueId });
  const index = row.steps.findIndex((s) => s.id === args.stepId);
  if (index < 0) notFound('The test step', { stepId: args.stepId });
  if (row.steps[index]!.done === args.done) return { changed: false };
  const steps = row.steps.map((s, i) => (i === index ? { ...s, done: args.done } : s));
  await ctx.db.patch('issueTests', row._id, { steps, updatedAt: Date.now(), updatedBy: actor });
  return { changed: true };
}

/** Removes any open inbox entry for an issue as part of an owner review verdict. */
async function markInboxReviewed(ctx: MutationCtx, actor: Actor, issueId: Id<'issues'>, now: number, requestId?: string) {
  const open = await openEntry(ctx, issueId);
  if (!open) return;
  await ctx.db.patch('inboxEntries', open._id, { removedAt: now });
  await record(ctx, actor, now, requestId, { issueId, field: 'reviewed', to: now });
}

/**
 * Verdict "Approved": moves the issue to `done` and marks it reviewed (removes any open inbox entry)
 * in one transaction.
 */
export async function approveIssue(ctx: MutationCtx, actor: Actor, args: { issueId: Id<'issues'>; requestId?: string }) {
  if (!isOwnerKind(actor.kind)) fail('access_denied', 'Only the owner can approve issues.');
  return await idempotent(ctx, actor, args.requestId, 'testing.approve', { ...args }, async () => {
    const issue = await getIssue(ctx, args.issueId);
    if (issue.status !== 'in_review') {
      fail('conflict', 'This issue is no longer in review.', { status: issue.status });
    }
    const now = Date.now();
    await applyPatch(ctx, actor, issue._id, { status: 'done' }, undefined, now, args.requestId, { force: true });
    await markInboxReviewed(ctx, actor, issue._id, now, args.requestId);
    return { issueId: issue._id, status: 'done' as const };
  });
}

/**
 * Verdict "Needs rework": posts a clearly marked finding comment so agents see it via MCP,
 * sets status back to `todo`, and marks the inbox entry reviewed in one transaction.
 */
export async function requestRework(
  ctx: MutationCtx,
  actor: Actor,
  args: { issueId: Id<'issues'>; note: string; requestId?: string },
) {
  if (!isOwnerKind(actor.kind)) fail('access_denied', 'Only the owner can request rework.');
  return await idempotent(ctx, actor, args.requestId, 'testing.requestRework', { ...args }, async () => {
    const issue = await getIssue(ctx, args.issueId);
    if (issue.status !== 'in_review') {
      fail('conflict', 'This issue is no longer in review.', { status: issue.status });
    }
    const trimmed = args.note.trim();
    if (!trimmed) invalid('Describe what needs rework.');
    const body = formatReworkComment(trimmed);
    if (body.length > LIMITS.commentMax) invalid(`The note is too long (at most ${LIMITS.commentMax.toLocaleString('en-US')} characters).`);
    const now = Date.now();
    const { commentId } = await addCommentCore(ctx, actor, { issueId: issue._id, body, requestId: args.requestId });
    await applyPatch(ctx, actor, issue._id, { status: 'todo' }, undefined, now, args.requestId, { force: true });
    await markInboxReviewed(ctx, actor, issue._id, now, args.requestId);
    return { issueId: issue._id, commentId, status: 'todo' as const };
  });
}

/** Moving an issue to another team takes its test plan along. */
export async function moveTestPlan(ctx: MutationCtx, issueId: Id<'issues'>, teamId: Id<'teams'>) {
  const row = await planRow(ctx, issueId);
  if (row && row.teamId !== teamId) await ctx.db.patch('issueTests', row._id, { teamId });
}

/** Deleting an issue permanently deletes its test plan and drops its image references. */
export async function purgeTestPlan(ctx: MutationCtx, issueId: Id<'issues'>, now: number) {
  const row = await planRow(ctx, issueId);
  if (!row) return;
  await syncFileRefs(ctx, row._id, null, now);
  await ctx.db.delete('issueTests', row._id);
}
