import type { QueryCtx } from './_generated/server';
import { ownerQuery } from './lib/auth';
import { rejectWritesActive, testSwitchesEnabled } from './lib/testSwitches';
import { agentsOverview } from './ops/agents';
import { storageUsage } from './ops/files';
import { readOpsStatus } from './ops/maintenance';

// Ops and Agents settings pages. (The shared operations live in ops/*.ts and export no Convex
// functions.)

async function opsSummary(ctx: QueryCtx, now: number) {
  const [lastRun, lastDelivery, backup, sprintAudit, seed, rejectWrites, agentInfo] = await Promise.all([
    ctx.db.query('importRuns').order('desc').first(),
    ctx.db.query('githubDeliveries').withIndex('by_received').order('desc').first(),
    readOpsStatus(ctx, 'backup'),
    readOpsStatus(ctx, 'auditSprints'),
    readOpsStatus(ctx, 'seed'),
    rejectWritesActive(ctx),
    agentsOverview(ctx, now),
  ]);
  return {
    backup,
    lastImport: lastRun
      ? {
          run: lastRun.run,
          status: lastRun.status,
          phase: lastRun.phase ?? null, // current step (scan, team … link, cleanup) or done
          startedAt: lastRun.startedAt,
          finishedAt: lastRun.finishedAt ?? null,
          counts: lastRun.counts,
          deviations: lastRun.deviations.length,
          error: lastRun.error ?? null,
        }
      : null,
    ...agentInfo,
    // Last accepted GitHub delivery (event and time only), null = none yet.
    github: lastDelivery ? { event: lastDelivery.event, receivedAt: lastDelivery.receivedAt } : null,
    sprintAudit,
    seed,
    testSwitches: testSwitchesEnabled(),
    rejectWrites,
  };
}

/** Agents with today's calls and connector status (Settings → Agents, without the storage scan). */
export const agents = ownerQuery({
  args: {},
  handler: async (ctx) => await agentsOverview(ctx, Date.now()),
});

/** File storage usage (Settings → Ops, isolated from rateWindows / githubDeliveries writes). */
export const storage = ownerQuery({
  args: {},
  handler: async (ctx) => await storageUsage(ctx),
});

/** Ops state without file storage (Settings → Ops, paired with `ops.storage`). */
export const summary = ownerQuery({
  args: {},
  handler: async (ctx) => await opsSummary(ctx, Date.now()),
});

/** Last backup, last import, agents with today's calls, result of the nightly sprint audit, file storage. */
export const status = ownerQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const [base, fileStorage] = await Promise.all([opsSummary(ctx, now), storageUsage(ctx)]);
    return {
      ...base,
      // File storage (images, logos): 1 GB on the free plan.
      storage: fileStorage,
    };
  },
});
