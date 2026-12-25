# Backend (Convex)

Code: `backend/`

This document is the contract between the backend and the UI. It describes the tables and rules, every public function with its arguments and return value, error codes, actors, idempotency, the sprint rules, the test data and how to run the backend locally.

## Layout

| Location | Contents |
|---|---|
| `convex/schema.ts` | Data model (authoritative) |
| `convex/ops/*.ts` | Shared operations `(ctx, actor, args) => result`. UI mutations and MCP call the same functions; only the identity check in front of them differs. Not Convex functions themselves. |
| `convex/<module>.ts` | Public API (only through `ownerQuery`, `ownerMutation`, `ownerWriteMutation`, `ownerAction`) and internal functions |
| `convex/lib/*.ts` | Helpers: auth, errors, value equality, rank, counters, idempotency, test switches, identifiers, calendar days, logo validation, keys |
| `convex/shared/constants.ts` | Constants shared by backend, core and UI (also run in the browser) |
| `convex/crons.ts` | Scheduled jobs |
| `convex/http.ts` | HTTP endpoints `/mcp`, `/github`, `/logo/<id>`, `/img/<token>`, `/health` ([below](#http-endpoints-convexhttpts)) |
| `convex/profile.ts`, `convex/ops/profile.ts` | The owner's profile: display name and profile picture ([below](#profile)) |
| `convex/instance.ts`, `convex/ops/instance.ts` | Instance settings: the time zone ([below](#instance-time-zone)) |
| `convex/models.ts`, `convex/ops/models.ts`, `convex/lib/modelsCatalog.ts`, `convex/shared/models.ts` | Desired model per issue: the models.dev catalog (daily sync), the enabled models, the rules for a choice and the resolution order ([below](#models-desired-model-per-issue)) |
| `convex/files.ts`, `convex/ops/files.ts`, `convex/lib/image.ts` | Images in descriptions and comments: validated upload, references, cleanup ([below](#files-images)) |
| `convex/wiki.ts`, `convex/ops/wiki.ts`, `convex/lib/wikiText.ts` | Knowledge base: pages per team as a tree, text with revisions, sources, topics, search, trash ([below](#wiki-knowledge-base)) |
| `convex/decisions.ts`, `convex/ops/decisions.ts`, `convex/testing.ts`, `convex/ops/testing.ts`, `convex/shared/review.ts` | Per-team acceptance areas (SELF-117): independent `decisions` and `testing` toggles (`ops/teams.ts`), open decisions with options/Markdown/fileRefs, and structured `testSteps`/`testingNotes` + verdicts (`approve`, `requestRework`) on `in_review` issues |
| `convex/lib/search.ts` | Search terms, "contains all words" matching and snippets for `issues.search` and `wiki.search` |
| `convex/mcp.ts`, `convex/ops/mcp.ts`, `convex/lib/mcp/*` | MCP: read tools as a query (after a counting mutation), write tools as one mutation, tools mapped onto the shared operations ([`mcp.md`](mcp.md)) |
| `convex/github.ts`, `convex/ops/github.ts` | GitHub webhook: one delivery per transaction |
| `convex/githubPr.ts`, `convex/ops/githubPr.ts`, `convex/lib/githubApi.ts`, `convex/lib/githubMedia.ts`, `convex/shared/pullRequests.ts` | Pull requests in Selfbound: fetching via the GitHub API, view, actions, media proxy, webhooks in all repos ([below](#githubpr-pull-requests-in-selfbound)) |
| `convex/importer.ts`, `convex/ops/import.ts` | Linear import: staging → tables ([`import.md`](import.md)) |
| `convex/opsStatus.ts` | Reports for the ops page (backup) |
| `convex/dataExport.ts`, `convex/shared/export.ts` | Data export for the owner ([below](#data-export)): which tables, what is left out, pages for the app |
| `convex/migrations.ts` | One-off data migrations (internal, safe to rerun), e.g. `workflowBackfill`/`workflowVerify` ([statuses](#statuses-per-team)), `inboxBackfill` ([inbox](#inbox)) |
| `convex/inbox.ts`, `convex/ops/inbox.ts`, `convex/ops/inboxChanges.ts` | Inbox entries: list, read, remove, undo, cleanup (`inbox.ts`); what makes an entry and how changes are grouped (`inboxChanges.ts`, called from `record`) ([below](#inbox)) |
| `convex/shared/workflow.ts`, `convex/lib/workflow.ts` | Statuses per team: types, ordering, status kind, strict order (also run in the browser); loading, creating and resolving in the backend |
| `data/generate.ts` | Deterministic test data generator |
| `scripts/seed.ts` | Loads test data into a local backend |
| `test/*.test.ts` | Vitest with `convex-test` |
| `test/integration/*.mjs` | Integration tests against a fresh local backend (`test:integration`) |

## Tables

`issues` stays lean (measured at about 475 bytes per issue) because the client subscribes to all issues in buckets of 64. Everything large lives in separate tables.

| Table | Contents | Key indexes |
|---|---|---|
| `teams` | `key`, `previousKeys?` (keys before a rename, oldest first, reserved for this team), name, `hue`, `dormant`, `order`, `logoId`/`logoDarkId` (storage), `logoType`, `workflow?` (`strict`, `exceptions`, `defaultStateId`), `wiki?` (`'on'` = knowledge base next to the issues, `'only'` = knowledge base only; missing = none), `defaultModel?` (model choice for issues that set none, [models](#models-desired-model-per-issue)), `roadmap?` (`on`, `categoryGroupId?`, `stages?` = `[{ stateId, stage }]`, `title?`, `subtitle?`, `accent?` `#rrggbb`; [roadmap](#roadmap)), `decisions?` (`true` = Decisions area enabled), `testing?` (`true` = Testing protocol enabled; off on `wiki: 'only'` teams) | `by_key` |
| `workflowStates` | A team's statuses: name, `type` (triage, backlog, unstarted, started, completed, canceled), `position` (within the type), `color?`, `description?`, `isDuplicate?`, `legacyKey?` (old key of the default statuses), `archivedAt?` | `by_team` |
| `projects` | Belongs to exactly one team. Name, `state`, `order`; for the roadmap `description?` (goal), `readyWhen?`, `period?` (`2027-Q1` or `2027-03`), `hue?` | `by_team` |
| `labelGroups` | Name, `exclusive` (single choice), `hue`, optional `teamId` | |
| `labels` | Name, `hue`, optional `groupId`, optional `teamId` (missing = workspace label), `archived`, `order?` (position within the group; missing = after the ordered ones, by name) | |
| `counters` | `seq`, `team:<teamId>`, `sprint`: the last value handed out for each | `by_name` |
| `issues` | `seq`, `bucket`, `teamId`, `number`, title, `stateId` (team status), `status` (status kind, derived), priority, `labelIds`, project, estimate, `dueDate`, `snoozedUntil` (snooze), `parentId`, `sprintId`, `model?` (`{ provider, modelId, effort?, speed? }`, [models](#models-desired-model-per-issue)), `public?` (stored only as `true`; [roadmap](#roadmap)), `rank`, `createdBy`, `reviewedAt` and `readAt` (legacy inbox markers, see `inboxEntries`), timestamps, `deletedAt`, `recurrenceId` | `by_bucket`, `by_seq`, `by_team_number`, `by_status`, `by_state`, `by_sprint`, `by_due`, `by_snoozed`, `by_completed`, `by_status_due`, `by_status_completed`, `by_parent`, `by_rank`, `by_updated`, `by_deleted`, `by_team_priority`, `by_project`, search `search_title` |
| `publicCards` | Public card of an issue for the roadmap: `issueId`, `teamId` (follows a team move), `title?`, `summary?`, `image?` (token of a `files` image, referenced through `fileRefs` with owner = row id), `updatedAt`, `updatedBy`. At most one per issue; only `ops/roadmap.ts` writes it | `by_issue`, `by_team` |
| `issueTests` | Structured testing protocol of an issue (SELF-117): `issueId`, `teamId` (follows a team move), `steps[]` (`{ id, text, done }`), `notes?` (Markdown, images referenced via `fileRefs`), `updatedAt`, `updatedBy`. Separate from `issues` so buckets stay lean | `by_issue`, `by_team` |
| `decisions` | Per-team decisions (SELF-117): `teamId`, `projectId?`, `issueId?` (unlinked on issue purge), `title`, `context?` (Markdown, images via `fileRefs`), `options[]` (`{ id, label, description?, recommended? }`), `status` (`open`/`decided`/`dismissed`), `chosenOptionId?`, `customAnswer?`, `note?`, `decidedAt?`, `decidedBy?`, `createdBy`, `createdAt`, `updatedAt` | `by_team`, `by_team_status`, `by_issue`, `by_project` |
| `identifierAliases` | Old identifier (upper case, "ACME-106") → issue, written by team moves and the import. A renamed team key needs no rows: `teams.previousKeys` | `by_key`, `by_issue` |
| `issueBodies` | Markdown, `version`, `updatedAt`, `updatedBy` | `by_issue` |
| `bodySearch` | Search text of the description: the first 8000 characters (`BODY_SEARCH_CHARS`). Written only through `ops/bodies.ts`, together with `issueBodies` | `by_issue`, search `search_text` |
| `bodyRevisions` | Earlier versions of a description with full text: overwritten by the import (`import_overwrite`) or a Linear version not applied because of a conflict (`import_conflict`), `version`, `at`, `actor`, `runId` | `by_issue` |
| `comments` | `body`, `author`, `createdAt`, `editedAt`, `deletedAt` (soft delete) | `by_issue`, search `search_comment` |
| `relations` | `fromId`, `toId`, `type` (blocks: from blocks to; duplicate: from is a duplicate of to; related) | `by_from`, `by_to`, `by_from_to` |
| `history` | One row per change: `field`, `from`, `to`, `actor`, `at`, `requestId` | `by_issue` |
| `inboxEntries` | The owner's inbox: `issueId`, `kind` (`created` \| `changed` \| `snoozed`), `actor` (latest), `changes` (latest change per field: `field`, `actor`, `at`, `value?`, `from?`), `createdAt`, `updatedAt`, `readAt?`, `removedAt?`. At most one open entry (no `removedAt`) per issue | `by_issue` (`issueId`, `removedAt`), `by_removed` (`removedAt`, `updatedAt`) |
| `sprints` | `number`, name, goal, `startDate`/`endDate` (calendar days), `state`, `capacity`, `source` (`selfbound`/`linear`; the old value `xlr8` is still accepted and counts as `selfbound`), `startedAt`, `closedAt`, `retro` | `by_state`, `by_number`, `by_source_state_closed` |
| `sprintItems` | Sprint, issue, `kind` (planned/late/imported), `carriedFrom`, `addedAt`, `addedBy`, `removedAt`, `outcome`, `points` (estimate at close) | `by_sprint`, `by_issue` |
| `agents` | Name, `keyHash` (SHA-256 hex), `keyPrefix` (both only for keys), `connector` (`{ app, clientId }` for connectors), `revokedAt`, `revokedReason`, `lastUsedAt` | `by_hash` |
| `oauthClients`, `oauthRequests`, `oauthTokens` | OAuth for connectors: registered clients, authorization requests until the code is redeemed, access and refresh tokens (hashes only). See [`mcp.md`](mcp.md#oauth-for-connectors) | `by_client`, `by_approved_created`; `by_public`, `by_code`, `by_client_status`, `by_expires`; `by_hash`, `by_agent`, `by_expires` |
| `rateWindows` | Counter per agent and window (`m:<minute>`, `d:<day>`) | `by_agent_window` |
| `requests` | Idempotency: `owner`, `requestId`, `argsHash`, `operation`, `result` | `by_owner_request`, `by_created` |
| `pullRequests`, `issuePullRequests`, `githubDeliveries` | GitHub. `pullRequests.headSha`: last known head commit | `pullRequests.by_repo_number`, `by_repo_head`, `by_state_updated` (pull requests page) |
| `pullRequestDetails`, `pullRequestItems`, `githubCheckRuns`, `pullRequestStatus` | Pull requests in Selfbound ([below](#githubpr-pull-requests-in-selfbound)) | `by_pr`, `by_media_key`; `by_pr_created`, `by_pr_key`; `by_repo_sha`, `by_check`, `by_received`; `by_pr` |
| `recurrences`, `recurrenceRuns` | Recurring issues, one run per due date | `by_next`, `by_recurrence_date` |
| `linearLinks`, `importStaging`, `importRuns`, `importConflicts` | Import. `linearLinks.base`: the last imported Linear values of an issue (three-way merge), `purgedAt`: permanently deleted in Selfbound. `importRuns.phase`/`cursor`/`maxNumbers`/`heartbeatAt`: progress of the run | `by_kind_linear`, `by_local`, `importRuns.by_status` |
| `files` | Uploaded images: `token` (access protection, appears in the Markdown), `storageId`, validated `contentType`, `size`, `createdAt`, `uploadedBy`, `deleteAfter` (deletion time once unreferenced) | `by_token`, `by_delete_after` |
| `embeds` | Cache for embed cards (video, post): `key` (`<provider>:<id>`), `provider` (`youtube`, `x`), `status` (`ok`, `unavailable`), `fetchedAt`, `incomplete?`, `title?`, `author?`, `handle?`, `authorUrl?`, `text?`, `createdAt?`, `media[]` (`slot`, `kind` = `thumb`, `storageId`, `contentType`, size; so far only a video's thumbnail). Only through `ops/embeds.ts` | `by_key`, `by_fetched` |
| `fileRefs` | Image references: one row per text (`owner` = ID of a description, comment, earlier revision or recurrence) and token. Only through `ops/files.ts` | `by_owner`, `by_token` |
| `articles` | Knowledge page: `teamId`, `parentId?` (tree), `projectId?` (project docs), title, `rank` (among siblings), `topicIds`, `createdAt`/`createdBy`, `updatedAt`/`updatedBy` (text changes at most once per minute), `deletedAt?` | `by_team_deleted`, `by_team_parent` (`teamId`, `parentId`, `rank`), `by_project`, `by_updated`, `by_deleted`, search `search_title` (filter `teamId`) |
| `articleBodies` | Text of a page: Markdown (at most 200,000 characters), `version`, `updatedAt` (exact), `updatedBy`, `revisionCount` | `by_article`, `by_updated` |
| `articleSearch` | Search text of a page in chunks of about 4000 characters (`lib/wikiText.ts`), without URLs and image tokens; only changed chunks are rewritten | `by_article` (`articleId`, `n`), search `search_text` (filter `teamId`) |
| `articleRevisions` | Earlier revisions: title, Markdown, `version`, `at` and `actor` of the old text, `savedAt` | `by_article` (`articleId`, `savedAt`) |
| `articleSources` | Sources: `url?`, `title?` (at least one of them), `author?`, `publishedAt?` (YYYY, YYYY-MM, YYYY-MM-DD), `accessedAt` (day), `note?`, `order` | `by_article` (`articleId`, `order`) |
| `wikiTopics` | Topics per team: name (unique within the team, case-insensitive), `hue`, `archived?` | `by_team` |
| `articleLinks` | Links that involve a knowledge page (`ops/links.ts`): from descriptions and comments to pages, from pages to pages and issues. `from` (ID of the text document), `fromKind` (`article`, `body`, `comment`), `fromArticleId?`/`fromIssueId?`, `toArticleId?`/`toIssueId?` | `by_from`, `by_from_issue`, `by_to_article`, `by_to_issue` |
| `articleTombstones` | Permanently deleted pages: `articleId` (text), `teamId`, `purgedAt` (for a later sync) | `by_purged` |
| `opsStatus` | Operational state: `backup`, `auditSprints`, `seed` | `by_key` |
| `settings` | Test switches (`rejectWrites`) | `by_key` |
| `profile` | The owner's profile, one row: `name?`, `avatarToken?` (token of an image in `files`), `updatedAt`. A missing row or field means "not set"; no migration was needed | |
| `models` | The models.dev catalog in slim form, one row per model: `provider`, `providerName`, `modelId`, `name`, `family?`, `efforts?`, `modes?` (speeds besides standard), `context?`, `output?`, `releaseDate?`, `enabled?` (the owner's choice; the sync never writes it), `removedAt?` (left the catalog; the row stays), `updatedAt` | `by_provider_model`, `by_enabled`, search `search_name` (filter `provider`) |
| `modelLogos` | Provider logos from models.dev: `provider`, `storageId?` (missing = none, or it failed the check), `etag?`, `checkedAt` | `by_provider`, `by_storage` |
| `modelProviders` | Catalog providers: `provider`, `name`, `count` (models), `hash` (SHA-256 of the slim form at the last sync), `removedAt?` | `by_provider` |
| `instanceSettings` | Instance settings, one row: `timeZone?` (IANA name), `priorityLimits?` (`{ urgent, high }`, each `{ max, hard }` with `max` a number or `null` = no limit, [below](#priority-limits)), `updatedAt`. No row or no `timeZone` = Europe/Berlin (`DEFAULT_TIME_ZONE`), which is what every instance did before the setting existed; no `priorityLimits` = 1 Urgent and 3 High, warning only. |

**Index notes:**

- `issues.by_team_priority` (`teamId`, `priority`, `status`): the [priority limits](#priority-limits) count a team's open Urgent/High issues without scanning the team.
- `identifierAliases.by_issue`: finds an issue's aliases when it is permanently deleted.
- `issues.by_project` (`projectId`, `status`): MCP `list_issues` with a project filter without a scan.
- `issues.by_status_due` (`status`, `dueDate`) and `issues.by_status_completed` (`status`, `completedAt`): MCP "due/overdue" reads only open statuses, "done today" only `done`.
- `sprints.by_source_state_closed` (`source`, `state`, `closedAt`): the most recently closed sprints per source (`meta.get`, capacity). `source` comes first so that Selfbound sprints and imported Linear cycles can be queried separately.
- `issues.by_snoozed` (`snoozedUntil`): the morning job finds the issues whose snooze has ended (`gt('')` skips the many issues without one); MCP `list_issues` with `snoozed: true` reads only these.
- `bodySearch` instead of a search index on `issueBodies`: a search hit reads the whole document, so the search text is kept separate and capped at 8000 characters.
- `importRuns.by_status`: finds running imports (only one at a time; detects stuck runs).
- `issues.by_state` (`stateId`): the issues of a status (archive with move, migration checks).

### Invariants

1. **Buckets:** `bucket = floor(seq / 64)`. An issue never changes its bucket. Deleted issues stay in their bucket with `deletedAt` until the trash is emptied.
2. **Identifier** = `team.key + '-' + number`, not stored. `number` is sequential per team, `seq` is sequential globally. Both are assigned in the same transaction that creates the issue. Convex retries conflicting transactions, so no number is handed out twice.
3. **`updatedAt`** changes on EVERY change to the issue document, including description, comment, relation, rank, sprint and reviewed. The client detects changes through it. Only exception: data migrations (`migrations.ts`) that store the same information in a new form.
4. **History:** every change writes `history`, with the actor taken from the verified identity. A new issue has exactly one row `field: 'created'`, even if it is added to a sprint right away.
5. **Sprint:** for every sprint S that is **not closed**: `issue.sprintId === S` if and only if there is exactly one `sprintItems` entry for (S, issue) without `removedAt`. **Closed sprints are frozen:** nothing changes or deletes their entries any more (no moving, no detaching, not even permanently deleting the issue). Every entry without `removedAt` has an `outcome`, and if `issue.sprintId` still points to the closed sprint, such an entry exists there. Not the other way round: a reopened issue may have been carried over or detached, and a permanently deleted one is missing (the entry then points to an `issueId` with no issue). Exception: entries of imported Linear cycles are reconciled by the import. Only `ops/sprints.ts` writes `sprintId` and entries. At most one sprint is `active`. Checked in the tests after every operation and nightly by a cron.
6. **Team key** matches `TEAM_KEY_RE` (2–6 characters, upper-case letters and digits, starting with a letter) and is unique, counting the old keys of all teams (`teams.previousKeys`). Renaming the key of a team that has had issues (team counter above zero; owner only) appends the old key to `previousKeys`; the team may take one of its own old keys back, which removes it from the list. Issues, pages and links store IDs, so a rename writes only the team document. Identifiers with an old key resolve exactly like `<current key>-<number>`, including the aliases of issues moved out under any of the team's keys (`lib/identifiers.ts` `resolveIssue`).
7. **Labels:** at most one label per issue from each group with `exclusive: true`. Team labels only on issues of that team. Archived labels cannot be **newly** assigned; labels already on the issue stay allowed during any other label change, and `issues.revert` may bring back what the last label change removed (undo).
8. **Project** belongs to the issue's team. **Parent** exists, is not in the trash, and no cycle is created.
9. **Status:** `issue.stateId` belongs to the issue's team, and `issue.status === statusOfState(state)`. Only `ops/issues.ts` (create, `applyPatch`), `ops/move.ts`, the import, the seed and the migration write both fields. Checked by `migrations.workflowVerify`.
10. **Priority belongs to open work:** when an issue moves into a status of kind `done`, `canceled` or `duplicate`, `applyPatch` sets the priority to 0, even if the same patch sends a different one. This applies to every path through `applyPatch` (UI, bulk edit, undo/redo, MCP, GitHub merge, sprint close with "cancel", "duplicate of", moving issues when a status is archived) and to creating an issue in a final status (`createIssues`; `ops/workflow.ts` also applies it to issues in the trash). History: a separate `priority` row (old → 0) with the same actor, `requestId` and timestamp as the status row; on create only the `created` row. Reopening does not change the priority. The UI puts the priority into the same undo step (`before`/`after`), so Ctrl Z restores both; `issues.revert` itself only knows fields and restores nothing on its own. Not affected: the Linear import and moving to another team (the status kind stays the same).
11. **Knowledge base:** pages exist only in teams with `wiki`. The parent page belongs to the same team, is not in the trash, no cycle is created, at most 20 levels. Project and topics belong to the page's team; archived topics cannot be newly assigned. Only `ops/wiki.ts` writes text, search text, revisions and image references. A delete gives all pages of the subtree the same `deletedAt` (unique per team); restore brings back exactly those pages. `teams.wiki` can only be turned off while no page exists outside the trash. **Knowledge only** (`wiki: 'only'`): the team gets no new issues (`createIssuesCore`, so also MCP, recurrences and sharing), no issues can be moved into it (`ops/move.ts`) and no recurrences can be created (`assertIssuesAllowed` in `ops/validate.ts`). Switching to "knowledge only" requires no open issues (triage through in review, counted via `by_team_priority`) and no active recurrences; completed issues stay. Switching back to `'on'` always works.
12. **Snooze:** `snoozedUntil` (calendar day) hides an open issue from the owner's lists until that day; it is a plain field, so the calendar feed or other readers only need this one value. It is set only through `applyPatch` (UI, bulk edit, undo, MCP `update_issue`), never earlier than the day after today in the instance time zone, and only on open issues (not done, canceled or duplicate). When an issue moves into such a status, `applyPatch` clears the snooze with its own `snoozedUntil` history row (same actor, `requestId` and timestamp as the status row, like the priority in rule 10), even if the same patch sets a day. Undo may put back a day that has passed (the next morning job returns the issue). The morning job (`returnSnoozed` in `ops/notify.ts`, called from `push.morning`) clears the field for every issue with `snoozedUntil <= today`, also for days it missed, and bumps `updatedAt` so clients see it, and opens an inbox `snoozed` entry (rule 13). Open issues also lose their `reviewedAt` and `readAt`, so they are back in the inbox as unread (history `snoozedUntil` and `unreviewed`, actor `system`), and one push per issue is recorded (bundled). Closed and deleted issues only lose the snooze. The due summary does not list snoozed issues. Existing data needs no migration: a missing field means not snoozed.
13. **Inbox:** an issue has at most one open `inboxEntries` row. Every history row with an agent as actor adds to it or opens one (`record` → `noteChange`, except `created`, `rank`, `deleted`, `reviewed`, `unreviewed`); creating an issue as an agent, or sharing it into the inbox, opens a `created` entry; the morning job that returns a snoozed issue opens (or refreshes) a `snoozed` entry. Entries never change the issue document. Permanently deleting an issue deletes its entries.

## Actors

`actor = { kind: 'owner' | 'agent' | 'github' | 'import' | 'system', agentId? }`. `'owner'` is the instance owner. Rows written before 2026-10-15 store the old kind `'steven'` (`legacy-xlr8`): the schema accepts both, every owner check goes through `isOwnerKind` (true for both), new writes use `'owner'`, and `legacyNames:step` rewrites the old rows (see [Moving from the XLR8 names](../operations.md#moving-from-the-xlr8-names)). The actor always comes from the verified identity, never as an argument from the client:

- UI: `requireOwner` checks the token (Convex) and the allowlist `SELFBOUND_OWNER_IDS` (`tokenIdentifier`, comma-separated) → `owner`. Tokens from the local test sign-in (issuer `https://dev.selfbound.local`) are only accepted when `CONVEX_CLOUD_URL` (set by Convex in every function) points to `127.0.0.1` or `localhost`; otherwise `access_denied`, even if `SELFBOUND_DEV_JWKS` is set by mistake.
- MCP: agent key → `{ kind: 'agent', agentId }` (checked in the HTTP action and again in the mutation). MCP output shows the owner under the name from the profile ([below](#profile)); without one, `SELFBOUND_OWNER_NAME`, else "Owner".
- Crons: `system`. GitHub webhook: `github`. Import: `import`.

**Environment variables with the old prefix.** `lib/legacyEnv.ts` (`envVar('OWNER_IDS')`) reads `SELFBOUND_<NAME>` first and falls back to `XLR8_<NAME>` (`legacy-xlr8`), with one `console.warn` per variable and process (never the value). All backend code reads its settings through it. The fallbacks, the old actor kind, the old sprint source, the `xlr8_…` token prefixes and the `xlr8` OAuth scope are removed in a follow-up once the instance has migrated; see [Moving from the XLR8 names](../operations.md#moving-from-the-xlr8-names).

Permissions that depend on the actor:

| What | Who |
|---|---|
| Create, change, reorder teams | owner, `import` (renaming the key of a team with issues: owner only) |
| Set and remove logos | owner only |
| Create and revoke agent keys | owner only |
| Edit and remove comments | owner for all, otherwise only the author |
| Delete and restore knowledge pages | owner only (all actors may create and edit) |
| Inbox entries | Agents that create an issue or change an existing one open an entry or add to the open one ([below](#inbox)); the owner's own changes never do. The owner removes (`issues.markReviewed`), reads (`issues.markRead`) and restores (`issues.markUnreviewed`) them. These only touch the entry: no status, no `updatedAt`, reading writes no history |

## Errors

Business errors arrive as `ConvexError` with `data = { code, message, …extra }`. `message` is plain English text for display.

| Code | Meaning | Extra fields |
|---|---|---|
| `access_denied` | Not signed in, not on the allowlist, missing permission, seed or test switches disabled | |
| `not_found` | Document does not exist | e.g. `issueId`, `labelId` |
| `conflict` | Compare-and-set failed, description out of date, a sprint is already active | `expect`: `issueId`, `identifier`, `field`, `expected`, `actual`; description: `issueId`, `version`, `updatedAt`, `updatedBy`; knowledge page: `articleId`, `version`, `updatedAt`, `updatedBy`; sprint: `activeSprintId` |
| `invalid` | Invalid input or rule violation | e.g. `missing` (missing sprint decisions) |
| `invalid_transition` | Status change not allowed under strict order | `identifier`, `from` (name, `null` = new issue), `to`, `allowed` (names of the allowed targets) |
| `rejected` | Test switch "server rejects" is on | |
| `rate_limited` | Agent above 120/minute or 5000/day | `retryAfterMs` |
| `priority_limit` | A hard [priority limit](#priority-limits) is full; the whole call is rejected | `teamId`, `team` (key), `priority` (1 or 2), `limit`, `open`, `issues` (up to 3 identifiers of the open ones, newest first) |

**`budget_warning` is not an error:** `issues.create` and `issues.update` return `warnings: [{ code: 'budget_warning', teamId, priority, open, budget, message }]` when a team ends up above a soft [priority limit](#priority-limits) (`budget` = the configured `max`). The change is saved anyway.

## Idempotency

All write functions for issues, comments, relations and sprint contents take an optional `requestId` (1–200 characters; MCP clients should always send one, see [`mcp.md`](mcp.md)). In the same transaction as the change:

- (actor, `requestId`) not seen yet → run, store the result.
- Seen, same operation and same argument hash → return the stored result; nothing happens again.
- Seen, different arguments or a different operation → `invalid` "requestId reused with different arguments".

If the operation fails, nothing is stored and a retry runs it again. Each actor has its own namespace (owner, agent ID …). A cron deletes entries older than 30 days. The `requestId` is also recorded in the history.

## Test switches

Only effective with `SELFBOUND_TEST_SWITCHES=1` (local only). `admin.setRejectWrites({ value })` toggles "server rejects": every UI change then throws `rejected`, including key and logo actions. `meta.get().rejectWrites` shows the state. Without the variable the switch can neither be set (`access_denied`) nor take effect. `embeds.seedForTest` (action) puts an embed card with base64 PNGs into the cache so end-to-end tests need no network; without the variable it answers `access_denied`.

## Public functions

All require sign-in (exception: `health.status`). A test calls every exported public function of every module without an identity and with a foreign identity and expects `access_denied`. Write mutations also check the test switch. Types: `Id<'issues'>` etc. from `@selfbound/backend/dataModel`, function references from `@selfbound/backend/api`. `day` = calendar day `"YYYY-MM-DD"`. For optional fields in a patch, `null` means "clear".

### health

| Function | Arguments | Returns |
|---|---|---|
| `health.status` (query, no sign-in) | – | `{ ok, local, devAuth, devAuthConfigured, clerk, testSwitches }`: `local` = local deployment (`CONVEX_CLOUD_URL`), `devAuth` = local test sign-in configured **and** effective (local only), `devAuthConfigured` = `SELFBOUND_DEV_JWKS` set. `devAuth` must be `false` before a production deploy ([`operations.md`](../operations.md)) |
| `health.whoami` (query) | – | actor `{ kind: 'owner' }` |

### meta

| Function | Arguments | Returns |
|---|---|---|
| `meta.get` (query) | – | `{ teams: (Team & { logoUrl, logoDarkUrl })[]` by `order`, `workflowStates` (all statuses of all teams, archived ones included), `projects` by `order`, `labelGroups`, `labels`, `sprints` (all sprints not closed + the last 6 closed ones by close time, Selfbound sprints first; imported Linear cycles only fill up while there are fewer than 6 Selfbound sprints; descending by number), `rejectWrites`, `owner: { name, avatarUrl }` (the profile, `null` = not set; `avatarUrl` = `<site>/img/<token>`), `timeZone`, `priorityLimits` (always complete, defaults filled in; [below](#priority-limits)), `models` (the enabled models as `ModelInfo`, by provider name, newest first; not the catalog) }`. Deliberately without counters. `logoUrl`/`logoDarkUrl` = `<site>/logo/<storageId>` (dedicated endpoint with a strict CSP, not the storage URL), still displayed via `<img>`. |
| `meta.counter` (query) | – | `{ maxSeq }` (−1 without issues). The buckets `0 … floor(maxSeq/64)` follow from it. |

### issues

| Function | Arguments | Returns |
|---|---|---|
| `issues.bucket` (query) | `{ bucket }` | Issue documents of the bucket (up to 64), **including deleted ones** (`deletedAt`); the client filters |
| `issues.detail` (query) | `{ id }` | `null` or `{ id, identifier, body: { markdown, version, updatedAt, updatedBy }, comments` (the **newest 100** not removed, at most about 1 million characters, in chronological order)`, commentsHasMore` (older ones exist: `comments.page`)`, relations: [{ id, type, direction: 'out'|'in', createdAt, other: { id, identifier, title, status, teamId, deleted } }], pullRequests: [PR & { via, closes }], history` (newest 100 first)`, sprints: [sprintItem & { sprint: { _id, number, name, state } }] }` |
| `issues.revisions` (query) | `{ id }` | earlier descriptions from `bodyRevisions`, newest first, at most 20: `[{ id, markdown` (full text)`, version, reason: 'import_overwrite'|'import_conflict', at, actor }]` |
| `issues.search` (query) | `{ q, limit? ≤ 50 (default 20) }` | `[{ id, identifier, title, status, teamId, match: 'title'|'description'|'comment', snippet? }]`: title hits first, then description, then comment hits; no trash, no duplicates. Descriptions via `bodySearch` (the first 8000 characters) |
| `issues.resolve` (query) | `{ identifier }`: "ACME-106", "acme106", an old identifier (team move, import, or a key the team had before a rename) or an issue ID | `{ id, identifier }` or `null` |
| `issues.create` | `{ issues: NewIssue[1..50], requestId? }` | `{ issues: [{ id, identifier }], warnings }` |
| `issues.update` | `{ ids: Id[1..500], patch: IssuePatch, expect?: IssuePatch[]` (one per issue)`, requestId? }` | `{ updatedAt, changed` (number of changed issues)`, warnings }` |
| `issues.revert` | `{ items: [{ id, patch, expect }][1..500], requestId? }` | `{ updatedAt, changed }` |
| `issues.setDescription` | `{ id, markdown, baseVersion, requestId? }` | `{ version, changed }` |
| `issues.remove` | `{ ids, requestId? }` | `{ removed, deletedAt }` |
| `issues.restore` | `{ ids, requestId? }` | `{ restored }` |
| `issues.markReviewed` | `{ ids, requestId? }` (issue IDs) | `{ reviewed }`: remove the open entries from the inbox (issues without one don't count), history `reviewed`, issue unchanged |
| `issues.markUnreviewed` | `{ ids, requestId? }` | `{ unreviewed }`: undo of the above, the entry removed last comes back (not if a newer one is open) |
| `issues.markRead` | `{ ids, read, requestId? }` | `{ changed }`: mark the open entry read or unread (`readAt`), no history |
| `issues.reorder` | `{ id, beforeId?, afterId?, requestId? }`: at least one neighbour | `{ rank }` |
| `issues.moveTeam` | `{ ids, teamId, requestId? }` (used by the UI, e.g. triage "accept into …"; MCP: `move_issues`) | `{ moved: [{ id, identifier, previous }] }` |

`NewIssue = { teamId, title, description?, stateId?, status?, priority? = 0, labelIds?, projectId?, estimate?, dueDate?, parentId?, sprintId?, model? }`: without `stateId` and `status`, the team's default status ([below](#statuses-per-team)).

`IssuePatch = { title?, stateId?, status?, priority?, labelIds?, projectId? | null, estimate? | null, dueDate? | null, snoozedUntil? | null, parentId? | null, sprintId? | null, model? | null }`

Rules for changes:

- A field is only written if its value changes (value equality; `labelIds` as a set, order irrelevant). Equal values create no history and don't change `updatedAt`.
- **Compare-and-set:** every value in `expect[i]` must match the current value (`null` = not set), otherwise `conflict` for the whole call. Undo sends `issues.revert` with `expect` = the value it set itself.
- **Status** (`stateId` or status kind `status`, see [Statuses per team](#statuses-per-team)). The status kind sets the timestamps: `in_progress`/`in_review` → `startedAt` (if empty); `done` → `completedAt`; `canceled`/`duplicate` → `canceledAt`; `triage`/`backlog`/`todo` → all three cleared. The history row is `field: 'stateId'` with the old and new status ID (older rows: `field: 'status'` with the old key).
- `snoozedUntil` (`null` = unsnooze): see invariant 12. A day that is not after today (instance time zone) or an issue that is not open → `invalid`; undo is exempt from both checks.
- `sprintId` in the patch is passed on to the sprint operations (rules below).
- **Priority limits:** a change that adds an issue to a team's open Urgent or High issues must fit a hard limit, otherwise `priority_limit` for the whole call ([below](#priority-limits)).
- `model` (`null` = none of its own): checked by `checkModel` ([models](#models-desired-model-per-issue)); stored in normal form (no empty effort, no speed `standard`). History row `model` with both objects; an agent's change reaches the inbox as `provider/modelId?effort=…&speed=…`.
- Issues in the trash cannot be changed (`invalid`), only restored.
- **Description:** `baseVersion` must match the current `version` (new issues: 1), otherwise `conflict` with `{ version, updatedAt, updatedBy }`. Afterwards `version + 1`. Same text: no change. The history only records `{ version }` and a 120-character preview.
- **Rank** (`issues.reorder`): afterwards the order is `before, issue, after`. `beforeId` is the neighbour directly above, `afterId` the one directly below. If one is missing, the server takes the next rank in the index. If the neighbours no longer fit together (stale state), the issue lands directly after `before`. The rank is global across all teams; each view sorts its subset by it. New issues go to the end.
- **Move to another team** (`issues.moveTeam`, `ops/move.ts`): new status in the target team (same default status, otherwise same name, otherwise same status kind; history `stateId`), new number in the target team, the old identifier becomes an alias (`identifierAliases`), seq and bucket stay. A project of another team and team labels of the old team are dropped (history `teamId`, and `projectId`, `labelIds` if affected). Same team: nothing happens; trash: `invalid`.
- **Trash:** `remove` sets `deletedAt` and takes the issue out of a sprint that is not closed (`restore` does not put it back). After 30 days the cron deletes permanently: issue, description (including search text and earlier revisions), image references (the files follow one day later unless another text uses them), comments, relations, entries of sprints not closed, PR links, aliases and history. Sub-issues lose their parent (actor `system`). **Kept:** entries of closed sprints (frozen, with `points`, so capacity doesn't change) and the Linear link, marked with `purgedAt`, so a later import doesn't recreate the issue.
- **Archived labels:** see invariant 7.

### inbox

| Function | Arguments | Result |
|---|---|---|
| `inbox.list` (query) | – | The open entries, newest change first (`updatedAt`), at most 1000 (`INBOX_LIST_MAX`). One subscription per client; the client merges each entry into its issue |

**Entries.** One open entry per issue. Reasons (`kind`): `created` (an agent created the issue, or it was shared into the inbox), `changed` (an agent changed an issue that was not in the inbox) and `snoozed`. `snoozed`: the morning job (`returnSnoozed`) brought a snoozed issue back; it opens an entry, or turns the open one into `snoozed` (unread, first in the list, `changes` emptied: what happened meanwhile is in the history). A snoozed issue is not in the inbox (`inInbox` needs `snoozedUntil` unset), so an entry waits hidden behind the snooze, and agent changes during the snooze join it. Further reasons are one more `kind` value plus the code that opens the entry. A change by an agent to an issue with an open entry joins it whatever the kind: `changes` keeps the latest change per field (at most 16), `actor` and `updatedAt` are those of the latest change, and `readAt` is cleared so the entry is unread again. `value` is what the field became (IDs for references, a 120-character preview for comments, `type:direction:otherId` for relations), missing if the field was cleared; `from` only for labels and team moves. The owner, GitHub, the import and system jobs make no entries. Removing sets `removedAt`; the daily cleanup deletes entries removed more than 90 days ago.

**Idempotent writes.** `record` is the only place that notices changes, so every path with an agent as actor (MCP, the shared operations) is covered, including a retried request: the stored result is returned and nothing is noted twice.

**Migration `inboxBackfill`** (from the old markers on issues, safe to rerun): every issue without `reviewedAt` (trash included, so a restored issue comes back as before) gets one `created` entry with `createdAt` as its time and its `readAt`. Issues are not touched; `reviewedAt`/`readAt` stay in the schema, and `reviewedAt` is still written at creation for issues that do not start in the inbox, which is what lets the migration run before, during or after the deploy. Without `apply: true` it counts only (`missing` = issues that would get an entry, `existing` = issues that already have one; `missing: 0` after the run). With `apply: true` it works in pages of 500 and reschedules itself; issues with any entry (open or removed) are skipped; after the last page a note in `opsStatus` (`inboxBackfill`) makes later runs do nothing, so removed entries never come back (`force: true` ignores the note). How to run it: [`operations.md`](../operations.md#inbox-entries-migration).

### Statuses per team

Each team has its own statuses (`workflowStates`), each with a type: triage, backlog, unstarted (planned), started, completed, canceled. Order: by type, then by `position` within the type (`compareStates`). A new team gets the eight default statuses (Triage, Backlog, Todo, In Progress, In Review, Done, Canceled, Duplicate), each with a `legacyKey`. The names are stored per team; with `SELFBOUND_LOCALE=de` new teams get German names (`defaultStateName` in `shared/workflow.ts`). Statuses are never deleted, only archived.

**Status kind** (`issue.status`): the eight legacy keys, derived from the status (`statusOfState`: `isDuplicate` → `duplicate`, otherwise `legacyKey`, otherwise the key of the type, e.g. "Testing" of type started → `in_progress`). It backs the indexes (`by_status…`, `by_team_priority`, `by_project`), the open/closed sets, sprint close, priority limits, timestamps and the MCP filters. That is why custom statuses change none of these rules.

**Resolving** (`resolveState`): `stateId` must belong to the issue's team and must not be archived. A status kind on its own (e.g. `'done'` from a GitHub merge, `'canceled'` on sprint close, `'duplicate'` for "mark as duplicate", `'todo'` for recurrences, older clients) resolves to the matching status of the team (`stateForStatus`: default status with that key, otherwise a custom status of that kind, otherwise the first status of the type). If the issue is already in a status of that kind, it stays there. New issues without a status: `teams.workflow.defaultStateId`, otherwise the first backlog status; agents (MCP): the triage status.

**Strict order** (`teams.workflow.strict`, rules in `shared/workflow.ts` `allowedTargets`, checked in `lib/workflow.ts` `assertTransition` on create and in `applyPatch`): allowed are the next non-archived status in workflow order, any status of type canceled at any time (Canceled, Duplicate), any backlog or planned status from triage, and the configured `exceptions` (from → to). New issues only in triage, backlog or planned statuses. The rule applies to the owner and `agent` actors; exempt are `github`, `import`, `system`, undo (`issues.revert`; compare-and-set still applies), team moves and moving issues when a status is archived. Violation → `invalid_transition` with the allowed targets. Archived statuses in exceptions don't count; archiving removes them from the list.

**Configuration** (`workflowStates.*`, owner only, `ops/workflow.ts`):

| Function | Arguments | Returns |
|---|---|---|
| `workflowStates.create` | `{ teamId, name, type, color?, description? }`: name unique per team (case-insensitive), at most 30 statuses, at most one triage status; position at the end of the type | `{ stateId }` |
| `workflowStates.update` | `{ stateId, name?, color? \| null, description? \| null }` (colour `#rrggbb`; `null` = colour of the status kind). The type is fixed. | `{ stateId }` |
| `workflowStates.reorder` | `{ teamId, stateIds }`: statuses of one type only; missing ones of the same type go to the end | `{ count }` |
| `workflowStates.archive` | `{ stateId, moveTo? }`: if the status has issues (trash included), `moveTo` is required; they move (history per issue), more than 200 in the background (`archiveRest`). Blocked for the configured default and the last status of the types unstarted, completed, canceled. Exceptions pointing to the status are dropped. | `{ stateId, moved, more }` |
| `workflowStates.restore` | `{ stateId }` | `{ stateId }` |
| `workflowStates.setWorkflow` | `{ teamId, strict?, exceptions?, defaultStateId? \| null }`: default only backlog, planned or started | `{ teamId }` |

**Migrations** (`migrations.ts`, one-off, safe to rerun):
- `priorityClearClosed`: completed, canceled and duplicate issues lose their priority (history row, actor `system`, new `updatedAt`). Without `apply: true` it only counts. How to run it: [`operations.md`](../operations.md#importing-from-linear).
- `workflowBackfill` creates the default statuses for teams without statuses and sets `stateId` on all issues that lack one, matching the status kind. Paged (500 per call, reschedules itself). `status`, `updatedAt` and the history stay unchanged.
- `workflowVerify` (action) checks all issues (status exists, belongs to the team, status kind matches) and returns the counts per team and status, numbers only. `ok: true` = done.
- Only needed for data created before teams had their own statuses: deploy, run `node tooling/cloud.mjs run migrations:workflowBackfill`, wait until no scheduled follow-up pages remain (Convex dashboard → Scheduled Functions), run `migrations:workflowVerify` until it reports `"ok": true`, then deploy the web app.

### comments, relations

| Function | Arguments | Returns |
|---|---|---|
| `comments.page` (query) | `{ issueId, before: Id<'comments'>, limit? ≤ 100 }` | `{ comments, hasMore }`: the non-removed comments **before** `before` (the oldest one already loaded), the newest 100 of those, in chronological order; at most about 1 million characters per page. For loading more after `issues.detail` (`commentsHasMore`); the UI does not use it yet |
| `comments.add` | `{ issueId, body, requestId? }` | `{ commentId }` |
| `comments.edit` | `{ commentId, body, requestId? }` | `{ commentId, changed }` |
| `comments.remove` | `{ commentId, requestId? }` (soft: `deletedAt`) | `{ commentId }` |
| `relations.add` | `{ fromId, toId, type: 'blocks'|'related'|'duplicate', markDuplicate?, requestId? }` | `{ relationId }` |
| `relations.remove` | `{ relationId, requestId? }` | `{ relationId }` |

Relations: no self-reference, no second relation of the same type between the same issues (in either direction). With `duplicate`, `markDuplicate` sets the `from` issue to status `duplicate`. History on both issues. Agents set them with the MCP tools `add_relations` and `remove_relations` ([mcp.md](mcp.md#relations)), which call the same operations without their own idempotency check (`addRelationCore`, `removeRelationCore` in `ops/relations.ts`) and wrap the whole call once.

### sprints

| Function | Arguments | Returns |
|---|---|---|
| `sprints.list` (query) | – | all sprints, newest first |
| `sprints.items` (query) | `{ sprintId }` | `[{ _id, issueId, kind, carriedFrom, addedAt, addedBy, removedAt, outcome }]` (all entries of the sprint, removed ones included; `null` instead of missing) |
| `sprints.capacitySuggestion` (query) | – | `{ capacity: number | null, basis: [{ sprintId, number, name, donePoints }] }` |
| `sprints.create` | `{ name?, goal?, startDate?, endDate?, capacity?, requestId? }` | `{ id, number }` |
| `sprints.update` | `{ sprintId, name?, goal?, startDate?, endDate?, capacity? | null, retro? }` | `{ sprintId }` |
| `sprints.add` | `{ sprintId, issueIds[1..500], requestId? }` | `{ added, kind: 'planned'|'late' }` |
| `sprints.remove` | `{ sprintId, issueIds, requestId? }` | `{ removed }` |
| `sprints.start` | `{ sprintId }` | `{ sprintId, startedAt }` |
| `sprints.close` | `{ sprintId, decisions: [{ issueId, outcome: 'next'|'backlog'|'canceled' }], nextSprintId?, requestId? }` | `{ sprintId, nextSprintId | null, counts: { done, next, backlog, canceled } }` |

**Sprint rules:**

- Sprints span all teams, on purpose (one person, one week, one capacity; [decisions](../decisions.md#one-sprint-for-all-teams)). A new sprint is in state `planning`, by default 14 days from the day after the last open (active or planned) sprint ends, or from the next Monday if there is none or that day has passed (instance time zone), named "Sprint <number>", numbered sequentially.
- **Start:** only `sprints.start` makes a sprint active, and only from `planning`. If one is already running → `conflict`. Without a start there is no running sprint.
- **Adding:** in `planning` → `kind: 'planned'`, in `active` → `'late'` (whether the owner or an agent adds it), `closed` → `invalid`. An issue belongs to at most one sprint that is not closed; moving it closes the old entry (`removedAt`), unless the old sprint is closed: then its entry stays unchanged. Deleted issues cannot be added.
- **Reopened:** an issue that still points to a closed sprint can be detached with `issues.update` `{ sprintId: null }` or put into a new sprint via `sprints.add`. The entry in the closed sprint (`outcome`, `points`) stays as it is in both cases. `sprints.remove` on a closed sprint stays `invalid`.
- **Close:** `sprints.close` only for the active sprint. EVERY open issue (triage … in_review) needs a decision, otherwise `invalid` with `missing: Id[]` and the identifiers in the message. Decisions for issues outside the sprint → `invalid`. Completed issues get `outcome: 'done'`, canceled ones and duplicates `'canceled'`; they stay assigned to the closed sprint (`issue.sprintId` keeps pointing to it).
  - `next` → into `nextSprintId` (must be in `planning`) or a newly created planned sprint, there as `planned` with `carriedFrom`.
  - `backlog` → out of the sprint, status unchanged.
  - `canceled` → out of the sprint, status `canceled`.
  - Nothing is moved automatically.
- **Capacity:** suggestion = average of the completed points of the last 3 closed sprints with `source: 'selfbound'` or the old `'xlr8'` (by `closedAt`), rounded to one decimal. Every entry with `outcome: 'done'` counts with the `points` recorded at close (older entries without `points`: the issue's current estimate). Later changes to the issue (reopened, new estimate, permanently deleted) don't change the value. Imported Linear cycles don't count.
- The client classifies planned/late via `sprints.items`; the issue buckets only carry `sprintId`.

### teams, projects, labels, labelGroups

| Function | Arguments | Returns |
|---|---|---|
| `teams.create` | `{ key, name, hue?, dormant?, wiki?: 'on' \| 'only' }` (key is upper-cased) | `{ teamId, key }` |
| `teams.update` | `{ teamId, key?, name?, hue?, dormant?, wiki?: 'on' \| 'only' \| null, defaultModel?: ModelChoice \| null }` (`key`: free, not an old key of another team; once the team has had issues only by the owner, and the old key goes to `previousKeys`; `'only'` only without open issues and active recurrences, `null` only without pages; `defaultModel` checked like an issue's model) | `{ teamId }` |
| `teams.reorder` | `{ teamIds }` (missing ones go to the end) | `{ count }` |
| `teams.generateLogoUploadUrl` | – | upload URL (string) |
| `teams.setLogo` (action) | `{ teamId, storageId, variant: 'light'|'dark' }` | `{ teamId, contentType }` |
| `teams.removeLogo` | `{ teamId, variant }` | `{ teamId, removed }` |
| `projects.create` | `{ teamId, name, state? = 'active', description?, readyWhen?, period?, hue? }` | `{ projectId }` |
| `projects.update` | `{ projectId, name?, state?, description?, readyWhen?, period?, hue? }` (team cannot be changed; null or `''` clears a roadmap field; `period` is normalized: `2027-q1` → `2027-Q1`, `2027-3` → `2027-03`) | `{ projectId }` |
| `projects.reorder` | `{ teamId, projectIds }` | `{ count }` |
| `labelGroups.create` | `{ name, exclusive, hue?, teamId? }` | `{ groupId }` |
| `labelGroups.update` | `{ groupId, name?, exclusive?, hue? }` | `{ groupId }` |
| `labels.create` | `{ name, hue, groupId?, teamId? }` | `{ labelId }` |
| `labels.update` | `{ labelId, name?, hue?, groupId? | null, archived? }` (a label that changes its group loses its position) | `{ labelId }` |
| `labels.reorder` | `{ labelIds }`: they get positions 0, 1, 2 … (usually one group) | `{ count }` |

**Logo upload:** `generateLogoUploadUrl` → `fetch(url, { method: 'POST', headers: { 'Content-Type': file.type }, body: file })` → `{ storageId }` → `teams.setLogo`. Checks: SVG or PNG, content matches the content type, at most 256 KB, square (PNG: IHDR; SVG: `viewBox` or `width`/`height`). SVG must pass an **allowlist** (`lib/logo.ts`): only shape, text, gradient, mask and filter elements (no `script`, `foreignObject`, `a`, `set`/`animate…`, `iframe` …) and only known presentation attributes (no `on…`). Before the check, namespace prefixes are stripped (`<s:script>` is a `script`), character references are resolved and whitespace and control characters are removed from values (`java&#9;script:`). References (`href`, `xlink:href`, `url()`) only to `#anchor`, for `<image>` also `data:image/png`; CSS without `@import`, escapes and external `url()`. DOCTYPE/ENTITY, CDATA outside `<style>`, processing instructions other than the XML declaration, and malformed files are rejected. Save Inkscape exports with their own namespaces (`inkscape:`, `sodipodi:`) as "plain SVG". Rejected files are deleted. The previous logo is deleted when it is replaced. Logos are always displayed via `<img>`; the URL in `meta.get` points to `GET /logo/<storageId>` (below), not to the storage URL.

### roadmap

Roadmap and progress per team (SELF-113). The page computes both views from the issues in the store; the server adds only the public cards. Rules shared with the UI (stages, defaults, periods, limits) are in `shared/roadmap.ts`.

| Function | Arguments | Returns |
|---|---|---|
| `roadmap.cards` (query) | `{ teamId }` | `[{ issueId, title, summary, image }]` of the team's public cards (`image` = `<site>/img/<token>` or null) |
| `roadmap.setCard` | `{ id, title?, summary?, image?, requestId? }` (null or `''` clears; `image` = token, `/img/` URL or Markdown line of an uploaded image) | `{ changed: ('title' \| 'summary' \| 'image')[] }` |
| `roadmap.updateSettings` | `{ teamId, on?, categoryGroupId? \| null, stages?, title?, subtitle?, accent? }` (`stages` replaces the mapping; the category group must be a workspace group or one of the team) | `{ teamId }` |

- **Public** is an issue field (`issues.update { public }`, through `applyPatch`: history, undo, MCP `expected`). It is stored only as `true`; `false` removes it, and a compare-and-set treats `false` and missing as the same.
- **The card** writes one history row per changed field (`publicTitle`, `publicSummary`, `publicImage`; agents open inbox entries like any change) and bumps the issue's `updatedAt`. A card with nothing left is deleted. The image is a reference like an image in a text, so cleanup keeps it; purging the issue deletes the card and the reference; a team move takes it along.
- **Who:** every actor may write cards, projects, labels and the roadmap settings (agents set roadmaps up through MCP); teams themselves stay owner-only. Knowledge-only teams have no roadmap.
- **Stages:** a status maps to `done`, `testing`, `progress`, `planned`, `tentative` or `hidden`; without its own mapping the type decides (completed → done, started → progress or testing for review/test names, unstarted → planned, backlog → tentative, triage and canceled → hidden).
- `issues.detail` returns the issue's `publicCard` (or null).

### files (images)

| Function | Arguments | Returns |
|---|---|---|
| `files.generateUploadUrl` | – | upload URL (string) |
| `files.register` (action) | `{ storageId }` | `{ url, contentType, size }`: `url` = `<site>/img/<token>` for the Markdown |

**Upload:** `generateUploadUrl` → `fetch(url, { method: 'POST', headers: { 'Content-Type': blob.type }, body })` → `{ storageId }` → `files.register`. Checks: PNG, JPEG, WebP or GIF (detected from the first bytes, never SVG), content matches the declared type, at most 5 MB (`LIMITS.imageMaxBytes`). Rejected files are deleted. Only the owner uploads; the test switch rejects here too. The UI shrinks images in the browser first (longest edge 2560 px, WebP; JPEGs are always re-encoded so that location and device data from the camera metadata don't travel along). Agents upload with the MCP tool `upload_image` ([mcp.md](mcp.md)): an internal action decodes the base64, stores the file and calls the same `registerStoredImage` as `files.register`. They see images as Markdown links `![name](<site>/img/<token>)` in descriptions and comments.

**Access (design decision):** `<img>` sends no auth header, so an authenticated endpoint would only work with cookies or with URLs the app has re-signed on every display. Both cost function calls and make the Markdown useless for agents and the import (expiring links). So: **unguessable URLs.** The token is 32 random bytes (256 bits, generated in the action, not in a mutation); anyone who doesn't know it from a text they are allowed to read can't find the image. Raw storage IDs and unknown tokens return 404. The token does not expire; whoever shares a link shares the image. Deleted images (below) are gone immediately. The app sends no full referrer to other sites (`strict-origin-when-cross-origin`), and images themselves load with `referrerpolicy="no-referrer"`.

**References and cleanup** (`ops/files.ts`): every write path for texts calls `syncFileRefs(ctx, owner, text)`, with `null` on delete: descriptions (`ops/bodies.ts`, so also MCP, import, recurrences), comments (add, edit, remove; import), earlier revisions (import), recurrence templates, permanent deletion of an issue, text and earlier revisions of knowledge pages (`ops/wiki.ts`). The same image in several places stays as long as any text references it. The profile picture counts as a holder too (owner `profile`). Without a reference the file gets `deleteAfter`: 7 days after a fresh upload (drafts only live in the browser), 1 day after removal from the last text (so undo still works). If a reference comes back before then, `deleteAfter` is cleared. The cron `sweep-files` then deletes the file and the entry. Issues in the trash keep their images until permanent deletion.

**Storage:** `ops.status().storage` = `{ files, bytes, images, imageBytes, orphaned, capped }` (all files in Convex storage, logos included; counted up to 8000 per table, `capped` beyond that). Convex free plan: 1 GB storage, 1 GB data transfer per month.

### profile

The owner's display name and picture. Read through `meta.get` (`owner`), so there is no extra subscription and the cache holds it. **Stored in Convex, not taken from Clerk** (design decision): MCP output and the history are built in the backend, where Clerk's data is not available; the local sign-in and the tests have no Clerk; the value is then the same on every device and offline from the cache. Clerk stays the sign-in.

| Function | Arguments | Returns |
|---|---|---|
| `profile.setName` | `{ name: string \| null }` | `{ name }`: trimmed, whitespace collapsed, at most 60 characters (`LIMITS.profileNameMax`), no control characters; empty or `null` clears it |
| `profile.setAvatar` | `{ token }`: the token from the URL that `files.register` returned | `{ avatarUrl }`: PNG, JPEG or WebP (no GIF, no SVG), at most 256 KB (`LIMITS.avatarMaxBytes`) |
| `profile.removeAvatar` | – | `{ avatarUrl: null }` |

**Picture:** upload as for [images](#files-images) (`files.generateUploadUrl` → POST → `files.register`), then `profile.setAvatar`. The UI crops in the browser to a 256 × 256 square (WebP, so camera metadata is gone); the circle is drawn by CSS. The profile references the image under the owner id `profile` in `fileRefs` (`syncFileRefs`), so a replaced or removed picture loses its reference and the cron `sweep-files` deletes it after the usual one-day grace period. Served via `GET /img/<token>` like any image.

**Names in the UI and MCP:** the store puts the name into `store.agents` under `OWNER_KIND`, so `actorName` shows it instead of "You" everywhere (history, comments, inbox text, version labels). MCP (`Lookup.actorName`) uses the profile name, then `SELFBOUND_OWNER_NAME`, then "Owner". Agents keep `"<name> (agent)"`. Old rows keep the actor kind `steven` until the data migration has run; it is treated like `owner`.

### Instance time zone

Where a calendar day begins is a setting of the instance, stored in `instanceSettings` (one row), so crons and MCP know it without a browser. `ops/instance.ts` has the readers (`timeZoneOf`, `todayOf`, `storedTimeZone`) and `lib/dates.ts` the zone-aware helpers on top of `Intl.DateTimeFormat` (`dayInZone`, `hourInZone`, `zoneOffsetMinutes`, `dayStartInZone`, `canonicalTimeZone`); the day arithmetic (`addDays`, `nextWeekday` …) works on plain `YYYY-MM-DD` strings and needs no zone. Stored days stay strings and timestamps stay UTC milliseconds, so **changing the zone converts nothing**: it only moves the boundary from then on.

| Function | Arguments | Returns |
|---|---|---|
| `instance.setTimeZone` | `{ timeZone: string, ifUnset?: boolean }` | `{ timeZone }`: only the owner. An IANA name the runtime knows (`Intl`), otherwise `invalid`; the case is fixed ("europe/berlin" → "Europe/Berlin"), aliases such as `Asia/Kolkata` keep their spelling. With `ifUnset` a stored zone is never overwritten (the store sends the browser's zone once at the first sign-in, also from a stale cache). |
| `instance.timeZone` (internal query) | – | the zone in effect; the MCP endpoint (an HTTP action) computes `today` with it |

`meta.get` returns `timeZone` (`null` = not set yet; the client treats a missing field in an old cache the same). The client keeps the zone in `core/src/format.ts` (`setTimeZone`), where `today()` uses it, so "today", overdue and the snooze picker agree with the server; without a zone `today()` is the device's day. Users: snooze check (`applyPatch`), sprints (default dates, start, close), recurrences, morning job (`hourInZone`, key `due:<day>`), rate-limit day window, wiki source access date, MCP `list_issues` (`overdue`, `due`, `done_today` via `dayStartInZone`). `migrations:setInstanceTimeZone` pins the zone of an existing instance before the first sign-in ([operations](../operations.md)).

Zones with clock changes at midnight or half-hour shifts (Havana, Lord Howe) are covered by `backend/test/timeZone.test.ts`; `dayStartInZone` returns the first moment of the day that exists.

### Priority limits

How many open Urgent and High issues a team may have. One setting for the instance in `instanceSettings.priorityLimits`, counted per team. Types and defaults in `shared/priorityLimits.ts`, enforcement in `ops/priorityLimits.ts`. Without a stored value: 1 Urgent and 3 High, warning only (the fixed rule before the setting).

| Function | Arguments | Returns |
|---|---|---|
| `instance.setPriorityLimits` | `{ limits: { urgent: { max, hard }, high: { max, hard } } }` | the stored limits: only the owner. `max` is a whole number from 0 to 99, or `null` for no limit; anything else is `invalid`. |

- **Counted:** a team's issues with that priority in an open status (triage, backlog, todo, in progress, in review; snoozed ones included), not in the trash, via `by_team_priority`. Closed issues carry no priority (invariant 10).
- **Raise:** an issue newly enters (team, priority): setting the priority (also bulk), creating, moving to another team, restoring from the trash, `issues.revert` that brings a priority back.
- **Soft** (`hard: false`): the change is saved; `issues.create` and `issues.update` return a `budget_warning` ([Errors](#errors)).
- **Hard** (`hard: true`): a raise that would end above `max` is rejected with `priority_limit` before anything is written, for the whole call (`assertRoom` in `createIssuesCore`, `applyPatch`, `moveIssuesToTeamCore`, `restoreIssues`). The message names the team, the open issues and the way out ("Lower the priority of one of them first, or raise the limit in Settings → Priorities").
- **Lowering a limit** changes no issue: issues already above it stay, lowering a priority and editing other fields stay allowed; only new raises count against the limit.
- **System paths** never fail on a full hard limit: recurrences create the issue without the priority ([recurrences](#recurrences)), the Linear import leaves the priority out and notes it ([Linear import](#linear-import-importerts-opsimportts)).

### models (desired model per issue)

An issue can name the model an agent should use (XLR8-93): `model?: { provider, modelId, effort?, speed? }` on the issue, `defaultModel?` on the team. Empty = whoever runs the issue decides. Types and rules shared with the client: `shared/models.ts`.

| Function | Arguments | Returns |
|---|---|---|
| `models.catalog` (query) | – | `{ providers: [{ provider, name, count }]` (by name, removed ones left out)`, status }` (`CatalogStatus` of the last sync, `null` before the first) |
| `models.list` (query) | `{ provider }` | `ModelInfo[]` of the provider, newest first; models that left the catalog only while enabled |
| `models.search` (query) | `{ q, provider?, limit? ≤ 50 }` | `ModelInfo[]` whose name matches (search index) |
| `models.setEnabled` | `{ provider, modelId, enabled }` (owner only; at most 200 enabled; a removed model cannot be enabled) | `{ enabled }` |
| `models.refresh` | – | `{ scheduled }`: runs the sync now, unless the last check is younger than a minute |
| `models.seedForTest` | `{ providers, enable? }` (only with `SELFBOUND_TEST_SWITCHES=1`) | `{ providers }` |

- **Catalog and sync** (`models.sync`, internal action, cron `sync-models`): GET `https://models.dev/api.json` with `If-None-Match` (the ETag of the last full read, in `opsStatus.modelsCatalog`), no redirects, 60 s, at most 32 MB. `304` → only `checkedAt`. Otherwise `reduceCatalog` (`lib/modelsCatalog.ts`) keeps per model: name, family, the values of `reasoning_options` of type `effort` (strings only; `toggle` and `budget_tokens` are no effort setting), the keys of `experimental.modes` as speeds besides `standard`, `limit.context`, `limit.output`, `release_date`; entries in another shape are skipped, a catalog without a usable provider is an error. Per provider a SHA-256 of the slim form: only providers whose hash changed are rewritten (`applyProviders`, up to 1500 models per mutation): new models inserted, changed ones patched, missing ones get `removedAt` (the row, `enabled` and every issue that uses it stay). A provider that disappears gets `removedAt` on all its models (`removeProviders`), unless more providers vanished than remain: then nothing is written, the run counts as failed and the ETag is dropped. The ETag is stored last, and dropped when storing fails halfway, so the next run reads everything again (unchanged providers are skipped by their hash). Any error (network, status, JSON, shape, storing) only goes into the status; the stored catalog stays valid and the app shows no error.
- **Provider logos:** after storing, the sync fetches `https://models.dev/logos/<provider>.svg` for new and changed providers and for those never checked (the first sync: all of them, 6 at a time), with `If-None-Match`. A logo must pass the team-logo check (`lib/logo.ts` allowlist: no scripts, no external references …) except the square rule; otherwise the provider has none. Stored in file storage, a replaced file is deleted; `modelLogos` keeps the result, so the enabled models' logos are read without rows the sync rewrites. Served like team logos through `GET /logo/<storageId>` (now also `Access-Control-Allow-Origin: *`, because the app draws them as CSS masks, which load in CORS mode). A failed logo request is tried again next time and never fails the sync. `ModelInfo.logo` carries the URL.
- **Checking a choice** (`checkModel` in `ops/validate.ts`, used by `createIssuesCore`, `applyPatch`, `teams.update`): the model exists in `models`, is `enabled` and not `removedAt`; `effort` is one of its efforts (a model without efforts takes none); `speed` is `standard` or one of its modes. A model the issue (or team) already has stays allowed after it was disabled or left the catalog (like an archived label), with effort and speed still checked against its last known values; on undo (`issues.revert`) so does the model the issue's last model change replaced. Errors are `invalid` with the valid values in the message.
- **Effective model** (`effectiveModel` in `shared/models.ts`): the issue's own model, else its parent's own model, else the default of the issue's team, else none. One parent level, as specified; MCP returns it with `source` (`issue`, `parent`, `team`).
- **Data for the client:** `meta.get` returns only the enabled models (a handful; the provider name is on the model row), so a sync that changes other models or a provider's counts does not touch the subscription. The settings read the catalog through `models.list`/`models.search` while they are open.
- **Local data:** the seed (`seed.insertModels`, `data/models.ts`) stores a small sample catalog and enables three models; e2e and `pnpm dev` need no network.

### embeds (video and post cards)

| Function | Arguments | Returns |
|---|---|---|
| `embeds.get` (query) | `{ provider: 'youtube' \| 'x', id }` | `EmbedView` from the cache or `null`. IDs that do not match `ID_PATTERN` → `null` |
| `embeds.resolve` (action) | `{ provider, id, refresh? }` | `EmbedView` (cached if younger than `EMBED_TTL_MS` — YouTube 7 days, X 1 day, `unavailable` 1 hour — otherwise fetched and stored), or `{ status: 'error' }` if the provider could not be reached and nothing is cached. A failed refresh returns the stale card. A bad ID → `invalid` |

A YouTube or X link alone on a line becomes a card in the app (XLR8-73, frontend: [`frontend.md`](frontend.md#embeds-youtube-and-x-libembedblockts-libembedcardsts-componentsembeds)). The **browser never contacts the provider**: the app asks `embeds.get`, and if nothing fresh is cached it calls `embeds.resolve`, which fetches in the backend (`lib/embeds.ts`) and stores the result in `embeds` and a video's thumbnail in file storage. `EmbedView` (shared type in `shared/embeds.ts`) has no storage IDs: the thumbnail is our own URL `<site>/embed/<provider>/<id>/thumb`.

- **Providers:** `shared/embeds.ts` recognizes links (`parseEmbedUrl`: https only, fixed hosts, strict ID shape, no port or credentials). YouTube: oEmbed (`www.youtube.com/oembed`) for title and channel, thumbnail `i.ytimg.com/vi/<id>/hqdefault.jpg` built from the ID. X: only the **official oEmbed endpoint** `publish.x.com/oembed?omit_script=1&dnt=true&url=<post>`: author, text and date from the blockquote HTML (tags removed until none is left, entities decoded; the text is stored and shown as plain text), handle from `author_url` or the signature. oEmbed has no pictures, so X cards have none; `403`/`404` → `unavailable`. If oEmbed fails or its shape changes, nothing is stored and the link stays a link. A new provider needs an entry in `shared/embeds.ts`, a fetcher in `lib/embeds.ts` (`FETCHERS`, `HOSTS`) and a card in the app.
- **Rules for every outgoing request** (`safeGet`): https only, host from the provider's own list (also after each redirect, at most 3, followed manually; an answer the runtime redirected by itself is rejected), no port or credentials, 8 s timeout, JSON at most 256 KB, thumbnails at most 2 MB, read with a limit. Pictures must be PNG, JPEG, WebP or GIF by their first bytes (`sniffImage`), otherwise they are left out. IDs are validated before any URL is built. Only the owner can trigger a fetch.
- **Errors:** `EmbedFetchError` (network, status, shape) stores nothing; the app shows the plain link and asks again the next time the card is shown. Definitive answers (YouTube `401`/`404`, X tombstone or `404`) are stored as `unavailable`; a YouTube `403` may be throttling and counts as a failure. If a thumbnail could not be fetched, the card is stored with `incomplete` and counts as stale after 10 minutes (`embedTtl`); a thumbnail stored earlier is kept.
- **Concurrency:** two fetches of the same link end in one row (`ops/embeds.ts` `storeEmbed` keeps the newer one and deletes the other's files). Files of a failed store are deleted.
- **Cleanup:** the cron `purge-embeds` deletes rows older than `EMBED_PURGE_MS` (30 days since the last fetch; viewing refreshes after the TTL, so unused cards expire) with their files. Until then, a post deleted at the source stays readable (also through `/embed/…`) until the card is shown again after its TTL.
- **Privacy:** the backend request names only the video or post and sends no cookies. Texts and pictures are public content of the provider. User documentation: `docs-site/…/using/embeds.mdx`.

### agents

| Function | Arguments | Returns |
|---|---|---|
| `agents.create` (action) | `{ name }` | `{ agentId, key, keyPrefix }`: `key` = `selfbound_` + 32 random bytes base64url, only appears in this response |
| `agents.revoke` | `{ agentId }` | `{ agentId }`; for connectors all tokens are deleted as well |
| `agents.list` (query) | – | `[{ _id, name, keyPrefix, connector, createdAt, revokedAt, revokedReason, lastUsedAt }]` (never the hash; newest first) |
| `oauth.arm` | `{ on }` | `{ armedUntil }`: accept new connectors for 15 minutes, or switch off immediately |
| `oauth.request` (query) | `{ request }` | consent page: `{ state: 'unknown' }` or `{ state, app, appName, clientName, clientKnown, redirectHost, createdAt, expiresAt, armedUntil, suggestedName }` |
| `oauth.decide` (action) | `{ request, approve, name? }` | `{ redirect }`: return URL to the app with the code or `error=access_denied`, `state`, `iss`. Errors: not armed (`access_denied`), expired (`invalid`), already decided (`conflict`), OAuth off (`invalid`) |

`request` is the public request ID from the consent page URL (`/oauth/consent?request=…`; the old `/oauth/freigabe?anfrage=…` still works). Both functions also accept the legacy argument name `anfrage` from older app builds.

Internal, for MCP: `internal.agents.authenticate({ keyHash, now? })` → `{ agentId, name, actor }` (`keyHash` = hash of a key or access token; unknown, revoked or expired at `now` → `access_denied`); `internal.agents.consumeRate({ agentId })` → `{ minute, day }` or `rate_limited`. Calls rejected for exceeding the limit don't count; calls that fail on business rules or invalid arguments do. `lastUsedAt` is written at most once per minute. The shared functions for this live in `ops/agents.ts`; the MCP server is described in [`mcp.md`](mcp.md).

### recurrences

| Function | Arguments | Returns |
|---|---|---|
| `recurrences.list` (query) | – | all templates |
| `recurrences.create` | `{ teamId, title, description?, priority?, labelIds?, projectId?, estimate?, cadence: 'weekly'|'monthly', weekday? (1 = Mon … 7 = Sun), monthDay? (1–28), startDate?, sourceIssueId? }` | `{ recurrenceId }` |
| `recurrences.update` | `{ recurrenceId, title?, description? | null, priority?, labelIds?, projectId? | null, estimate? | null, cadence?, weekday? | null, monthDay? | null, active? }` | `{ recurrenceId }` |
| `recurrences.remove` | `{ recurrenceId }` | `{ recurrenceId }` |

The hourly cron creates exactly one issue for each active template with `nextDate ≤ today` (calendar day in the instance time zone): status `todo`, `dueDate` = due date, `recurrenceId`, actor `system`. Uniqueness via `recurrenceRuns` (template, due date). Then `nextDate` moves to the next due date. Missed due dates are not all caught up; at most one is. If creating the issue fails on a business rule (e.g. an archived label), the template is paused (`active: false`). A full hard [priority limit](#priority-limits) does not pause it: the issue is created without the priority, goes to the inbox, and a history row `priority` (template priority → 0, actor `system`) records what was left out.

### wiki (knowledge base)

Pages per team. In code `wiki`/`article`; in the UI "Knowledge", "Page", "Topic" (German UI: "Wissen", "Seite", "Thema"). Pages are only read while the knowledge area is open; `meta.get` only returns `teams.wiki`. All mutations take an optional `requestId`.

| Function | Arguments | Returns |
|---|---|---|
| `wiki.list` (query) | `{ teamId }` | `{ articles, topics, truncated }`: all pages outside the trash (without text, at most 2000) and the team's topics |
| `wiki.get` (query) | `{ id }` (string from the URL) | `null` or `{ article, team: { id, key, name, wiki }, body: { markdown, version, updatedAt, updatedBy }, sources, path: [{ id, title }], children: [{ id, title, rank }] }`; also for pages in the trash (`article.deletedAt`) |
| `wiki.projectCounts` (query) | `{ teamId }` | `{ [projectId]: count }`: pages per project outside the trash (project overview) |
| `wiki.trash` (query) | `{ teamId }` | per delete operation `{ id, title, deletedAt, pages, parentId }`, newest first |
| `wiki.revisions` (query) | `{ articleId, before?, limit? ≤ 20 }` | `{ revisions: [{ id, title, version, at, actor, savedAt, chars, preview }], hasMore }`, newest first; `before` = `savedAt` of the last one |
| `wiki.revision` (query) | `{ revisionId }` | the revision with full text, or `null` |
| `wiki.backlinks` (query) | `{ articleId }` | `{ issues, pages, mentions }`: issues and pages that link to the page (trash excluded), and issues the page itself mentions |
| `wiki.forIssue` (query) | `{ issueId }` | `[{ id, title, teamId, via: 'linked' \| 'mentions' }]`: pages the issue links to, or pages that mention the issue |
| `wiki.search` (query) | `{ q, teamId?, limit? ≤ 50 }` | `[{ id, title, teamId, parentId, match: 'title' \| 'text', snippet? }]`; hits containing all words first (title before text), trash excluded |
| `wiki.create` | `{ teamId, title, markdown?, parentId?, projectId?, topicIds?, sources? }` | `{ articleId }` (at the end of its level, text version 1) |
| `wiki.update` | `{ id, title?, projectId? \| null, topicIds? }` | `{ articleId, changed }` |
| `wiki.move` | `{ id, parentId \| null, beforeId?, afterId? }` (without neighbours: to the end) | `{ articleId, rank }` |
| `wiki.setBody` | `{ id, markdown, baseVersion }` | `{ version, changed }`; wrong version → `conflict` |
| `wiki.restoreRevision` | `{ revisionId, baseVersion }` | `{ version, changed }`: the revision's text as a new version |
| `wiki.remove` | `{ id }` | `{ articleId, removed, deletedAt }`: page with all sub-pages into the trash (owner only) |
| `wiki.restore` | `{ id }` | `{ articleId, restored, movedToTop }`: back with the same sub-pages; if the parent page is still in the trash, to the top level (owner only) |
| `wiki.addSources` | `{ articleId, sources: [{ url?, title?, author?, publishedAt?, accessedAt?, note? }] }` | `{ sourceIds }` (at the end; missing `accessedAt` = today) |
| `wiki.updateSource` | `{ sourceId, patch }` (`null` clears a field) | `{ sourceId, changed }` |
| `wiki.removeSource` | `{ sourceId }` | `{ sourceId }` |
| `wiki.reorderSources` | `{ articleId, sourceIds }` (missing ones go to the end) | `{ articleId }` |
| `wiki.createTopic` | `{ teamId, name, hue? }` | `{ topicId }` |
| `wiki.updateTopic` | `{ topicId, name?, hue?, archived? }` | `{ topicId }` |

**Revisions:** before a non-empty text is overwritten, it is saved if the last revision is older than 10 minutes, a different actor writes than last time, an agent or the import writes, or a revision is being restored. At most 100 revisions per page; the oldest is dropped. Revisions keep their images (own `fileRefs`). `articles.updatedAt` changes at most once per minute on text changes so the team's page list stays calm while typing; `articleBodies.updatedAt` has the exact time.

**Limits:** 200,000 characters of text, 2000 pages per team in the list, 20 levels, 500 pages per delete operation, 100 sources and 20 topics per page, 500 topics per team (`WIKI` in `shared/constants.ts`).

**Links** (`ops/links.ts`, `shared/links.ts`): every write path for a text calls `syncArticleLinks`, just like `syncFileRefs` (description via `ops/bodies.ts`, adding/editing/removing comments, import, Linear files, page text). From issue texts, links to `/wiki/<id>` (`ARTICLE_PATH`) and the older `/wissen/<id>` count; from pages, also links `/issue/ACME-106` and bare identifiers of known teams (upper case, not inside code; "UTF-8" doesn't count; a team's old keys count too). The `issueId` is stored, so a team move breaks nothing. An issue text without "/wissen/" and without old links costs one index query. Permanently deleting an issue or a page removes the links in both directions. Existing texts are not scanned retroactively.

**Permanent deletion** (`purgeArticle`): text, search text, revisions, sources and image references; Linear links get `purgedAt`; a tombstone is written to `articleTombstones`. Sub-pages that were not deleted with it move to the top level.

### githubPr (pull requests in Selfbound)

Types in `shared/pullRequests.ts` (`PrView`, `PrDetail`, `PrItem`, `PrCheck`, `PrSummary`, `PrList`, `PrAttention`, `GithubConnection`). The grouping of the pull requests page is a pure function there (`prGroup`, `prBlockers`, `listCheckCounts`; drafts stay drafts, then failing before running, ready only with fine checks, no requested changes and no conflicts or rules, the same rule as the merge button), tested in `test/lib/pullRequestGroups.test.ts`. Access to GitHub only via `GITHUB_TOKEN` (the instance's fine-grained PAT, [`operations.md`](../operations.md#github)); the token never leaves the backend and appears in no message.

| Function | Arguments | Returns |
|---|---|---|
| `githubPr.view` (query) | `{ repo, number }` | `PrView \| null` (null: PR unknown). `detail` is null until there has been a successful fetch; `error` is set even then |
| `githubPr.summaries` (query) | `{ prIds }` (at most 20, more are cut off) | `PrSummary[]` in input order; unknown ones are missing |
| `githubPr.list` (query) | – | `PrList`: `{ items: PrListItem[], configured }` for the pull requests page. PRs with at least one link to an issue not in the trash: open and draft ones (`by_state_updated`, at most 1,000 per state; unlinked ones cost a small document and an empty index read), merged ones whose `mergedAt` and closed ones whose `updatedAt` is within 14 days (at most 500 per state; the window uses the query's `Date.now()`, so a row past it stays until the next change reruns the query), up to 100 links per PR. Each row has `group` (`prGroup`), `issueIds`, and for open ones `checks` (a canceled check counts as failed), `blockers`, `review`. Sorted by group, then `updatedAt` descending. Reads `pullRequestStatus` of linked open PRs, never the large `pullRequestDetails` (only as a fallback for a PR fetched before the status table existed) |
| `githubPr.attention` (query) | – | `{ ready, failing }`: linked open PRs (no drafts) in the groups "ready to merge" and "checks failing", for the sidebar count |
| `githubPr.status` (query) | – | `{ configured }` |
| `githubPr.refresh` (action) | `{ prIds, maxAgeMs? }` (at most 10; default 60 s) | `{ refreshed, error? }`. Only fetches PRs whose last fetch is older than `maxAgeMs` and that no other call is currently fetching (`fetchingSince`, valid for 30 s); sets `viewedAt` (at most every 5 min). Without a token `{ refreshed: 0, error }` |
| `githubPr.merge` (action) | `{ prId, method: 'merge'\|'squash'\|'rebase', deleteBranch }` | `{ merged: true, branchDeleted, message? }`. Merges with `sha` = known head commit. Deletes the branch only if `headBranchDeletable`; if the repo deletes it itself (`deleteBranchOnMerge`), `branchDeleted: true` without a separate call. Then fetches the state right away: on return the PR is `merged` and the merge transition (below) has run |
| `githubPr.setState` (action) | `{ prId, state: 'open'\|'closed' }` | `{ state }`; refetches right after |
| `githubPr.comment` (action) | `{ prId, body }` (trimmed, 1–65536 characters) | `{ url }`; refetches right after |
| `githubPr.connection` (query) | – | `GithubConnection`: `{ configured, login?, checkedAt?, repos: [{ repo, hook: 'ok'\|'created'\|'updated'\|'missing'\|'outdated'\|'error', error? }], error?, local, manage, canWrite }` |
| `githubPr.ensureWebhooks` (action) | – | `GithubConnection` after a check now |

Action errors: `ConvexError { code, message, status }` with an English message; `rejected` (token missing, invalid or lacking permission, GitHub unreachable), `not_found`, `conflict` (405/409, with GitHub's message), `invalid` (422), `rate_limited`.

**Fetch** (`lib/githubApi.ts` `fetchPullRequest`, in parallel): PR with `full+json` (`body_html`), repo (merge methods, `delete_branch_on_merge`), issue comments, reviews (without PENDING; reviews without text stay), review comments (`line ?? original_line`, `in_reply_to_id`, no `diff_hunk`), at most 3 pages of 100 each; if there are more, the last three pages (the newest entries, via `rel="last"`). Checks for the head commit: jobs of the GitHub Actions runs (`/actions/runs?head_sha=` and `/jobs`, name "Workflow / Job", key `check:<job-id>` = check run ID), commit statuses (newest per context), check runs (`/check-runs`; a fine-grained token always gets 403 here, which is silently skipped) and check runs from webhook deliveries (`githubCheckRuns`, third-party apps). Merge by key: completed beats running, otherwise the later end; per name only the newest. At most 150 checks (failed and running ones are kept). If a permission for Actions, statuses or the branch is missing, the hint goes into `error` and the rest is current. If the fetch itself fails, `store` only sets `error` and `fetchedAt`; the old state stays. The action trims before `store` (argument size): description 300 kB, entries 3 MB in total (oldest trimmed first), checks 150.

**Store** (`githubPr.store` → `ops/githubPr.ts` `storeSnapshot`, one transaction): a fetch that started before the stored one (smaller `fetchedAt`) is discarded. Rewrite media (below), trim `bodyHtml` to 300 kB and each entry to 150 kB (all entries together at most 3 MB, newest first; note "… truncated, view on GitHub"), at most 300 entries (the newest). Reconcile entries by `key`: insert new ones, replace changed ones, delete vanished ones. `summary` (`comments` = comments and review comments, `review` = last decision per reviewer) for `summaries`. Update `pullRequests`: title, branch, `headSha`, `updatedAt`; state only if GitHub's `updated_at` is not older; `merged` stays `merged`. Write `pullRequestStatus` (draft, mergeability, check counts with canceled as failed, review decision; `writeStatus`) only when it changed, so the pull requests page and its always-on sidebar count rerun only when a group can change, not on the bookkeeping writes to the details (`refreshAt`, `fetchingSince`, `viewedAt`). A check result that a `check_run` delivery puts into the details right away reaches the status with the fetch that follows (about 20 s); a failed fetch keeps the stored state and still derives the status from it. PRs fetched before the table existed read their details until the next fetch, or until `migrations:prStatusBackfill` ([operations](../operations.md)) wrote their rows. Open PR with mergeability `unknown`: retry in 3 s, at most twice (`mergeRetries`).

**Merge transition:** when a fetch sees a merged PR that is not yet `merged` in `pullRequests`, it sets `merged` and triggers the same effect as the webhook (`closeIssuesOnMerge` in `ops/github.ts`: issues with `closes` → done, notification `pr_merged`). Webhook and fetch both run as mutations and check the stored state; whoever comes first closes, the other sees "already merged". If the merge happened more than a day ago (e.g. a PR imported from Linear without a webhook), the fetch only updates the state and closes nothing.

**Fetches triggered by webhooks** (to save GitHub quota; webhooks deliver from all repos): only for PRs with at least one link in `issuePullRequests` or with `viewedAt` within the last 30 minutes. Delay 2.5 s (`pull_request`, comments, reviews) or 20 s (`check_run`, `check_suite`, `workflow_run`, `status`). `pullRequestDetails.refreshAt` holds the next scheduled time (the document is created for this even without a snapshot if needed); if the pending fetch runs no later than the new time, nothing is scheduled, otherwise the earlier one is added. `refreshOne({ prId, since })` claims the fetch (`claim`): if one has finished since `since` or one is running, it is skipped. `check_run` also puts the check into `data.checks` immediately if the head commit matches. Without `GITHUB_TOKEN` nothing is scheduled.

**Media** (`lib/githubMedia.ts`, proxy in `http.ts`): in `body_html` and entry HTML, `<img|video|source src|srcset|poster|data-canonical-src>` and links to media (png, jpg, gif, webp, svg, mp4, mov, webm) are rewritten when the browser can't load them without being signed in to GitHub: repo files of the PR's repo (`raw.githubusercontent.com/…`, `github.com/…/blob|raw/…`; blob links without `?raw=true` stay links) and uploaded attachments (`private-user-images.githubusercontent.com`, signature valid for 5 min). New URL: `<CONVEX_SITE_URL>/ghmedia/<mediaKey>/<index>`. `mediaKey` (32 random bytes) is fixed per PR, `media[index]` = `{ kind: 'repo'|'attachment', url, signedAt?, source?, resolved?, resolvedAt?, resigningAt? }`; at most 300; entries keep their index. A video link alone in its paragraph also gets a `<video controls preload="metadata">`. Other repos and hosts stay unchanged.

### ops, admin, seed

| Function | Arguments | Returns |
|---|---|---|
| `ops.status` (query) | – | `{ backup: { value: { ok, at, bytes, sha256, tables, documents, files, run }, at } | null, lastImport` ({ run, status, phase, startedAt, finishedAt, counts, deviations, error })`, agents: [Agent & { callsToday }]` (Agent: `keyPrefix`, or `null` for connectors, `connector: { app } | null`, `revokedReason`)`, connectors: { enabled, url }, connectorsArmedUntil, github: { event, receivedAt } | null` (last accepted delivery)`, sprintAudit: { value: { ok, problems, sprints, items, startedAt, error? }, at } | null, seed, storage` (file storage, see [images](#files-images))`, testSwitches, rejectWrites }` |
| `admin.setRejectWrites` | `{ value }` | `{ rejectWrites }` (only with `SELFBOUND_TEST_SWITCHES=1`) |
| `dataExport.page` (query) | `{ table, cursor }` (`cursor` null for the first page) | `{ rows, cursor, isDone }`: up to 1000 rows of one table from `EXPORT_TABLES` (`shared/export.ts`) as stored, at most 4 MiB read per page; other tables → `invalid`. Agents without `keyHash`/`keyPrefix` ([data export](#data-export)) |
| `dataExport.fileUrls` (query) | `{ storageIds }` (at most 100) | `[{ storageId, url }]`, `url` null for a deleted file |
| `seed.status`, `seed.reset`, `seed.insertBase`, `seed.insertIssues`, `seed.insertLinks`, `seed.finish` | see `convex/seed.ts` | owner only AND only with `SELFBOUND_ALLOW_SEED=1` |

### Data export

Settings → Data export (SELF-46) and `tooling/export/index.mjs` build the same ZIP from the same core (`core/src/export`, no dependencies):

- `json/<table>.json`: the rows of every table in `EXPORT_TABLES` as stored, trash included, one row per line. `json/manifest.json`: `format` (`selfbound-export`), `version` (1), `exportedAt`, `source` (`app` or `snapshot`), rows per table, the stored files with path, `storageId` and image `token`, and `missingFiles`. Complete and versioned for a later re-import (not built yet).
- `markdown/`: `README.md` (overview), `issues/<TEAM>/<ID> <title>.md` (frontmatter, description, relations, sub-issues, pull requests, comments, history with names instead of ids), `knowledge/<TEAM>/…` (folders follow the page tree), `trash/…`. English, image links point at `files/`.
- `files/images/<token>.<ext>` (referenced images; orphans waiting for cleanup are left out), `files/logos/<KEY>[-dark].<ext>`.

Left out: secrets (`agents.keyHash`/`keyPrefix`, OAuth, push subscriptions), derived search text and links, caches (embeds, models catalog, PR details, check runs), running state (counters, inbox, idempotency, rate windows, push outbox, import staging) and ops data. A new table that holds user data goes into `EXPORT_TABLES`; a field that must never leave the instance goes into `OMIT` there.

The app reads table by table (`dataExport.page`, each page its own query, so no function nears the read limits) and fetches files through storage URLs (`dataExport.fileUrls`). That is not one consistent snapshot: changes made while the export runs may be in it partly. The script reads a `convex export` instead, which is consistent.

## HTTP endpoints (`convex/http.ts`)

Served under the site URL (locally the backend port + 1, in the cloud `https://<deployment>.convex.site`).

| Path | Behaviour |
|---|---|
| `POST /mcp` | Bearer key (format `selfbound_` + 43 characters, otherwise 401 immediately) or OAuth access token (`selfbound_at_…`) → SHA-256 → `internal.agents.authenticate` (failure → 401; for keys without `WWW-Authenticate`, for a missing bearer and for access tokens with it, if OAuth is on), then `handleMcpHttp` (`lib/mcp/endpoint.ts`). Read tools: `internal.mcp.countCall` (mutation, rate limit), then `internal.mcp.read` (query, cacheable). Write tools: **one** mutation `internal.mcp.call` (key, rate limit, idempotency, operation, result). Revoked between authentication and call → 401. Details: [`mcp.md`](mcp.md) |
| `GET`/`DELETE /mcp` | 405 |
| `GET /.well-known/oauth-protected-resource[/mcp]`, `GET /.well-known/oauth-authorization-server` | OAuth metadata for connectors (only with `SELFBOUND_APP_URL`, otherwise 404). Other `/.well-known/*` → 404 |
| `POST /oauth/register`, `GET /oauth/authorize`, `POST /oauth/token`, `POST /oauth/revoke` | OAuth for connectors (claude.ai, ChatGPT), only with `SELFBOUND_APP_URL`. Details: [`mcp.md`](mcp.md#oauth-for-connectors) |
| `POST /github` | Read the raw body, verify `X-Hub-Signature-256` with `GITHUB_WEBHOOK_SECRET` (during rotation also `GITHUB_WEBHOOK_SECRET_PREVIOUS`) → otherwise 401. `ping` → 200. Otherwise `internal.github.applyDelivery` |
| `GET /logo/<storageId>` | Team logo or model provider logo, no sign-in (like a storage URL; `<img>` and CSS masks send no token). Only files a team or `modelLogos` uses as its logo and that pass the logo check (provider logos need not be square), otherwise 404. Response with `Content-Type` from the check (`image/svg+xml` or `image/png`), `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox; frame-ancestors 'none'; form-action 'none'; base-uri 'none'`, `X-Content-Type-Options: nosniff`, `Cache-Control: public, max-age=31536000, immutable` |
| `GET /img/<token>` | Image from a description or comment, no sign-in (the token is the access protection, see above). Unknown token → 404. `Content-Type` from the upload check, `Content-Security-Policy: default-src 'none'; sandbox`, `X-Content-Type-Options: nosniff`, `Content-Disposition: inline`, `Referrer-Policy: no-referrer`, `Cache-Control: private, max-age=31536000, immutable` (not in shared caches), `Access-Control-Allow-Origin: *` (the roadmap's image export draws cover pictures onto a canvas; whoever has the token can load the image anyway) |
| `GET /embed/<provider>/<id>/<slot>` | Thumbnail of a video card (`thumb`), stored by `embeds.resolve`. No sign-in (`<img>` sends no token; public content of the provider, only for cached cards). Provider, ID and slot must match their patterns; unknown → 404. `Content-Type` from the check at storing, `Content-Security-Policy: default-src 'none'; sandbox`, `X-Content-Type-Options: nosniff`, `Content-Disposition: inline`, `Referrer-Policy: no-referrer`, `Cache-Control: public, max-age=86400` (not immutable: a refresh may replace the file) |
| `GET /ghmedia/<mediaKey>/<index>` | Media from a PR, no sign-in (the key is the access protection, as with `/img`). Repo file: Contents API → fresh `download_url` (for private repos with a short-lived `token` parameter). Attachment: signed URL from the last fetch if younger than 4 min; otherwise refetch the post (description or comment/review, `source`) with `full+json` and store the fresh URLs of all its attachments (`github.com/user-attachments` cannot be resolved with a fine-grained token). The detail caches the `download_url` for 60 s (`resolved`). While one call is refetching a post (`resigningAt` on all attachments of that post, valid for 10 s), parallel calls wait up to 4 s for its result. Response `302` with `Cache-Control: private, max-age=60` (or the remaining cache time; `private, no-store` if the target is valid for less than 60 s), `Referrer-Policy: no-referrer`; no bytes pass through Convex. Assumption: GitHub's `token` parameter on a `download_url` stays valid for more than 2 minutes. Unknown or error → 404 without details |
| `GET /health` | `health.status` as JSON, no data |

If a mutation fails on write conflicts (Convex retried several times and gave up), the HTTP action retries up to six times with a random pause. Found in the concurrency test; important for GitHub, which does not retry failed deliveries on its own.

### GitHub webhook (`ops/github.ts`)

`internal.github.applyDelivery({ deliveryId, event, payload })` in one transaction:

1. `githubDeliveries.by_delivery`: already there → `{ duplicate: true }`, no effect.
2. `analyzePullRequestEvent` (`lib/github.ts`) with the team keys (current and `previousKeys`) and only those old identifiers that appear in the PR. The payload is first reduced to the fields that are read (GitHub fields such as `_links` are not valid Convex values).
3. Create or update `pullRequests` by (`repo`, `number`). An older delivery (`updated_at`) overwrites nothing; `merged` stays `merged`.
4. Create `issuePullRequests` per identifier; existing ones are only raised from `closes: false` to `true`, never removed. History `pull_request` with actor `github`.
5. On merge, i.e. only on the **transition** of the stored PR state to `merged`: all links of the PR with `closes` → status `done` via `applyPatch` (actor `github`). Never for `done`, `canceled`, `duplicate` or issues in the trash. Further deliveries for an already merged PR (including a "Redeliver" after the 30-day list has expired, or a merged PR imported from Linear) close nothing; an issue reopened in the meantime stays open.
6. Schedule a fetch (debounced, see above). `pull_request` with **any** action (including `synchronize`, `labeled` …) updates `headSha`; link analysis stays limited to `opened`, `edited`, `reopened`, `ready_for_review`, `converted_to_draft`, `closed`. Also `issue_comment` (only with `issue.pull_request`), `pull_request_review`, `pull_request_review_comment`, `pull_request_review_thread`, `check_run`, `check_suite`, `workflow_run` (PR via `pull_requests[].number` with its base in this repo, otherwise via `head_sha`) and `status` (via `sha` → `pullRequests.by_repo_head`). Only PRs that exist in `pullRequests`; otherwise `ignored`. `check_run` also stores the run in `githubCheckRuns` (a late "still running" delivery does not overwrite a result). Team keys are only read for `pull_request`.
7. Special case, merge through Selfbound before the `edited` delivery: if a new link with `closes` is created for an already merged PR (or `closes` is raised) and `mergedAt` is less than 10 minutes ago, it still closes its issue (as on the transition).

Returns `{ duplicate, kind: 'pull_request'|'ping'|'ignored'|'refresh', pr?, linked[], closed[], refresh? }` (`refresh`: PRs for which a fetch is scheduled or pending). The cron `requests-aufraeumen` deletes deliveries and `githubCheckRuns` after 30 days.

**Webhooks in all repos** (`githubPr.ensureWebhooks`, cron `github-webhooks`): checks all non-archived repos owned by the token's user (`/user/repos?affiliation=owner`, up to 300; optionally filtered with `GITHUB_REPOS` = "owner/name" or "owner/*", comma-separated) for a hook pointing to `<CONVEX_SITE_URL>/github` (or `<SELFBOUND_PUBLIC_SITE_URL>/github`). If missing, creates it (`content_type: json`, secret = `GITHUB_WEBHOOK_SECRET`, events as above); other events or inactive → fixed via PATCH. Hooks are only created and changed with `GITHUB_MANAGE_WEBHOOKS=1`, not on a local backend (`isLocalDeployment`) and only with `GITHUB_WEBHOOK_SECRET`; otherwise only checked (`missing`/`outdated`). If the token lacks the "Webhooks" permission, the check stops after the first repo with a message. Result in `opsStatus.githubConnection`.

### Linear import (`importer.ts`, `ops/import.ts`)

`internal.importer.process({ run, notes? })` (action, started by `tooling/linear-import/index.ts push`) starts the run and waits up to 8 minutes for it to finish (after that `status: 'running'`, and `push` keeps waiting via `importer.summary`):

1. `importer.start` creates `importRuns` (`running`, `phase: 'scan'`) and schedules the first step. If a fresh run is already in progress → error.
2. Each step is its own function scheduled via the scheduler (`importer.step` → mutation `importer.advance`) and processes **one** page; phase, cursor, `maxNumbers` and `heartbeatAt` are stored on the run, and the next step is scheduled in the same transaction.
3. Phases: `scan` (highest Linear number per team), then paginated over `importStaging.by_run_kind` (`numItems` 100 issues or 200 others, `maximumBytesRead` 1 MB): `team`, `labelGroup`, `label`, `project`, `sprint`, `issue`, then `parent`, `comment`, `relation`, `pullRequest`, `link`. Each row yields `created`, `updated`, `unchanged` or `skipped`; the counts are in `importRuns.counts[step]`.
4. `cleanup`: delete the run's staging rows, then `done`. If a step throws → immediately `failed` with the error (staging stays). No progress for 15 minutes → `failed` (on the next start and via the cron `fail-stale-imports`).

Rules: matching via `linearLinks` (kind + Linear ID → Selfbound ID + checksum). Same checksum → untouched (for issues, `order`, `updatedAt`, `url` don't count). Issues: three-way merge per field against `linearLinks.base` (changed only in Linear → apply, old value in the history, old description in full in `bodyRevisions`; changed only in Selfbound → stays; changed in both → Selfbound wins, `importConflicts`). Permanently deleted issues (`purgedAt`) don't come back. Details: [`import.md`](import.md). Never touched: logos, team order and keys, Selfbound sprints and `sprintId`, `rank`, `reviewedAt`, `seq`, `deletedAt`, removed comments and relations. Teams, label groups, labels and projects that already exist in Selfbound with the same key or name are adopted instead of duplicated. If a Linear identifier collides with a Selfbound issue: Linear keeps the identifier, the Selfbound issue gets the next number after all of the team's Linear numbers, an alias and a history row (`identifier`), and an entry in `importConflicts`. Cycles become closed sprints (`source: 'linear'`, number from the shared counter); entries `kind: 'imported'` with `removedAt` (end of the sprint) and `outcome`; `issue.sprintId` stays empty. Only `ops/sprints.ts` writes these entries (`setImportedSprintItem`). A full hard [priority limit](#priority-limits) does not stop an issue: the priority is not taken (new issues get none, existing ones keep their local value; none only if that one does not fit either, e.g. after a team move) and the run gets a deviation note such as "KIU-2: priority high not taken, the hard limit of team KIU is full".

### Notifications (`push.ts`, `ops/notify.ts`, `lib/webpush.ts`)

Web Push without an extra package: `lib/webpush.ts` encrypts per RFC 8291 (aes128gcm) and signs the VAPID JWT (RFC 8292, ES256) with WebCrypto; this runs in the normal Convex runtime (no `"use node"`). Keys: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`tooling/vapid.mjs`). Notification texts are English by default and German when the Convex env var `SELFBOUND_LOCALE=de` is set.

Tables: `pushSubscriptions` (one device per endpoint), `pushSettings` (one row, only deviations from the defaults), `pushEvents` (outbox, unique `key`, 7 days), `pushPresence` (devices with the app visibly open and in use).

1. **Event:** `notify(ctx, { kind, key, title, body, url, group?, tag?, issueId?, bundle? })` in the same transaction as the change. Disabled or `key` already present → nothing. Otherwise an entry `pending` and `push.deliver` in 10 s (only if none is already waiting). Callers: `createIssuesCore` and `addCommentCore` (only actor `agent`), `applyGithubDelivery` (`pr_linked` for new links, `pr_merged` on the transition to merged), cron `push-morning` (`due`, `sprint_end`, `snooze`; local hour in the instance time zone ≥ `morningHour`, once a day via a `key` containing the day; dormant teams don't count). The `snooze` event is one per returned issue (`key` = issue and day, `group` = the day, so several arrive as one message "N snoozed issues are back"); switching it off keeps the inbox return. The import, migrations and the owner's own changes send nothing.
2. **Delivery:** `push.claim` takes over all waiting entries in one mutation (never twice). If a device is active (`pushPresence.activeUntil` > now), they become `in_app` (the app shows them via `push.recent`) and `push.confirmInApp` checks after 45 s: if no app has confirmed them with `push.seen`, they go out as push after all (`retry`). Otherwise `bundleMessages`: the same `group` in the same delivery = one message (`bundle.title` with `{n}`), the same `tag` replaces on the device. `push.deliver` sends each message to each device (`Urgency: high`, `Topic` from the tag, TTL 24 h), `push.finish` records results: 404/410 removes the subscription, other errors count `failures`.
3. **Public** (owner only): `push.config`, `subscribe`, `unsubscribe`, `removeDevice`, `setEvent`, `presence`, `recent`, `seen`, `sendTest` (action, immediately to this device, no presence check). Plus `issues.share` (share target: issue in the inbox, team's triage status).

New event: add an entry to `shared/notifyEvents.ts` (label, hint, default) and a `notify` call where it happens. The settings page shows it automatically. Tests: `test/push.test.ts`, `test/lib/webpush.test.ts` (decrypts like a browser).

### Operations

`internal.opsStatus.recordBackup({ at, bytes?, sha256?, tables?, documents?, files?, run? })`: called by the backup workflow via `convex run` after a successful backup; writes `opsStatus.backup`. See [`backup.md`](../backup.md).

## Crons (UTC)

| Name | When | What |
|---|---|---|
| `run-recurrences` | hourly :05 | `maintenance.runDueRecurrences` |
| `audit-sprints` | daily 01:15 | `maintenance.auditSprints` (action): one query per page of 10 sprints (`maintenance.auditSprintPage`), Linear sprints skipped → `opsStatus.auditSprints` `{ ok, problems, sprints, items, startedAt }`; if a page fails: `{ ok: false, error, … }` |
| `purge-trash` | daily 02:30 | `maintenance.purgeTrash`: issues and knowledge pages older than 30 days (25 per run, for pages at most 40 revisions; reschedules itself) |
| `cleanup-requests` | daily 02:45 | `maintenance.cleanup`: `requests`, `githubDeliveries` and `githubCheckRuns` older than 30 days, `rateWindows` older than 2 days, `pushEvents` older than 7 days, `pushPresence` older than one day |
| `sweep-files` | daily 03:00 | `files.sweep`: delete unreferenced images once `deleteAfter` has passed (100 per run, reschedules itself) |
| `purge-embeds` | daily 03:10 | `embeds.purge`: delete embed cache entries (and their pictures) not fetched for 30 days (50 per run, reschedules itself) |
| `fail-stale-imports` | hourly :20 | `importer.failStale`: import runs without progress for 15 minutes → `failed` |
| `push-morning` | hourly :00 | `push.morning`: from the configured hour in the instance time zone (default 8), once a day a combined "due/overdue" and "sprint ends tomorrow/today" notification; also returns snoozed issues whose day has come (inbox entry, push `snooze`) |
| `sync-models` | daily 04:10 | `models.sync`: the models.dev catalog with `If-None-Match`, only changed providers rewritten ([models](#models-desired-model-per-issue)) |
| `github-webhooks` | daily 03:30 | `githubPr.ensureWebhooksDaily`: check webhooks in all repos owned by the token's user, create missing ones (only with `GITHUB_MANAGE_WEBHOOKS=1` and the secret, never locally; nothing without `GITHUB_TOKEN`) |
| `cleanup-oauth` | hourly :35 | `oauth.cleanup`: expired tokens, OAuth requests one day after expiry, never-approved clients after one hour (500 per run, reschedules itself) |

The cron names are internal identifiers in `convex/crons.ts`.

## Convex limits

Queries go through indexes. Unbounded `.collect()` only happens on small sets (one bucket, the entries of one issue or sprint). Reference data and lists have fixed upper bounds (`take`). Cleanup jobs run in pages and reschedule themselves. The seed sends 100 issues per call.

## Test data

`seed.roadmapDemo({ images })` (owner, `SELFBOUND_ALLOW_SEED=1`) adds the fictional game team EMB (Emberfall) with a roadmap: four projects with periods, six categories, 25 issues with past start and completion times, 16 of them public with cards. `node e2e/tools/roadmap-demo.mjs` draws cover pictures, uploads them and calls it against the local backend; `e2e/tests/z-roadmap.spec.ts` uses it too.


`data/generate.ts` generates deterministic data (fixed seed, reference time 2026-10-08 12:00 UTC) with invented content only:

- 10 teams (ORB, NOVA, PX, FLUX, KITE, ZEN, MOSAIK active; RIFF, LUMA, QB dormant), 3 of which use estimates.
- Label groups "Type" (single choice) and "Area", workspace labels, one team label; 0–4 projects per team.
- Data sets `small` (440 issues) and `large` (10,000). Status distribution roughly 56 % open, 34 % done, 7 % canceled, 3 % duplicates; dormant teams mostly closed.
- Descriptions of 0.5–3 KB Markdown with headings, 0–10 comments (owner and agents), history, relations, sub-issues, due dates, ranks in random order, issues in the trash, unreviewed agent issues.
- Sprints 1–3 closed (done, carried over, back to backlog, canceled), sprint 4 active (planned, late, carried over from 3), sprint 5 in planning.
- 2 agents (keys local only, stored as hashes), 2 recurrences, 5 old identifiers `PIX-n`.

## Running and testing locally

```sh
pnpm install
node tooling/local.mjs --port 13420 --seed small --no-wait   # anonymous Convex, local sign-in, test data
node tooling/local.mjs --port 13420 --seed large --reset --no-wait
pnpm --filter @selfbound/backend test        # Vitest + convex-test (edge-runtime)
pnpm --filter @selfbound/backend typecheck   # tsc 7 for convex/ and for scripts/, data/, test/
pnpm --filter @selfbound/backend test:integration   # fresh backend on 13490: import, MCP, concurrency
```

`local.mjs` sets `SELFBOUND_DEV_JWKS`, `SELFBOUND_OWNER_IDS`, `SELFBOUND_ALLOW_SEED=1` and `SELFBOUND_TEST_SWITCHES=1` in the local backend and writes `app/.env.local` with the URL and a local token. On start, Convex regenerates `convex/_generated` (it is checked in). The seed skips if the same data set is already complete, and refuses any non-local URL. Rough timings (on a busy machine, order of magnitude only): `small` on an empty backend under 1 s, `large` 27–75 s; clearing after `large` (`seed.reset`, 2000 documents per call because of the read limits) takes one to one and a half minutes.

Tests (`backend/test/`): regression tests from an earlier backend review (`regressions.test.ts`, one block per finding), MCP over HTTP (`mcp.test.ts`), GitHub webhook (`github.test.ts`), pull requests in Selfbound with a mocked GitHub (`githubPr.test.ts`: scheduling and debouncing fetches, reconciling entries, trimming, merge transition, actions, media proxy, webhooks in all repos; building blocks in `lib/githubApi.test.ts`), import with retry, collision and update (`import.test.ts`), sign-in sweep over all modules, issues (create, numbering with batches of 50 and parallel calls, update, compare-and-set with label sets, undo, parent cycles, priority limit warnings, rank), idempotency, description versioning, trash and permanent deletion, relations, comments, search, identifiers, test switches, sprints (start/add/close rules, one active sprint, invariant after every operation, capacity, nightly audit), teams and team permissions, logo validation, images (type check, serving, references in several places, cleanup after the grace period and after permanent deletion, `files.test.ts`), agent keys and rate limit, recurrences (month boundaries, DST, idempotency), calendar days in several zones including clock changes (`timeZone.test.ts`), priority limits (setting, hard and soft, lowered limits, undo, restore, team move, recurrences, import; `priorityLimits.test.ts`), generator and seed.
