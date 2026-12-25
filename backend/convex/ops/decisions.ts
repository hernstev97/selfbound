import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import type { Actor } from '../lib/actor';
import { fail, invalid, notFound } from '../lib/errors';
import { idempotent } from '../lib/idempotency';
import { teamKeys } from '../lib/identifiers';
import { isOwnerKind } from '../shared/constants';
import {
  DECISION_LIMITS,
  defaultOptionId,
  type DecisionOption,
  type DecisionStatus,
} from '../shared/review';
import { syncFileRefs } from './files';
import { checkProject, getIssue, getTeam } from './validate';

// Decisions per team (SELF-117): agents and the owner collect open questions with concrete options,
// Markdown context (with embedded images via fileRefs) and optional project/issue links.

export interface DecisionOptionInput {
  id?: string;
  label: string;
  description?: string;
  recommended?: boolean;
}

export interface CreateDecisionArgs {
  teamId: Id<'teams'>;
  title: string;
  context?: string;
  options?: DecisionOptionInput[];
  projectId?: Id<'projects'>;
  issueId?: Id<'issues'>;
  requestId?: string;
}

export interface UpdateDecisionArgs {
  id: Id<'decisions'>;
  title?: string;
  context?: string | null;
  options?: DecisionOptionInput[];
  projectId?: Id<'projects'> | null;
  issueId?: Id<'issues'> | null;
  requestId?: string;
}

export interface ResolveDecisionArgs {
  id: Id<'decisions'>;
  status?: 'decided' | 'dismissed';
  chosenOptionId?: string | null;
  customAnswer?: string | null;
  note?: string | null;
  requestId?: string;
}

function checkDecisionTitle(title: string): string {
  const s = title.replace(/\s+/g, ' ').trim();
  if (!s) invalid('The question must not be empty.');
  if (s.length > DECISION_LIMITS.titleMax) invalid(`The question is too long (at most ${DECISION_LIMITS.titleMax} characters).`);
  return s;
}

function checkDecisionContext(context: string | null | undefined): string | undefined {
  if (context === undefined || context === null) return undefined;
  const s = context.trim();
  if (!s) return undefined;
  if (s.length > DECISION_LIMITS.contextMax) {
    invalid(`The context is too long (at most ${DECISION_LIMITS.contextMax.toLocaleString('en-US')} characters).`);
  }
  return s;
}

function checkDecisionText(value: string | null | undefined, what: string, max: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  const s = value.trim();
  if (!s) return undefined;
  if (s.length > max) invalid(`${what} is too long (at most ${max.toLocaleString('en-US')} characters).`);
  return s;
}

function checkOptions(raw: DecisionOptionInput[] | undefined): DecisionOption[] {
  if (!raw || raw.length === 0) return [];
  if (raw.length > DECISION_LIMITS.optionsMax) invalid(`At most ${DECISION_LIMITS.optionsMax} options per decision.`);
  const seen = new Set<string>();
  const out: DecisionOption[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]!;
    const id = (item.id ?? defaultOptionId(i)).replace(/\s+/g, ' ').trim();
    if (!id) invalid(`Option ${i + 1} needs an id.`);
    if (id.length > DECISION_LIMITS.optionIdMax) invalid(`Option id "${id}" is too long (at most ${DECISION_LIMITS.optionIdMax} characters).`);
    const lower = id.toLowerCase();
    if (seen.has(lower)) invalid(`Option id "${id}" appears more than once.`);
    seen.add(lower);

    const label = item.label.replace(/\s+/g, ' ').trim();
    if (!label) invalid(`Option "${id}" needs a label.`);
    if (label.length > DECISION_LIMITS.optionLabelMax) {
      invalid(`Option "${id}" label is too long (at most ${DECISION_LIMITS.optionLabelMax} characters).`);
    }

    const description = checkDecisionText(item.description, `Option "${id}" description`, DECISION_LIMITS.optionDescriptionMax);
    out.push({
      id,
      label,
      ...(description ? { description } : {}),
      ...(item.recommended ? { recommended: true } : {}),
    });
  }
  return out;
}

/** Combined text checked for uploaded image tokens so `fileRefs` protects embedded screenshots. */
function refText(context: string | undefined, options: readonly DecisionOption[]): string | null {
  const parts = [context, ...options.map((o) => o.description)].filter((x): x is string => Boolean(x));
  return parts.length ? parts.join('\n') : null;
}

export async function getDecisionDoc(ctx: QueryCtx, id: Id<'decisions'>): Promise<Doc<'decisions'>> {
  return (await ctx.db.get('decisions', id)) ?? notFound('The decision', { decisionId: id });
}

// ---------------------------------------------------------------- Read

function queryDecisions(
  ctx: QueryCtx,
  args: {
    teamId?: Id<'teams'>;
    status?: DecisionStatus;
    projectId?: Id<'projects'>;
    issueId?: Id<'issues'>;
  },
) {
  let q = args.issueId
    ? ctx.db.query('decisions').withIndex('by_issue', (i) => i.eq('issueId', args.issueId)).order('desc')
    : args.projectId && args.status
      ? ctx.db.query('decisions').withIndex('by_project_status', (i) => i.eq('projectId', args.projectId).eq('status', args.status!)).order('desc')
      : args.projectId
        ? ctx.db.query('decisions').withIndex('by_project', (i) => i.eq('projectId', args.projectId)).order('desc')
        : args.teamId && args.status
          ? ctx.db.query('decisions').withIndex('by_team_status', (i) => i.eq('teamId', args.teamId!).eq('status', args.status!)).order('desc')
          : args.teamId
            ? ctx.db.query('decisions').withIndex('by_team', (i) => i.eq('teamId', args.teamId!)).order('desc')
            : args.status
              ? ctx.db.query('decisions').withIndex('by_status', (i) => i.eq('status', args.status!)).order('desc')
              : ctx.db.query('decisions').withIndex('by_updated').order('desc');
  if (args.issueId) {
    if (args.teamId) q = q.filter((f) => f.eq(f.field('teamId'), args.teamId));
    if (args.projectId) q = q.filter((f) => f.eq(f.field('projectId'), args.projectId));
    if (args.status) q = q.filter((f) => f.eq(f.field('status'), args.status));
  } else if (args.projectId && args.teamId) {
    q = q.filter((f) => f.eq(f.field('teamId'), args.teamId));
  }
  return q;
}

export async function listDecisions(
  ctx: QueryCtx,
  args: {
    teamId?: Id<'teams'>;
    status?: DecisionStatus;
    projectId?: Id<'projects'>;
    issueId?: Id<'issues'>;
    limit?: number;
  },
) {
  const limit = Math.max(1, Math.min(DECISION_LIMITS.listMax, Math.floor(args.limit ?? DECISION_LIMITS.listMax)));
  const rows = await queryDecisions(ctx, args).take(limit + 1);
  const more = rows.length > limit;
  const page = more ? rows.slice(0, limit) : rows;

  let openCount: number;
  let openCountCapped = false;
  if (args.status === 'decided' || args.status === 'dismissed') {
    openCount = 0;
  } else if (args.status === 'open' && !more) {
    openCount = page.length;
  } else if (!more && args.status === undefined) {
    openCount = page.filter((d) => d.status === 'open').length;
  } else {
    const openRows = await queryDecisions(ctx, { ...args, status: 'open' }).take(DECISION_LIMITS.listMax + 1);
    openCountCapped = openRows.length > DECISION_LIMITS.listMax;
    openCount = openCountCapped ? DECISION_LIMITS.listMax : openRows.length;
  }

  const identifierOf = teamKeys(ctx);
  const uniqueIssueIds = [...new Set(page.map((d) => d.issueId).filter((id): id is Id<'issues'> => id !== undefined))];
  const issueMap = new Map<Id<'issues'>, { identifier: string; title: string }>();
  await Promise.all(
    uniqueIssueIds.map(async (id) => {
      const issue = await ctx.db.get('issues', id);
      if (issue && issue.deletedAt === undefined) {
        issueMap.set(id, { identifier: await identifierOf(issue), title: issue.title });
      }
    }),
  );
  const enriched = page.map((d) => {
    const meta = d.issueId ? issueMap.get(d.issueId) : undefined;
    return {
      ...d,
      issueIdentifier: meta?.identifier ?? null,
      issueTitle: meta?.title ?? null,
    };
  });
  return { decisions: enriched, openCount, ...(openCountCapped ? { openCountCapped: true } : {}), more };
}

const openDecisionCounter = (teamId: Id<'teams'>) => `decisions:open:${teamId}`;

/**
 * Maintains a per-team open decision counter in `counters` so the always-on sidebar badge reads one
 * tiny counter row per team instead of scanning up to 501 full 50 KB decision documents.
 * Self-heals on first write for teams created before this counter existed.
 */
async function adjustOpenDecisionCount(ctx: MutationCtx, teamId: Id<'teams'>, delta: number) {
  const name = openDecisionCounter(teamId);
  const existing = await ctx.db
    .query('counters')
    .withIndex('by_name', (q) => q.eq('name', name))
    .unique();
  if (existing) {
    await ctx.db.patch('counters', existing._id, { value: Math.max(0, existing.value + delta) });
    return;
  }
  const open = await ctx.db
    .query('decisions')
    .withIndex('by_team_status', (q) => q.eq('teamId', teamId).eq('status', 'open'))
    .take(DECISION_LIMITS.listMax + 1);
  // Only persist exact counts; if a legacy team already exceeds listMax, keep falling back until below cap.
  if (open.length <= DECISION_LIMITS.listMax) {
    await ctx.db.insert('counters', { name, value: open.length });
  }
}

/**
 * Open decisions count per enabled team (for the sidebar badge, started when idle).
 * Returns exact counts up to `DECISION_LIMITS.listMax` and `DECISION_LIMITS.listMax + 1` when
 * more open decisions exist, so the UI shows `500+` rather than an understated exact total.
 */
export async function openDecisionCounts(ctx: QueryCtx): Promise<Record<string, number>> {
  const teams = (await ctx.db.query('teams').take(500)).filter((t) => t.decisions === true);
  const counts: Record<string, number> = {};
  const entries = await Promise.all(
    teams.map(async (team) => {
      const counter = await ctx.db
        .query('counters')
        .withIndex('by_name', (q) => q.eq('name', openDecisionCounter(team._id)))
        .unique();
      if (counter) return [team._id, Math.min(counter.value, DECISION_LIMITS.listMax + 1)] as const;
      const open = await ctx.db
        .query('decisions')
        .withIndex('by_team_status', (q) => q.eq('teamId', team._id).eq('status', 'open'))
        .take(DECISION_LIMITS.listMax + 1);
      return [team._id, open.length] as const;
    }),
  );
  for (const [id, n] of entries) if (n > 0) counts[id] = n;
  return counts;
}

// ---------------------------------------------------------------- Write

export async function createDecision(ctx: MutationCtx, actor: Actor, args: CreateDecisionArgs) {
  return await idempotent(ctx, actor, args.requestId, 'decisions.create', { ...args }, async () =>
    createDecisionCore(ctx, actor, args, Date.now()),
  );
}

export async function createDecisionCore(
  ctx: MutationCtx,
  actor: Actor,
  args: Omit<CreateDecisionArgs, 'requestId'>,
  now: number,
) {
  const team = await getTeam(ctx, args.teamId);
  if (team.decisions !== true) {
    invalid(`Team ${team.key} does not have Decisions enabled. Turn it on in the team settings or with update_team_features.`, { team: team.key });
  }
  const title = checkDecisionTitle(args.title);
  const context = checkDecisionContext(args.context);
  const options = checkOptions(args.options);
  const projectId = args.projectId ? (await checkProject(ctx, team._id, args.projectId))._id : undefined;
  const issueId = args.issueId ? (await getIssue(ctx, args.issueId))._id : undefined;
  const id = await ctx.db.insert('decisions', {
    teamId: team._id,
    ...(projectId ? { projectId } : {}),
    ...(issueId ? { issueId } : {}),
    title,
    ...(context ? { context } : {}),
    options,
    status: 'open',
    createdBy: actor,
    createdAt: now,
    updatedAt: now,
  });
  await syncFileRefs(ctx, id, refText(context, options), now);
  await adjustOpenDecisionCount(ctx, team._id, 1);
  return { decisionId: id };
}

export async function updateDecision(ctx: MutationCtx, actor: Actor, args: UpdateDecisionArgs) {
  return await idempotent(ctx, actor, args.requestId, 'decisions.update', { ...args }, async () =>
    updateDecisionCore(ctx, actor, args, Date.now()),
  );
}

export async function updateDecisionCore(
  ctx: MutationCtx,
  _actor: Actor,
  args: Omit<UpdateDecisionArgs, 'requestId'>,
  now: number,
) {
  const decision = await getDecisionDoc(ctx, args.id);
  const patch: Partial<Doc<'decisions'>> = {};
  if (args.title !== undefined) patch.title = checkDecisionTitle(args.title);
  if (args.context !== undefined) patch.context = checkDecisionContext(args.context);
  if (args.options !== undefined) {
    const options = checkOptions(args.options);
    if (decision.status === 'decided' && decision.chosenOptionId && !options.some((o) => o.id === decision.chosenOptionId)) {
      invalid(`Cannot remove the chosen option "${decision.chosenOptionId}" of a decided decision. Reopen it first.`);
    }
    patch.options = options;
  }
  if (args.projectId !== undefined) {
    patch.projectId = args.projectId === null ? undefined : (await checkProject(ctx, decision.teamId, args.projectId))._id;
  }
  if (args.issueId !== undefined) {
    patch.issueId = args.issueId === null ? undefined : (await getIssue(ctx, args.issueId))._id;
  }
  if (Object.keys(patch).length === 0) return { decisionId: decision._id, changed: false };
  await ctx.db.patch('decisions', decision._id, { ...patch, updatedAt: now });
  const nextContext = 'context' in patch ? patch.context : decision.context;
  const nextOptions = patch.options ?? decision.options;
  await syncFileRefs(ctx, decision._id, refText(nextContext, nextOptions), now);
  return { decisionId: decision._id, changed: true };
}

export async function resolveDecision(ctx: MutationCtx, actor: Actor, args: ResolveDecisionArgs) {
  return await idempotent(ctx, actor, args.requestId, 'decisions.resolve', { ...args }, async () =>
    resolveDecisionCore(ctx, actor, args, Date.now()),
  );
}

export async function resolveDecisionCore(
  ctx: MutationCtx,
  actor: Actor,
  args: Omit<ResolveDecisionArgs, 'requestId'>,
  now: number,
) {
  const decision = await getDecisionDoc(ctx, args.id);
  const wasOpen = decision.status === 'open';
  const status = args.status ?? 'decided';
  const note = checkDecisionText(args.note, 'The note', DECISION_LIMITS.noteMax);
  if (status === 'dismissed') {
    await ctx.db.patch('decisions', decision._id, {
      status: 'dismissed',
      chosenOptionId: undefined,
      customAnswer: undefined,
      note,
      decidedAt: now,
      decidedBy: actor,
      updatedAt: now,
    });
    if (wasOpen) await adjustOpenDecisionCount(ctx, decision.teamId, -1);
    return { decisionId: decision._id, status: 'dismissed' as const };
  }

  let chosenOptionId: string | undefined;
  if (args.chosenOptionId !== undefined && args.chosenOptionId !== null && args.chosenOptionId.trim() !== '') {
    const wanted = args.chosenOptionId.trim().toLowerCase();
    const match = decision.options.find((o) => o.id.toLowerCase() === wanted);
    if (!match) {
      const valid = decision.options.map((o) => o.id).join(', ');
      invalid(`Unknown option "${args.chosenOptionId}".${valid ? ` Valid options: ${valid}.` : ' This decision has no predefined options; provide a customAnswer instead.'}`);
    }
    chosenOptionId = match.id;
  }
  const customAnswer = checkDecisionText(args.customAnswer, 'The custom answer', DECISION_LIMITS.customAnswerMax);
  if (!chosenOptionId && !customAnswer) {
    invalid('Pick an option (chosenOptionId) or provide a customAnswer to resolve this decision.');
  }

  await ctx.db.patch('decisions', decision._id, {
    status: 'decided',
    chosenOptionId,
    customAnswer,
    note,
    decidedAt: now,
    decidedBy: actor,
    updatedAt: now,
  });
  if (wasOpen) await adjustOpenDecisionCount(ctx, decision.teamId, -1);
  return { decisionId: decision._id, status: 'decided' as const, chosenOptionId: chosenOptionId ?? null };
}

export async function reopenDecision(ctx: MutationCtx, actor: Actor, args: { id: Id<'decisions'>; requestId?: string }) {
  return await idempotent(ctx, actor, args.requestId, 'decisions.reopen', { ...args }, async () =>
    reopenDecisionCore(ctx, actor, args.id, Date.now()),
  );
}

export async function reopenDecisionCore(ctx: MutationCtx, _actor: Actor, id: Id<'decisions'>, now: number) {
  const decision = await getDecisionDoc(ctx, id);
  if (decision.status === 'open') return { decisionId: decision._id, changed: false };
  await ctx.db.patch('decisions', decision._id, {
    status: 'open',
    chosenOptionId: undefined,
    customAnswer: undefined,
    note: undefined,
    decidedAt: undefined,
    decidedBy: undefined,
    updatedAt: now,
  });
  await adjustOpenDecisionCount(ctx, decision.teamId, 1);
  return { decisionId: decision._id, changed: true };
}

export async function removeDecision(ctx: MutationCtx, actor: Actor, args: { id: Id<'decisions'>; requestId?: string }) {
  if (!isOwnerKind(actor.kind)) fail('access_denied', 'Only the owner can delete decisions.');
  return await idempotent(ctx, actor, args.requestId, 'decisions.remove', { ...args }, async () => {
    const decision = await getDecisionDoc(ctx, args.id);
    const now = Date.now();
    await syncFileRefs(ctx, decision._id, null, now);
    await ctx.db.delete('decisions', decision._id);
    if (decision.status === 'open') await adjustOpenDecisionCount(ctx, decision.teamId, -1);
    return { removed: true };
  });
}

/** Called when an issue is permanently deleted from the trash: keep the decision, drop the dead link. */
export async function unlinkIssueDecisions(ctx: MutationCtx, issueId: Id<'issues'>) {
  const rows = await ctx.db
    .query('decisions')
    .withIndex('by_issue', (q) => q.eq('issueId', issueId))
    .collect();
  for (const row of rows) await ctx.db.patch('decisions', row._id, { issueId: undefined });
}
