import { describe, expect, test } from 'vitest';
import { api } from '../convex/_generated/api';
import type { Id } from '../convex/_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../convex/_generated/server';
import { teamKeys } from '../convex/lib/identifiers';
import { teamStates } from '../convex/lib/workflow';
import { agentsOverview, consumeRate } from '../convex/ops/agents';
import { restoreIssues, revertIssues, updateIssuesCore } from '../convex/ops/issues';
import { runReadTool } from '../convex/ops/mcp';
import { moveIssuesToTeamCore } from '../convex/ops/move';
import { OWNER_KIND } from '../convex/shared/constants';
import { berlinDay, createOne, expectCode, fixture, getIssue, setup } from './helpers';

interface DbStats {
  gets: number;
  queries: number;
  docsRead: number;
  patches: number;
  inserts: number;
}

/** Counts DB gets, queries, document reads, patches, and inserts inside a single Convex function. */
function wrapDb<Db extends QueryCtx['db']>(db: Db): { db: Db; stats: DbStats } {
  const stats: DbStats = { gets: 0, queries: 0, docsRead: 0, patches: 0, inserts: 0 };

  const wrapQuery = (q: object): object =>
    new Proxy(q, {
      get(target, prop, receiver) {
        const rec = target as Record<PropertyKey, (...a: unknown[]) => unknown>;
        if (prop === 'take' || prop === 'collect') {
          return async (...args: unknown[]) => {
            stats.queries++;
            const rows = (await (rec[prop]!(...args) as Promise<unknown[]>)) ?? [];
            stats.docsRead += rows.length;
            return rows;
          };
        }
        if (prop === 'first' || prop === 'unique') {
          return async (...args: unknown[]) => {
            stats.queries++;
            const row = await (rec[prop]!(...args) as Promise<unknown>);
            if (row !== null) stats.docsRead += 1;
            return row;
          };
        }
        if (prop === Symbol.asyncIterator) {
          return () => {
            stats.queries++;
            const it = rec[Symbol.asyncIterator]!() as AsyncIterator<unknown>;
            return {
              async next() {
                const res = await it.next();
                if (!res.done) stats.docsRead += 1;
                return res;
              },
              return: it.return ? () => it.return!() : undefined,
            };
          };
        }
        const val = Reflect.get(target, prop, receiver);
        if (typeof val === 'function') {
          return (...args: unknown[]) => {
            const res = (val as (...a: unknown[]) => unknown).apply(target, args);
            return res && typeof res === 'object' ? wrapQuery(res) : res;
          };
        }
        return val;
      },
    });

  const wrappedSystem = new Proxy(db.system, {
    get(target, prop, receiver) {
      const rec = target as unknown as Record<PropertyKey, (...a: unknown[]) => unknown>;
      if (prop === 'query') return (...args: unknown[]) => wrapQuery(rec.query!(...args) as object);
      if (prop === 'get') {
        return async (...args: unknown[]) => {
          stats.gets++;
          const doc = await (rec.get!(...args) as Promise<unknown>);
          if (doc !== null) stats.docsRead += 1;
          return doc;
        };
      }
      const val = Reflect.get(target, prop, receiver);
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });

  const wrappedDb = new Proxy(db, {
    get(target, prop, receiver) {
      const rec = target as unknown as Record<PropertyKey, (...a: unknown[]) => unknown>;
      if (prop === 'system') return wrappedSystem;
      if (prop === 'query') return (...args: unknown[]) => wrapQuery(rec.query!(...args) as object);
      if (prop === 'get') {
        return async (...args: unknown[]) => {
          stats.gets++;
          const doc = await (rec.get!(...args) as Promise<unknown>);
          if (doc !== null) stats.docsRead += 1;
          return doc;
        };
      }
      if (prop === 'patch') {
        return async (...args: unknown[]) => {
          stats.patches++;
          return await (rec.patch!(...args) as Promise<unknown>);
        };
      }
      if (prop === 'insert') {
        return async (...args: unknown[]) => {
          stats.inserts++;
          return await (rec.insert!(...args) as Promise<unknown>);
        };
      }
      const val = Reflect.get(target, prop, receiver);
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });

  return { db: wrappedDb, stats };
}

describe('Performance regressions & read bounds', () => {
  test('MCP list_issues, list_decisions, teamStates and teamKeys coalesce concurrent reads without stampede', async () => {
    const { t, owner } = setup();
    const teamIds: Id<'teams'>[] = [];
    for (let i = 0; i < 5; i++) {
      const { teamId } = await owner.mutation(api.teams.create, { key: `TM${i}`, name: `Team ${i}` });
      teamIds.push(teamId);
      await t.run(async (ctx) => ctx.db.patch('teams', teamId, { decisions: true }));
    }
    await t.run(async (ctx) => {
      const now = Date.now();
      const labelIds: Id<'labels'>[] = [];
      for (let i = 0; i < 200; i++) labelIds.push(await ctx.db.insert('labels', { name: `Label ${i}`, hue: i % 360 }));
      const projectIds: Id<'projects'>[] = [];
      for (let i = 0; i < 100; i++) {
        projectIds.push(
          await ctx.db.insert('projects', { teamId: teamIds[i % 5]!, name: `Project ${i}`, state: 'active', order: i, updatedAt: now }),
        );
      }
      const stateIds: Id<'workflowStates'>[] = [];
      for (const tid of teamIds) {
        const states = await ctx.db.query('workflowStates').withIndex('by_team', (q) => q.eq('teamId', tid)).collect();
        stateIds.push(states.find((s) => s.legacyKey === 'todo')!._id);
      }
      const issueIds: Id<'issues'>[] = [];
      for (let i = 0; i < 100; i++) {
        const ti = i % 5;
        issueIds.push(
          await ctx.db.insert('issues', {
            seq: i,
            bucket: 0,
            teamId: teamIds[ti]!,
            number: i + 1,
            title: `Issue ${i}`,
            status: 'todo',
            stateId: stateIds[ti]!,
            priority: 2,
            labelIds: [labelIds[i % 200]!, labelIds[(i + 1) % 200]!],
            projectId: projectIds[i]!,
            rank: `a${String(i).padStart(4, '0')}`,
            createdBy: { kind: OWNER_KIND },
            createdAt: now,
            updatedAt: now,
          }),
        );
      }
      for (let i = 0; i < 50; i++) {
        await ctx.db.insert('decisions', {
          teamId: teamIds[i % 5]!,
          projectId: projectIds[i]!,
          issueId: issueIds[i]!,
          title: `Decision ${i}`,
          options: [{ id: 'A', label: 'Yes' }],
          status: 'open',
          createdBy: { kind: OWNER_KIND },
          createdAt: now,
          updatedAt: now,
        });
      }
    });

    const today = berlinDay(Date.now());
    const listOut = await t.run(async (ctx) => {
      const { db, stats } = wrapDb(ctx.db);
      const res = (await runReadTool({ ...ctx, db } as QueryCtx, 'list_issues', { limit: 100 }, today)) as {
        count: number;
        issues: { identifier: string; status: string; statusType: string; labels?: string[]; project?: string }[];
      };
      return { res, stats };
    });
    expect(listOut.res.count).toBe(100);
    expect(listOut.res.issues[0]).toMatchObject({ status: 'Todo', statusType: 'unstarted' });
    expect(listOut.res.issues[0]!.labels).toHaveLength(2);
    expect(listOut.res.issues[0]!.project).toMatch(/^Project /);
    // Without in-flight Promise caching this read 30,905 docs (near Convex's 32k limit).
    expect(listOut.stats.docsRead).toBeLessThan(600);

    const decOut = await t.run(async (ctx) => {
      const { db, stats } = wrapDb(ctx.db);
      const res = (await runReadTool({ ...ctx, db } as QueryCtx, 'list_decisions', { limit: 50 }, today)) as {
        count: number;
        decisions: { issue?: string; project?: string; team: string }[];
      };
      return { res, stats };
    });
    expect(decOut.res.count).toBe(50);
    expect(decOut.res.decisions.every((d) => typeof d.issue === 'string' && d.project?.startsWith('Project '))).toBe(true);
    // Without coalescing + issueIdentifier reuse this read 5,450 docs across 151 queries + 150 gets.
    expect(decOut.stats.docsRead).toBeLessThan(300);
    expect(decOut.stats.queries).toBeLessThanOrEqual(10);
    expect(decOut.stats.gets).toBeLessThanOrEqual(60);

    // Direct concurrency check on teamStates and teamKeys: 50 parallel calls -> 1 query / 1 get per team.
    const helperStats = await t.run(async (ctx) => {
      const { db, stats } = wrapDb(ctx.db);
      const wrapped = { ...ctx, db } as QueryCtx;
      await Promise.all(Array.from({ length: 50 }, () => teamStates(wrapped, teamIds[0]!)));
      const idOf = teamKeys(wrapped);
      const ids = await Promise.all(Array.from({ length: 50 }, (_, i) => idOf({ teamId: teamIds[0]!, number: i + 1 })));
      return { stats, first: ids[0], last: ids[49] };
    });
    expect(helperStats.first).toBe('TM0-1');
    expect(helperStats.last).toBe('TM0-50');
    expect(helperStats.stats.queries).toBe(1);
    expect(helperStats.stats.gets).toBe(1);
  });

  test('bulk issues.update (K=200 under transactionLimits), revert, restore, and moveTeam stay O(K + M)', async () => {
    const { t, owner } = setup();
    const { teamId: orb } = await owner.mutation(api.teams.create, { key: 'ORB', name: 'Orbit' });
    const { teamId: nova } = await owner.mutation(api.teams.create, { key: 'NOVA', name: 'Nova' });
    const updateIds: Id<'issues'>[] = [];
    const moveIds: Id<'issues'>[] = [];
    const restoreIds: Id<'issues'>[] = [];

    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert('instanceSettings', {
        priorityLimits: { urgent: { max: 10, hard: true }, high: { max: 400, hard: true } },
        updatedAt: now,
      });
      const orbTodo = (await ctx.db.query('workflowStates').withIndex('by_team', (q) => q.eq('teamId', orb)).collect()).find(
        (s) => s.legacyKey === 'todo',
      )!._id;
      const novaTodo = (await ctx.db.query('workflowStates').withIndex('by_team', (q) => q.eq('teamId', nova)).collect()).find(
        (s) => s.legacyKey === 'todo',
      )!._id;
      const wsLabel = await ctx.db.insert('labels', { name: 'Shared', hue: 10 });
      const orbLabel = await ctx.db.insert('labels', { name: 'OrbOnly', hue: 20, teamId: orb });

      for (let i = 0; i < 100; i++) {
        await ctx.db.insert('issues', {
          seq: i,
          bucket: 0,
          teamId: orb,
          number: i + 1,
          title: `Existing High ${i}`,
          status: 'todo',
          stateId: orbTodo,
          priority: 2,
          labelIds: [],
          rank: `a${String(i).padStart(4, '0')}`,
          createdBy: { kind: OWNER_KIND },
          createdAt: now,
          updatedAt: now,
        });
      }
      for (let i = 0; i < 200; i++) {
        updateIds.push(
          await ctx.db.insert('issues', {
            seq: 100 + i,
            bucket: 0,
            teamId: orb,
            number: 101 + i,
            title: `Update ${i}`,
            status: 'todo',
            stateId: orbTodo,
            priority: 0,
            labelIds: [wsLabel, orbLabel],
            rank: `b${String(i).padStart(4, '0')}`,
            createdBy: { kind: OWNER_KIND },
            createdAt: now,
            updatedAt: now,
          }),
        );
      }
      for (let i = 0; i < 60; i++) {
        moveIds.push(
          await ctx.db.insert('issues', {
            seq: 300 + i,
            bucket: 0,
            teamId: orb,
            number: 301 + i,
            title: `Move ${i}`,
            status: 'todo',
            stateId: orbTodo,
            priority: 2,
            labelIds: [wsLabel, orbLabel],
            rank: `c${String(i).padStart(4, '0')}`,
            createdBy: { kind: OWNER_KIND },
            createdAt: now,
            updatedAt: now,
          }),
        );
      }
      for (let i = 0; i < 50; i++) {
        restoreIds.push(
          await ctx.db.insert('issues', {
            seq: 400 + i,
            bucket: 0,
            teamId: nova,
            number: i + 1,
            title: `Trashed ${i}`,
            status: 'todo',
            stateId: novaTodo,
            priority: 2,
            labelIds: [],
            rank: `d${String(i).padStart(4, '0')}`,
            createdBy: { kind: OWNER_KIND },
            createdAt: now,
            updatedAt: now,
            deletedAt: now,
          }),
        );
      }
    });

    // K=200 bulk update under real Convex transactionLimits: previously crashed > 32,000 docs!
    const updateStats = await t.run(async (ctx) => {
      const { db, stats } = wrapDb(ctx.db);
      const res = await updateIssuesCore({ ...ctx, db } as MutationCtx, { kind: OWNER_KIND }, { ids: updateIds, patch: { priority: 2 } });
      return { res, stats };
    });
    expect(updateStats.res.changed).toBe(200);
    expect(updateStats.res.warnings).toEqual([]);
    expect(updateStats.stats.docsRead).toBeLessThan(450);
    expect(updateStats.stats.queries).toBeLessThanOrEqual(10);

    // Bulk move K=60 High issues to NOVA: counter taken once, labels cached, hard limit checked once.
    const moveStats = await t.run(async (ctx) => {
      const { db, stats } = wrapDb(ctx.db);
      const res = await moveIssuesToTeamCore({ ...ctx, db } as MutationCtx, { kind: OWNER_KIND }, { ids: moveIds, teamId: nova });
      return { res, stats };
    });
    expect(moveStats.res.moved).toHaveLength(60);
    expect(moveStats.res.moved[0]!.droppedLabels).toEqual(['OrbOnly']);
    expect(moveStats.stats.docsRead).toBeLessThan(200);
    // 60 issue patches + at most 1 counter write (instead of 60 counter patches).
    expect(moveStats.stats.patches).toBeLessThanOrEqual(61);

    // Bulk restore K=50 High issues into NOVA (60 existing High).
    const restoreStats = await t.run(async (ctx) => {
      const { db, stats } = wrapDb(ctx.db);
      const res = await restoreIssues({ ...ctx, db } as MutationCtx, { kind: OWNER_KIND }, { ids: restoreIds });
      return { res, stats };
    });
    expect(restoreStats.res.restored).toBe(50);
    expect(restoreStats.stats.docsRead).toBeLessThan(200);
    expect(restoreStats.stats.queries).toBeLessThanOrEqual(10);

    // Bulk revert (undo) of 50 raises into NOVA (110 existing High).
    const revertTargetIds = moveIds.slice(0, 50);
    await owner.mutation(api.issues.update, { ids: revertTargetIds, patch: { priority: 3 } });
    const revertStats = await t.run(async (ctx) => {
      const { db, stats } = wrapDb(ctx.db);
      const res = await revertIssues(
        { ...ctx, db } as MutationCtx,
        { kind: OWNER_KIND },
        { items: revertTargetIds.map((id) => ({ id, patch: { priority: 2 }, expect: { priority: 3 } })) },
      );
      return { res, stats };
    });
    expect(revertStats.res.changed).toBe(50);
    expect(revertStats.stats.docsRead).toBeLessThan(250);
    expect(revertStats.stats.queries).toBeLessThanOrEqual(10);
  });

  test('bulk priority limits, archived-label keep semantics, and swap undo preserve exact error behavior', async () => {
    const { t, owner } = setup();
    const f = await fixture(owner);
    await owner.mutation(api.instance.setPriorityLimits, { limits: { urgent: { max: 1, hard: true }, high: { max: 2, hard: true } } });

    // Bulk update of 2 issues to urgent with 0 existing urgent and hard max 1 -> rejected atomically, nothing written.
    const a = await createOne(owner, f.orb, { priority: 3 });
    const b = await createOne(owner, f.orb, { priority: 4 });
    const err = await expectCode(owner.mutation(api.issues.update, { ids: [a.id, b.id], patch: { priority: 1 } }), 'priority_limit');
    expect(err).toMatchObject({ team: 'ORB', priority: 1, limit: 1, open: 0, issues: [] });
    expect((await getIssue(t, a.id)).priority).toBe(3);
    expect((await getIssue(t, b.id)).priority).toBe(4);

    // Undo batch that lowers `a` (1 -> 3) and raises `b` (4 -> 1) in one call succeeds because tracker updates in-flight.
    await owner.mutation(api.issues.update, { ids: [a.id], patch: { priority: 1 } });
    await owner.mutation(api.issues.revert, {
      items: [
        { id: a.id, patch: { priority: 3 }, expect: { priority: 1 } },
        { id: b.id, patch: { priority: 1 }, expect: { priority: 4 } },
      ],
    });
    expect((await getIssue(t, a.id)).priority).toBe(3);
    expect((await getIssue(t, b.id)).priority).toBe(1);

    // Bulk restore exceeding hard limit rejects atomically (none restored).
    const h1 = await createOne(owner, f.nova, { priority: 2 });
    const h2 = await createOne(owner, f.nova, { priority: 2 });
    await owner.mutation(api.issues.remove, { ids: [h2.id] });
    const h3 = await createOne(owner, f.nova, { priority: 2 });
    await owner.mutation(api.issues.remove, { ids: [h3.id] });
    // Now NOVA has 1 open high (h1), hard max 2 -> restoring both h2 and h3 (total 3) fails atomically.
    await expectCode(owner.mutation(api.issues.restore, { ids: [h2.id, h3.id] }), 'priority_limit');
    expect((await getIssue(t, h1.id)).deletedAt).toBeUndefined();
    expect((await getIssue(t, h2.id)).deletedAt).toBeDefined();
    expect((await getIssue(t, h3.id)).deletedAt).toBeDefined();

    // Bulk move exceeding target hard limit rejects atomically (neither moved, counter untouched).
    const m1 = await createOne(owner, f.orb, { priority: 2 });
    const m2 = await createOne(owner, f.orb, { priority: 2 });
    await expectCode(owner.mutation(api.issues.moveTeam, { ids: [m1.id, m2.id], teamId: f.nova }), 'priority_limit');
    expect((await getIssue(t, m1.id)).teamId).toBe(f.orb);
    expect((await getIssue(t, m2.id)).teamId).toBe(f.orb);

    // ValidationCache still enforces per-issue `keep` on archived labels!
    const archived = (await owner.mutation(api.labels.create, { name: 'Legacy', hue: 120 })).labelId;
    const withArchived = await createOne(owner, f.orb, { labelIds: [archived] });
    const withoutArchived = await createOne(owner, f.orb, { labelIds: [] });
    await owner.mutation(api.labels.update, { labelId: archived, archived: true });
    // Keeping the archived label on the issue that already has it is allowed.
    await owner.mutation(api.issues.update, { ids: [withArchived.id], patch: { labelIds: [archived, f.bug] } });
    // Adding the same archived label across a batch where one issue lacks it must still fail!
    await expectCode(
      owner.mutation(api.issues.update, { ids: [withArchived.id, withoutArchived.id], patch: { labelIds: [archived] } }),
      'invalid',
    );
  });

  test('ops.agents, ops.summary and ops.storage decouple storage scans and hoist timeZone lookup', async () => {
    const { t, owner } = setup();
    const agentIds: Id<'agents'>[] = [];
    await t.run(async (ctx) => {
      const now = Date.now();
      const storageId = await ctx.storage.store(new Blob(['hello']));
      for (let i = 0; i < 20; i++) {
        agentIds.push(
          await ctx.db.insert('agents', {
            name: `Agent ${i}`,
            keyHash: String(i).padStart(64, 'b'),
            keyPrefix: `selfbound_b${i}`,
            createdAt: now,
          }),
        );
      }
      for (let i = 0; i < 500; i++) {
        await ctx.db.insert('files', {
          token: `tok-${i}`,
          storageId,
          contentType: 'image/png',
          size: 512,
          createdAt: now,
          uploadedBy: { kind: OWNER_KIND },
        });
      }
    });
    await t.run(async (ctx) => await consumeRate(ctx, agentIds[0]!));

    const [fullStatus, agentsOnly, summaryOnly, storageOnly] = await Promise.all([
      owner.query(api.ops.status, {}),
      owner.query(api.ops.agents, {}),
      owner.query(api.ops.summary, {}),
      owner.query(api.ops.storage, {}),
    ]);

    expect(agentsOnly).toEqual({
      agents: fullStatus.agents,
      siteUrl: fullStatus.siteUrl,
      connectors: fullStatus.connectors,
      connectorsArmedUntil: fullStatus.connectorsArmedUntil,
    });
    expect(storageOnly).toEqual(fullStatus.storage);
    expect(storageOnly).toMatchObject({ files: 1, images: 500, imageBytes: 500 * 512, capped: false });
    const { storage: _omit, ...expectedSummary } = fullStatus;
    expect(summaryOnly).toEqual(expectedSummary);
    expect(agentsOnly.agents.find((a) => a._id === agentIds[0])?.callsToday).toBe(1);

    // agentsOverview reads zero `files` / `_storage` docs and reads `instanceSettings` only once for all 20 agents.
    const agentStats = await t.run(async (ctx) => {
      const { db, stats } = wrapDb(ctx.db);
      const out = await agentsOverview({ ...ctx, db } as QueryCtx, Date.now());
      return { count: out.agents.length, stats };
    });
    expect(agentStats.count).toBe(20);
    expect(agentStats.stats.docsRead).toBeLessThanOrEqual(25);
    // 1 agents + 1 instanceSettings + 1 oauthState + 20 rateWindows = 23 queries (was 42+ queries & 500+ file reads).
    expect(agentStats.stats.queries).toBeLessThanOrEqual(25);
  });
});
