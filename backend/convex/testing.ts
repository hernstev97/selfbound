import { v } from 'convex/values';
import { ownerQuery, ownerWriteMutation } from './lib/auth';
import { requestIdArg } from './lib/validators';
import * as ops from './ops/testing';

// Testing protocol per team (SELF-117): test plans, step toggling and verdicts.

const stepInputValidator = v.union(
  v.string(),
  v.object({ id: v.optional(v.string()), text: v.string(), done: v.optional(v.boolean()) }),
);

/** Test plans of a team's issues (subscribed only while the testing page is open). */
export const plans = ownerQuery({
  args: { teamId: v.id('teams'), inReviewOnly: v.optional(v.boolean()) },
  handler: async (ctx, { teamId, inReviewOnly }) => await ops.testPlansOfTeam(ctx, teamId, { inReviewOnly }),
});

export const setPlan = ownerWriteMutation({
  args: {
    id: v.id('issues'),
    steps: v.optional(v.union(v.array(stepInputValidator), v.null())),
    notes: v.optional(v.union(v.string(), v.null())),
    ...requestIdArg,
  },
  handler: async (ctx, args) => {
    const { requestId, ...patch } = args;
    return await ops.setTestPlan(ctx, ctx.actor, patch, Date.now(), requestId);
  },
});

export const toggleStep = ownerWriteMutation({
  args: { issueId: v.id('issues'), stepId: v.string(), done: v.boolean() },
  handler: async (ctx, args) => await ops.toggleTestStep(ctx, ctx.actor, args),
});

export const approve = ownerWriteMutation({
  args: { issueId: v.id('issues'), ...requestIdArg },
  handler: async (ctx, args) => await ops.approveIssue(ctx, ctx.actor, args),
});

export const requestRework = ownerWriteMutation({
  args: { issueId: v.id('issues'), note: v.string(), ...requestIdArg },
  handler: async (ctx, args) => await ops.requestRework(ctx, ctx.actor, args),
});
