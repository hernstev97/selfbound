import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { fail } from '../lib/errors';
import { identifierOf, OPEN_STATUSES, type Priority } from '../shared/constants';
import { isLimited, limitFor, overLimit, type LimitedPriority, type PriorityLimit, type PriorityLimits } from '../shared/priorityLimits';
import { priorityLimitsOf } from './instance';

// Enforcement of the priority limits (XLR8-91). A "raise" adds an issue to the open issues of a
// team with priority urgent or high: setting the priority, creating, moving to another team,
// restoring from the trash, undo. Hard limits reject a raise that would end above `max`; issues
// already above a lowered limit stay, lowering and other edits remain allowed.

const NAME: Record<LimitedPriority, string> = { 1: 'urgent', 2: 'high' };

interface OpenEntry {
  number: number;
  updatedAt: number;
}

/** Counts as open work with this priority (trash excluded). */
export function holds(issue: Pick<Doc<'issues'>, 'priority' | 'status' | 'deletedAt'>, priority: Priority) {
  return issue.priority === priority && issue.deletedAt === undefined && OPEN_STATUSES.includes(issue.status);
}

/** Open, non-deleted issues of a team with this priority (index by_team_priority, no team scan). */
export async function openWithPriority(ctx: QueryCtx, teamId: Id<'teams'>, priority: LimitedPriority) {
  const rows: Doc<'issues'>[] = [];
  for (const status of OPEN_STATUSES) {
    const page = await ctx.db
      .query('issues')
      .withIndex('by_team_priority', (q) => q.eq('teamId', teamId).eq('priority', priority).eq('status', status))
      .take(200);
    for (const row of page) if (row.deletedAt === undefined) rows.push(row);
  }
  return rows;
}

/** The hard limit for (team, priority) if `adding` more issues would go over it; else null. */
async function hardLimitHit(ctx: QueryCtx, teamId: Id<'teams'>, priority: LimitedPriority, adding: number) {
  const limit = limitFor(await priorityLimitsOf(ctx), priority);
  if (!limit?.hard || limit.max === null) return null;
  const open = await openWithPriority(ctx, teamId, priority);
  return overLimit(limit, open.length + adding) ? { limit: limit as PriorityLimit & { max: number }, open } : null;
}

async function failPriorityLimit(
  ctx: QueryCtx,
  teamId: Id<'teams'>,
  priority: LimitedPriority,
  max: number,
  open: readonly OpenEntry[],
  adding: number,
  teamKey?: string,
): Promise<never> {
  const key = teamKey ?? (await ctx.db.get('teams', teamId))?.key ?? '?';
  const word = NAME[priority];
  const newest = [...open].sort((a, b) => b.updatedAt - a.updatedAt);
  const names = newest.slice(0, 3).map((i) => identifierOf(key, i.number));
  const more = newest.length - names.length;
  const list = names.length ? `: ${names.join(', ')}${more > 0 ? ` and ${more} more` : ''}` : '';
  const has = `Team ${key} already has ${open.length} open ${word} ${open.length === 1 ? 'issue' : 'issues'}${list}`;
  const what = adding === 1 ? `another ${word} issue is` : `${adding} more ${word} issues are`;
  const message =
    max === 0
      ? `Team ${key} allows no open ${word} issues (hard limit 0). Choose another priority, or raise the limit in Settings → Priorities.`
      : `${has}, and the hard limit is ${max}, so ${what} not allowed. Lower the priority of one of them first, or raise the limit in Settings → Priorities.`;
  fail('priority_limit', message, {
    teamId,
    team: key,
    priority,
    limit: max,
    open: open.length,
    issues: names,
  });
}

/**
 * Is there room for `adding` more open issues with this priority (0: are the counted ones within
 * the limit)? Soft limits always have room.
 */
export async function hasRoom(ctx: QueryCtx, teamId: Id<'teams'>, priority: Priority, adding = 1) {
  if (!isLimited(priority)) return true;
  return (await hardLimitHit(ctx, teamId, priority, adding)) === null;
}

/**
 * Rejects (`priority_limit`) if `adding` more open issues with this priority would go over the
 * team's hard limit. Called before writing, so nothing is half done.
 */
export async function assertRoom(ctx: QueryCtx, teamId: Id<'teams'>, priority: Priority, adding = 1) {
  if (!isLimited(priority) || adding <= 0) return;
  const hit = await hardLimitHit(ctx, teamId, priority, adding);
  if (!hit) return;
  await failPriorityLimit(ctx, teamId, priority, hit.limit.max, hit.open, adding);
}

/**
 * Transaction-scoped tracker for hard priority limit checks and counts across bulk mutations.
 * Reads `instanceSettings` and `openWithPriority` at most once per (teamId, priority), then keeps
 * already-loaded sets synchronized as issues are created or updated in the same transaction.
 */
export class PriorityLimitTracker {
  private readonly ctx: QueryCtx;
  private limitsPromise?: Promise<PriorityLimits>;
  private readonly openCache = new Map<string, Promise<Map<Id<'issues'>, OpenEntry>>>();

  constructor(ctx: QueryCtx) {
    this.ctx = ctx;
  }

  private key(teamId: Id<'teams'>, priority: LimitedPriority) {
    return `${teamId}:${priority}`;
  }

  limits(): Promise<PriorityLimits> {
    return (this.limitsPromise ??= priorityLimitsOf(this.ctx));
  }

  private openMap(teamId: Id<'teams'>, priority: LimitedPriority): Promise<Map<Id<'issues'>, OpenEntry>> {
    const k = this.key(teamId, priority);
    let pending = this.openCache.get(k);
    if (!pending) {
      pending = openWithPriority(this.ctx, teamId, priority).then(
        (rows) => new Map(rows.map((r) => [r._id, { number: r.number, updatedAt: r.updatedAt }])),
      );
      this.openCache.set(k, pending);
    }
    return pending;
  }

  async openCount(teamId: Id<'teams'>, priority: LimitedPriority): Promise<number> {
    return (await this.openMap(teamId, priority)).size;
  }

  async assertRoom(teamId: Id<'teams'>, priority: Priority, adding = 1, teamKey?: string) {
    if (!isLimited(priority) || adding <= 0) return;
    const limit = limitFor(await this.limits(), priority);
    if (!limit?.hard || limit.max === null) return;
    const open = await this.openMap(teamId, priority);
    if (overLimit(limit, open.size + adding)) {
      await failPriorityLimit(this.ctx, teamId, priority, limit.max, [...open.values()], adding, teamKey);
    }
  }

  async recordCreated(teamId: Id<'teams'>, priority: Priority, issueId: Id<'issues'>, number: number, now: number) {
    if (!isLimited(priority)) return;
    const pending = this.openCache.get(this.key(teamId, priority));
    if (pending) (await pending).set(issueId, { number, updatedAt: now });
  }

  async recordUpdate(
    before: Pick<Doc<'issues'>, '_id' | 'teamId' | 'number' | 'priority' | 'status' | 'deletedAt'>,
    after: Pick<Doc<'issues'>, 'priority' | 'status' | 'deletedAt'>,
    now: number,
  ) {
    if (isLimited(before.priority) && holds(before, before.priority) && !holds(after, before.priority)) {
      const pending = this.openCache.get(this.key(before.teamId, before.priority));
      if (pending) (await pending).delete(before._id);
    }
    if (isLimited(after.priority) && holds(after, after.priority)) {
      const pending = this.openCache.get(this.key(before.teamId, after.priority));
      if (pending) (await pending).set(before._id, { number: before.number, updatedAt: now });
    }
  }
}
