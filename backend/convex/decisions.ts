import { v } from 'convex/values';
import { ownerQuery, ownerWriteMutation } from './lib/auth';
import { requestIdArg } from './lib/validators';
import * as ops from './ops/decisions';
import { decisionStatusValidator } from './schema';

// Per-team decisions (SELF-117): open questions with concrete options, Markdown context and outcome.

const optionInputValidator = v.object({
  id: v.optional(v.string()),
  label: v.string(),
  description: v.optional(v.string()),
  recommended: v.optional(v.boolean()),
});

export const list = ownerQuery({
  args: {
    teamId: v.id('teams'),
    status: v.optional(decisionStatusValidator),
    projectId: v.optional(v.id('projects')),
    issueId: v.optional(v.id('issues')),
  },
  handler: async (ctx, args) => await ops.listDecisions(ctx, args),
});

export const openCounts = ownerQuery({
  args: {},
  handler: async (ctx) => await ops.openDecisionCounts(ctx),
});

export const get = ownerQuery({
  args: { id: v.id('decisions') },
  handler: async (ctx, { id }) => await ctx.db.get('decisions', id),
});

export const create = ownerWriteMutation({
  args: {
    teamId: v.id('teams'),
    title: v.string(),
    context: v.optional(v.string()),
    options: v.optional(v.array(optionInputValidator)),
    projectId: v.optional(v.id('projects')),
    issueId: v.optional(v.id('issues')),
    ...requestIdArg,
  },
  handler: async (ctx, args) => await ops.createDecision(ctx, ctx.actor, args),
});

export const update = ownerWriteMutation({
  args: {
    id: v.id('decisions'),
    title: v.optional(v.string()),
    context: v.optional(v.union(v.string(), v.null())),
    options: v.optional(v.array(optionInputValidator)),
    projectId: v.optional(v.union(v.id('projects'), v.null())),
    issueId: v.optional(v.union(v.id('issues'), v.null())),
    ...requestIdArg,
  },
  handler: async (ctx, args) => await ops.updateDecision(ctx, ctx.actor, args),
});

export const resolve = ownerWriteMutation({
  args: {
    id: v.id('decisions'),
    status: v.optional(v.union(v.literal('decided'), v.literal('dismissed'))),
    chosenOptionId: v.optional(v.union(v.string(), v.null())),
    customAnswer: v.optional(v.union(v.string(), v.null())),
    note: v.optional(v.union(v.string(), v.null())),
    ...requestIdArg,
  },
  handler: async (ctx, args) => await ops.resolveDecision(ctx, ctx.actor, args),
});

export const reopen = ownerWriteMutation({
  args: { id: v.id('decisions'), ...requestIdArg },
  handler: async (ctx, args) => await ops.reopenDecision(ctx, ctx.actor, args),
});

export const remove = ownerWriteMutation({
  args: { id: v.id('decisions'), ...requestIdArg },
  handler: async (ctx, args) => await ops.removeDecision(ctx, ctx.actor, args),
});
