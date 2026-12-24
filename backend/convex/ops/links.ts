import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { aliasKey, keysOf, teamsByKey } from '../lib/identifiers';
import { articleIdsIn, issueRefsIn } from '../shared/links';

// Links between knowledge pages and issues, for "Mentioned in" on the page and the knowledge
// section on the issue. Maintained like the image references (ops/files.ts): every write path of
// a text calls `syncArticleLinks(ctx, source, text)`, and on delete with `text = null`.
//
// - From descriptions and comments: links to knowledge pages (/wiki/<id>, older /wissen/<id>).
// - From a page's text: links to other pages and to issues (/issue/ABC-12 and bare identifiers
//   of known teams). The issueId is stored, so moving an issue to another team breaks nothing.
// Without a page path in the text and without old links, an issue text costs one index query.

export type LinkSource =
  | { kind: 'article'; id: Id<'articles'> }
  | { kind: 'body'; id: Id<'issueBodies'>; issueId: Id<'issues'> }
  | { kind: 'comment'; id: Id<'comments'>; issueId: Id<'issues'> };

type Target = { toArticleId: Id<'articles'> } | { toIssueId: Id<'issues'> };
const keyOf = (t: { toArticleId?: string; toIssueId?: string }) => (t.toArticleId ? `a:${t.toArticleId}` : `i:${t.toIssueId}`);

async function issueByRef(ctx: QueryCtx, ref: string, teams: Map<string, Doc<'teams'>>) {
  const [key, n] = ref.split('-');
  const team = teams.get(key!);
  const number = Number(n);
  if (team) {
    const issue = await ctx.db
      .query('issues')
      .withIndex('by_team_number', (q) => q.eq('teamId', team._id).eq('number', number))
      .unique();
    if (issue) return issue;
  }
  for (const k of new Set([key!, ...(team ? keysOf(team) : [])])) {
    const alias = await ctx.db
      .query('identifierAliases')
      .withIndex('by_key', (q) => q.eq('key', aliasKey(k, number)))
      .first();
    if (alias) return await ctx.db.get('issues', alias.issueId);
  }
  return null;
}

async function targetsOf(ctx: QueryCtx, source: LinkSource, text: string): Promise<Target[]> {
  const out: Target[] = [];
  for (const raw of articleIdsIn(text)) {
    const id = ctx.db.normalizeId('articles', raw);
    if (!id || id === source.id) continue;
    if (await ctx.db.get('articles', id)) out.push({ toArticleId: id });
  }
  if (source.kind !== 'article') return out;
  // Keys from before a rename count too: a page written earlier says "OLD-12".
  const teams = teamsByKey(await ctx.db.query('teams').take(500));
  const seen = new Set<Id<'issues'>>();
  for (const ref of issueRefsIn(text, new Set(teams.keys()))) {
    const issue = await issueByRef(ctx, ref, teams);
    if (!issue || seen.has(issue._id)) continue;
    seen.add(issue._id);
    out.push({ toIssueId: issue._id });
  }
  return out;
}

/** Syncs the links of a text; `text = null`: the text is gone. */
export async function syncArticleLinks(ctx: MutationCtx, source: LinkSource, text: string | null) {
  const existing = await ctx.db
    .query('articleLinks')
    .withIndex('by_from', (q) => q.eq('from', source.id))
    .collect();
  const wanted = text ? await targetsOf(ctx, source, text) : [];
  if (wanted.length === 0 && existing.length === 0) return;
  const want = new Map(wanted.map((t) => [keyOf(t), t]));
  for (const row of existing) {
    if (want.has(keyOf(row))) want.delete(keyOf(row));
    else await ctx.db.delete('articleLinks', row._id);
  }
  for (const target of want.values()) {
    await ctx.db.insert('articleLinks', {
      from: source.id,
      fromKind: source.kind,
      ...(source.kind === 'article' ? { fromArticleId: source.id } : { fromIssueId: source.issueId }),
      ...target,
    });
  }
}

/** Removes links to a target (the target was purged). */
export async function dropLinksTo(ctx: MutationCtx, target: { articleId: Id<'articles'> } | { issueId: Id<'issues'> }) {
  const rows =
    'articleId' in target
      ? await ctx.db.query('articleLinks').withIndex('by_to_article', (q) => q.eq('toArticleId', target.articleId)).collect()
      : await ctx.db.query('articleLinks').withIndex('by_to_issue', (q) => q.eq('toIssueId', target.issueId)).collect();
  for (const row of rows) await ctx.db.delete('articleLinks', row._id);
}

const LINKS_MAX = 200;

export type IssueRef = { id: Id<'issues'>; identifier: string; title: string; status: Doc<'issues'>['status']; stateId: Doc<'issues'>['stateId'] };

/**
 * Where a page is mentioned: issues (description or comment) and other pages, excluding the
 * trash. Plus the issues the page itself links to.
 */
export async function articleBacklinks(ctx: QueryCtx, articleId: Id<'articles'>) {
  const [incoming, outgoing] = await Promise.all([
    ctx.db.query('articleLinks').withIndex('by_to_article', (q) => q.eq('toArticleId', articleId)).take(LINKS_MAX),
    ctx.db.query('articleLinks').withIndex('by_from', (q) => q.eq('from', articleId)).take(LINKS_MAX),
  ]);
  const pageIds = [...new Set(incoming.map((r) => r.fromArticleId).filter((id): id is Id<'articles'> => id !== undefined))];
  const inIssueIds = [...new Set(incoming.filter((r) => !r.fromArticleId).map((r) => r.fromIssueId).filter((id): id is Id<'issues'> => id !== undefined))];
  const outIssueIds = [...new Set(outgoing.map((r) => r.toIssueId).filter((id): id is Id<'issues'> => id !== undefined))];
  const allIssueIds = [...new Set([...inIssueIds, ...outIssueIds])];

  const [pageDocs, issueDocs] = await Promise.all([
    Promise.all(pageIds.map((id) => ctx.db.get('articles', id))),
    Promise.all(allIssueIds.map((id) => ctx.db.get('issues', id))),
  ]);
  const issueById = new Map<Id<'issues'>, Doc<'issues'>>();
  const teamIds = new Set<Id<'teams'>>();
  for (const doc of issueDocs) {
    if (doc && doc.deletedAt === undefined) {
      issueById.set(doc._id, doc);
      teamIds.add(doc.teamId);
    }
  }
  const teamDocs = await Promise.all([...teamIds].map((id) => ctx.db.get('teams', id)));
  const teamKey = new Map<Id<'teams'>, string>();
  for (const team of teamDocs) if (team) teamKey.set(team._id, team.key);

  const toRef = (id: Id<'issues'>): IssueRef | null => {
    const issue = issueById.get(id);
    if (!issue) return null;
    return { id, identifier: `${teamKey.get(issue.teamId) ?? '?'}-${issue.number}`, title: issue.title, status: issue.status, stateId: issue.stateId };
  };
  const pages = pageDocs.filter((p): p is Doc<'articles'> => !!p && p.deletedAt === undefined).map((p) => ({ id: p._id, title: p.title }));
  const issues = inIssueIds.map(toRef).filter((x): x is IssueRef => x !== null);
  const mentions = outIssueIds.map(toRef).filter((x): x is IssueRef => x !== null);
  return { issues, pages, mentions };
}

/** Knowledge pages for an issue: linked from its texts, or linking to the issue. */
export async function issueArticles(ctx: QueryCtx, issueId: Id<'issues'>) {
  const [fromIssue, toIssue] = await Promise.all([
    ctx.db.query('articleLinks').withIndex('by_from_issue', (q) => q.eq('fromIssueId', issueId)).take(LINKS_MAX),
    ctx.db.query('articleLinks').withIndex('by_to_issue', (q) => q.eq('toIssueId', issueId)).take(LINKS_MAX),
  ]);
  const ordered: { id: Id<'articles'>; via: 'linked' | 'mentions' }[] = [];
  const seen = new Set<Id<'articles'>>();
  for (const row of fromIssue) {
    if (row.toArticleId && !seen.has(row.toArticleId)) {
      seen.add(row.toArticleId);
      ordered.push({ id: row.toArticleId, via: 'linked' });
    }
  }
  for (const row of toIssue) {
    if (row.fromArticleId && !seen.has(row.fromArticleId)) {
      seen.add(row.fromArticleId);
      ordered.push({ id: row.fromArticleId, via: 'mentions' });
    }
  }
  const pages = await Promise.all(ordered.map((x) => ctx.db.get('articles', x.id)));
  const out: { id: Id<'articles'>; title: string; teamId: Id<'teams'>; via: 'linked' | 'mentions' }[] = [];
  for (let i = 0; i < ordered.length; i++) {
    const page = pages[i];
    if (page && page.deletedAt === undefined) out.push({ id: page._id, title: page.title, teamId: page.teamId, via: ordered[i]!.via });
  }
  return out;
}
