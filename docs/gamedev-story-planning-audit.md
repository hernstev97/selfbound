# Game-Dev & Story Planning Audit and Proposal

Read-only architectural audit of Selfbound as a solo indie game-development and narrative-planning hub, followed by a modular menu of independently selectable proposals (`#1`–`#10`). Every codebase claim below is verified against the current repository.

---

## 1. Executive Summary & Fit Assessment

Selfbound is unusually close to an ideal control center for a solo indie game developer working alongside AI agents. In fact, the repository already uses a fictional indie roguelite (**Emberfall**, key `EMB`) as its flagship roadmap demo (`backend/convex/seed.ts:387-455`), complete with milestone projects (`Etappe 1 · Erster Funke` through `Etappe 4 · Glutkern`), `readyWhen` exit notes, exclusive category labels (`Figuren`, `Orte`, `Gegner`, `Fähigkeiten`, `Klang und Grafik`, `Technik`), and internal-vs-public cards that keep spoiler phases (`Wächter 2: Spoiler-Phase (intern)`) out of player-facing PNG exports.

### Why Selfbound Fits Solo Game Dev + AI Agents Better Than General Trackers

- **Zero multi-user drag.** One owner, no assignees, no permission matrices (`docs/decisions.md:6-17`). A solo developer switches between gameplay code, narrative writing, art specs, and playtesting without paying UI or query cost for team coordination features.
- **One sprint across disciplines.** A single active sprint spans all teams (`docs/decisions.md:29-42`), matching solo-dev reality: one week and one point budget split across engine work, story/worldbuilding, and marketing/devlog tasks.
- **Native AI-agent loop.** 36 MCP tools (`backend/convex/lib/mcp/tools.ts:824-862`) share the exact same transactional `ops/*.ts` layer as the UI, with compare-and-set (`expected`), `requestId` idempotency, image uploads, collapsible `[!AGENT]` two-layer descriptions (`app/src/lib/blocks/callout.ts:86-94`), and an owner review inbox (`inboxEntries`).
- **Acceptance areas already exist.** SELF-117 added opt-in per-team **Decisions** and **Testing Protocol** (`backend/convex/schema.ts:1102-1141`), giving agents a structured way to escalate design/narrative questions and present `in_review` work with checkable steps and screenshots.
- **Wiki with structured citations.** Unlike typical lightweight wikis, Selfbound's Knowledge area already has a dedicated `articleSources` table (`url`, `title`, `author`, `publishedAt`, `accessedAt`, `note`) plus automatic version snapshots on every agent edit (`backend/convex/ops/wiki.ts:234-267`).

### Where the Natural Boundary Lies (Non-Goals)

Selfbound should stay a **fast, keyboard-first planning, knowledge, and AI-orchestration hub**—not a game engine, DAM, or enterprise suite:

- **Not a binary asset server / Perforce / Git LFS replacement.** Convex storage caps images at 5 MB (`LIMITS.imageMaxBytes`, `backend/convex/shared/constants.ts:89`); 3D meshes, `.wav` stems, and builds stay in Git/LFS/Drive/Steam, while Selfbound tracks specs, budgets, status gates, and lightweight preview thumbnails/embeds.
- **Not a full IDE or spreadsheet engine.** Balancing tables, shader graphs, and runtime Ink/Yarn execution belong in the engine repo; Selfbound owns the design intent, story bible, script drafts/reviews, milestones, and agent handoff.
- **Not a bloated always-loaded monolith.** Every game-dev or story capability must stay opt-in per team, keep `issues` under ~1 KB per row (`backend/convex/schema.ts:4-6`), keep the `start` bundle within 5% of `perf/baseline.json` (136.3 KB brotli, line 32), and preserve 100 ms p95 interactions at 10,000 issues.

---

## 2. Capability Audit — What Selfbound Already Covers Well Today

| Game-Dev / Story Need | Existing Selfbound Primitive | Codebase Evidence (Verified) |
|---|---|---|
| **Tasks, epics, quests, & sub-tasks** | `issues` with `parentId`, `estimate`, `dueDate`, `snoozedUntil`, `rank`, bulk edit, undo/redo | `backend/convex/schema.ts:279-340`; `core/src/app/edit.ts`; `core/src/app/list.ts` |
| **Dependencies & duplicates** | Typed `relations` (`blocks`, `related`, `duplicate`), indexed by `by_from_to`, full MCP batch add/remove | `backend/convex/schema.ts:398-408`; `backend/convex/ops/relations.ts:1-88`; MCP `add_relations` / `remove_relations` (`backend/convex/lib/mcp/tools.ts:421-462`) |
| **Disciplines / Categories / Tags** | `labelGroups` (with `exclusive: true` single-choice) + ordered `labels` (workspace or team-scoped) | `backend/convex/schema.ts:256-270`; `backend/convex/ops/teams.ts:357-452`; MCP `create_label` / `update_label` |
| **Custom pipelines (Art, Code, Narrative)** | Per-team `workflowStates` (up to 30 states), optional `workflow.strict` transition order + `exceptions` | `backend/convex/schema.ts:210-217, 230-240`; `backend/convex/shared/workflow.ts:54-55`; `backend/convex/ops/workflow.ts:1-255` |
| **Focus protection / WIP discipline** | Per-team `priorityLimits` (soft warn or hard block on open Urgent/High) + priority cleared on completion | `backend/convex/schema.ts:107-109, 882-887`; `backend/convex/ops/priorityLimits.ts`; `docs/architecture/backend.md` |
| **World Bible & Lore Wiki** | Per-team `wiki: 'on' \| 'only'`, 20-level `articles` tree, `wikiTopics`, `projectId` link, chunked full-text search (`articleSearch`), 100-revision history (`articleRevisions`, auto-saved on agent writes) | `backend/convex/schema.ts:997-1095`; `backend/convex/shared/constants.ts:98-111`; `backend/convex/ops/wiki.ts:234-267`; `core/src/app/wiki.ts:1-530` |
| **Historical / Research Citations** | `articleSources` table (`url`, `title`, `author`, `publishedAt` YYYY[-MM[-DD]], `accessedAt`, `note`, `order`) + UI editor + MCP read/add | `backend/convex/schema.ts:1058-1071`; `backend/convex/ops/wiki.ts:109-128, 807-885`; `app/src/pages/wiki/ArticleSources.svelte:1-112` |
| **Cross-linking Lore ↔ Tasks** | `articleLinks` auto-synced on every write (`ops/links.ts`), `/wiki/<id>` and bare `EMB-12` chips with live status icon + tooltip in rendered Markdown and ProseMirror | `backend/convex/schema.ts:1079-1090`; `backend/convex/ops/links.ts:1-149`; `backend/convex/shared/links.ts:1-49`; `app/src/pages/wiki/ArticleMentions.svelte:1-57`; `app/src/components/IssueKnowledge.svelte:1-63` |
| **Milestones, Devlogs & Public Roadmaps** | `projects` (`description`, `readyWhen`, `period`, `hue`, `state`, `order`) + Roadmap Release & Progress views + **public-only** Canvas 2D PNG export (`publicCards`, stripped PNG < 8 MB) | `backend/convex/schema.ts:242-254, 359-370`; `backend/convex/ops/roadmap.ts:1-216`; `core/src/roadmap.ts:1-160`; `core/src/app/roadmap.ts:1-493`; `backend/convex/seed.ts:387-455` |
| **Design & Narrative Trade-offs** | Per-team `decisions` area (SELF-117): up to 9 options (`recommended` flag), 50k Markdown context + images (`fileRefs`), custom answer/note, `J`/`K`/`1`–`9`/`Enter`/`D`/`R` keyboard flow, full MCP CRUD | `backend/convex/schema.ts:97-105, 1098-1121`; `backend/convex/ops/decisions.ts:1-387`; `core/src/app/decisions.ts:1-723`; `app/src/pages/decisions/DecisionsPage.svelte:1-437` |
| **Feature Acceptance & Visual QA** | Per-team `testing` area (SELF-117): `issueTests` (`steps[]` up to 50 + `notes` up to 20k), auto-extracted screenshots + Lightbox zoom, atomic `approve` (`done`) and `requestRework` (`[!WARNING]` comment + `todo`) on `in_review` | `backend/convex/schema.ts:101-105, 1125-1137`; `backend/convex/ops/testing.ts:1-247`; `backend/convex/shared/review.ts:27-144`; `core/src/app/testing.ts:1-775`; `app/src/pages/testing/TestingPage.svelte:1-544` |
| **Visual Blocks, Diagrams & Media** | Callouts (`INFO`, `NOTE`, `SUCCESS`, `WARNING`, `ERROR`, collapsible `[!AGENT]`); lazy fence-renderer registry (`BLOCKS`, currently `chart`: `line`, `area`, `bar`, `heatmap`, `stat`) + live ProseMirror preview + DOMPurify SVG shadow-root sanitizer (`safe.ts`); `upload_image` (5 MB) + `fileRefs` GC; YouTube, X, and Google Drive video embeds | `app/src/lib/blocks/callout.ts:10-106`; `app/src/lib/blocks/registry.ts:1-63`; `app/src/lib/blocks/mount.ts:45-99`; `app/src/lib/blocks/safe.ts:1-44`; `app/src/lib/editor/views.ts:107-159`; `backend/convex/shared/embeds.ts:1-137`; `backend/convex/ops/files.ts:1-114` |
| **GitHub PRs, Sprints & AI Model Routing** | PR webhook/API sync + inline PR review split + auto-close on merge; cross-team `sprints` with velocity suggestion; per-issue/parent/team `model` routing from `models.dev` catalog; 36 MCP tools + OAuth connectors (claude.ai, ChatGPT) | `backend/convex/schema.ts:435-471, 567-695, 831-874`; `backend/convex/lib/mcp/tools.ts:824-862`; `backend/convex/lib/mcp/protocol.ts:34-46` |

### Notable Ready-to-Exploit Foundations Already in Place

1. **Extensible Visual-Block Engine (`app/src/lib/blocks/registry.ts:41-43`)**: Only `chart` is registered today, yet `registry.ts`, `fence.ts`, `mount.ts` (IntersectionObserver + theme watcher), `safe.ts` (isolated DOMPurify SVG shadow root), and `CodeView` (`app/src/lib/editor/views.ts:116-159`, debounced live preview under fenced code) already form a complete plugin pipeline for custom domain renderers (dialogue scripts, Mermaid/state charts, stat cards) with zero `start` bundle cost.
2. **Side-Table Lifecycle Pattern (`publicCards` & `issueTests`)**: `ops/move.ts:96-97` (`moveCard`, `moveTestPlan`), `ops/issues.ts:575-582` (`purgeIssue`), `ops/files.ts` (`syncFileRefs`), and `shared/export.ts:20-54` (`EXPORT_TABLES`) establish a proven blueprint for attaching rich per-issue structures without adding a single byte to `issues` buckets.
3. **Standalone Knowledge Teams (`wiki: 'only'`)**: A solo dev can already separate a pure lore/research bible team (`LORE`, `wiki: 'only'`) from the production game team (`EMB`, `wiki: 'on'`), with cross-team issue mentions still linking automatically (`backend/convex/ops/links.ts:44-59`).

---

## 3. Structural Gaps — Where Indie Game Dev & Story Planning Hit Friction Today

Despite the strong foundation, real indie game production and deep narrative planning run into ten concrete structural bottlenecks:

1. **Untyped Wiki Pages (No Story/World Entity Structure)**
   `articles` (`backend/convex/schema.ts:1004-1022`) only stores `title`, `parentId`, `projectId`, and `topicIds`. There is no structured metadata for Characters (faction, role, alive/dead, first appearance, voice profile), Quests (act, giver, prerequisites, outcomes), Locations (region, biome, act), Items, or Factions. Filtering, querying, or cross-checking "all living characters in Act II belonging to the Iron Guild" requires full-text heuristics over unstructured prose.
2. **No Visual Graph Over Narrative, Quests, or Issue Dependencies**
   `relations` (`blocks`/`related`/`duplicate`) and `articleLinks` (wiki ↔ wiki and wiki ↔ issue) are stored cleanly, yet the UI only renders flat lists on single pages (`ArticleMentions.svelte:38-57`, `IssueKnowledge.svelte:44-63`). Solo devs designing branching questlines, faction webs, or critical-path milestone dependencies cannot see cycles, bottlenecks, orphan arcs, or multi-hop chains visually.
3. **Untyped Backlinks & MCP Graph Blind Spots**
   - `get_article` in MCP (`backend/convex/ops/mcp.ts:1431-1467`) **does not return `articleLinks` backlinks or outgoing mentions at all** (unlike the UI's `api.wiki.backlinks` in `ops/links.ts:104-133`, and unlike `get_issue` which returns `knowledge` at `ops/mcp.ts:793`).
   - `articleLinks` (`ops/links.ts:16-19`) only indexes `'article' | 'body' | 'comment'`—links inside `decisions.context` or `issueTests.notes` are invisible.
   - `articleLinks` carries no edge label/semantics (a page merely "mentions" another page; you cannot distinguish `parent_of`, `rival_of`, `requires_quest`, or `located_in`).
   - `decisions` (`schema.ts:1102-1125`) can link to `projectId` and `issueId`, **not `articleId`**—narrative/canon decisions cannot dock directly onto the lore page they govern.
4. **No Lore Canon or Historical Fact-Check Lifecycle**
   `articleSources` (`schema.ts:1058-1071`) already captures academic-grade citation fields, yet neither pages nor sources have a verification status (`draft`, `unverified`, `verified`, `canon`, `disputed`, `retconned`), source reliability class (`primary`, `secondary`, `internal_bible`, `placeholder`), or claim-to-source binding. For historically inspired games or long-running worlds, there is no way to distinguish vetted canon from speculative drafts or outdated retcons—especially when AI agents read the wiki to write dialogue or quests.
5. **No Automated Continuity / World-Bible Consistency Checks**
   There is no single read-only audit tool (for agents or the owner) to surface structural drift: orphan lore pages, issues referencing `retconned` pages, `blocks` dependency cycles, dead characters referenced in later acts, `in_review` issues without test steps, or open decisions blocking an active milestone.
6. **No Vertical-Slice / Milestone Readiness Gate**
   Projects already hold `readyWhen` (`schema.ts:250`), and Roadmap computes `done / total` (`core/src/roadmap.ts:72-86`; `ops/mcp.ts:1049-1071`). However, neither Roadmap nor `ProjectsPage.svelte` surfaces what actually blocks a vertical slice from shipping: open `decisions` on that project, `in_review` items sitting in Testing, external `blocks` dependencies from other projects, checkable exit criteria, or unverified design/lore docs.
7. **Testing Protocol Is Single-Pass `in_review` Only (No Build / Platform / Regression Matrix)**
   - `TestingController` (`core/src/app/testing.ts:276-278`) and `approveIssue`/`requestRework` (`backend/convex/ops/testing.ts:189, 216`) hard-code `issue.status === 'in_review'`.
   - Worse, `STATUS_OF_TYPE` (`backend/convex/shared/workflow.ts:43-50`) maps every custom `started` workflow state without a `legacyKey` to `in_progress`, **never `in_review`**—so a game team adding custom states like `"Playtesting"` or `"Art QA"` never sees them in the Testing queue unless they repurpose the default `In Review` state.
   - `issueTests` holds a single flat `steps[]` checklist with no build tag/git commit, platform/input matrix (Windows KB/M, Steam Deck, Linux Gamepad, macOS), FPS/load-time telemetry notes, or historical regression passes across builds.
8. **No Dialogue, Cutscene, or Branching Script Pipeline**
   Scripts written in plain Markdown prose lack speaker-aware formatting, choice-branch visualization, automatic word/line/VO-runtime counts, or localization/VO recording readiness tracking.
9. **No Asset Spec & Technical Budget Tracking**
   Art, 3D, VFX, and audio tasks rely on ad-hoc description text for engine paths (`res://…` / `/Game/…`), poly/tri budgets, texture dimensions, LODs, audio LUFS/sample rates, and turnaround/turntable previews. Automated asset validators (Blender/Godot/Unreal CI scripts or MCP agents) have no structured spec fields to compare budget vs. actual.
10. **No In-World Chronology & No Structured Playtest Intake**
    - `ProgressView` (`core/src/roadmap.ts`) operates strictly on real-world Gregorian quarters/months (`YYYY-Q#`, `YYYY-MM`), leaving in-world timelines (fictional eras, act beats, or historical years like `1348`) unsupported.
    - External playtesters (Steam Playtest, itch.io, Discord) have no structured, token-scoped intake path into `triage` with build/hardware metadata, forcing manual copy-paste or ad-hoc scripts.

---

## 4. Architectural Guardrails

Every proposal below follows Selfbound's non-negotiable architectural invariants:

1. **Opt-In Per-Team Area Flags**: Follow the SELF-113 (`teams.roadmap`) and SELF-117 (`teams.decisions`, `teams.testing`) pattern (`backend/convex/schema.ts:219-225`, `ops/teams.ts:171-186`). Teams without a feature enabled pay zero sidebar clutter, zero subscriptions, and zero MCP noise.
2. **Keep `issues` Lean (< 1 KB)**: Never add domain-heavy fields, nested arrays, or long text to `issues` (`schema.ts:4-6`, currently ~475 bytes/doc across 64-issue buckets). Attach structured metadata via side tables keyed by `issueId` + `teamId` (matching `publicCards` and `issueTests`), wired into `ops/move.ts` (`move*`), `ops/issues.ts` (`purgeIssue`), and `ops/files.ts` (`syncFileRefs`).
3. **Zero Impact on the `start` Bundle & 100 ms p95**:
   - Exclude every new controller (`core/src/app/<feature>.ts`) and shared module (`backend/convex/shared/<feature>.ts`) from the `start` chunk regex in `app/vite.config.ts`.
   - Load pages via `once(() => Promise.all([import(...), app.loadX()]))` in `app/src/lib/pages.ts:25-62` and register page-local shortcuts inside the lazy chunk via `registerAction` (`core/src/app/actions.ts:422-428`).
   - Keep visual renderers inside `app/src/lib/blocks/registry.ts` (loaded only within 200 px of viewport via `mount.ts`).
   - Avoid collisions with existing `G` chords (`g i/p/h/t/a/e/b/r/d/q/w/s/x` in `core/src/app/actions.ts:335-354`).
4. **Markdown-First + Shared `ops/` + Full MCP Parity**: Every new capability exposes shared operations in `backend/convex/ops/*.ts` used by both UI mutations and MCP tools (`backend/convex/lib/mcp/tools.ts`, `ops/mcp.ts`), with `fail()`/`invalid()` error codes, `requestId` idempotency, and concise Markdown compatibility so agents can read/write fluently.
5. **Data Export & i18n Parity**: Every new user-authored table is added to `EXPORT_TABLES` (`backend/convex/shared/export.ts:20-54`) and rendered in `core/src/export/markdown.ts`. All UI strings go through `t()`/`msg()`/`tc()` with German entries in `app/src/locales/de/*.ts` and `core/src/locales/de.ts` (verified by `node tooling/i18n-check.mjs`).
6. **CSP & Media Safety**: Any new external embed/audio/3D viewer provider must respect `app/index.html:8` (`frame-src`) or proxy/sanitize through Selfbound's backend (`ops/embeds.ts`, `app/src/lib/blocks/safe.ts`).

---

## 5. Modular Menu of Selectable Proposals (`#1`–`#10`)

Each proposal is independently scoped and can be selected individually (e.g., *"build #1, #3, and #5"*) or combined via the bundles in Section 6.

---

### `#1` — Typed Story & World Entities on Wiki

**One-line pitch:** Turn Selfbound's Knowledge pages into a structured story/world bible (`Character`, `Faction`, `Location`, `Quest`, `Item`, `Lore`, `Mechanic`) with typed property cards, entity templates, and semantic cross-links.

- **Priority / Value Tier:** High | **Effort:** `M` (3–5d)
- **What Problem It Solves:** Solo game writers and narrative agents currently dump character bios, quest dependencies, and faction alliances into freeform Wiki prose. Neither the owner nor an AI agent can filter "all Quests in Act II" or read structured traits (status: alive/dead, faction, home location, quest giver) without scanning hundreds of pages.
- **Proposed UX & Keyboard Flow:**
  - Opt-in per team (`teams.storyBible: boolean`, enabled only when `team.wiki` is `'on' | 'only'`).
  - Above `ArticleBody.svelte`, a compact collapsible **Entity Card** (styled like `ArticleProps.svelte`) shows the entity badge (`Character`, `Quest`, etc.) and typed key-value fields (text, select, boolean, or reference chips linking to another `articleId` or `issueId`).
  - `WikiTree.svelte` adds an entity-type filter chip bar (next to existing project/topic filters) and subtle type icons per row.
  - Command menu & shortcuts (registered in the lazy `wiki` chunk): `wiki.newEntity` (`Shift N` on wiki pages, or `Cmd+K` → *"New Character / Quest / Location …"*) creates a page pre-seeded with that entity's Markdown template and fields; `wiki.filterEntity` filters the tree by type.
- **Data Model & Backend Impact:**
  - **Impact on `issues` table:** None.
  - New `articleSchemas` table (optional per-team custom entity types + field definitions; ships with sensible built-in presets `character`, `faction`, `location`, `quest`, `item`, `lore`, `mechanic` so zero setup is required).
  - New `articleEntities` side table: `{ articleId, teamId, entityType, summary?, fields: Record<string, string | number | boolean | string[]>, portraitToken?, updatedAt, updatedBy }`, indexed by `by_article`, `by_team_type` (`teamId`, `entityType`). Portrait tokens hook into `syncFileRefs`.
  - Optional typed edges table `articleEdges`: `{ teamId, fromArticleId, toArticleId, relation, note?, createdAt }` (e.g., `member_of`, `rival_of`, `located_in`, `prerequisite_of`), cleaned up inside `purgeArticle` (`backend/convex/ops/wiki.ts:624-662`).
  - `EXPORT_TABLES`: add `articleSchemas`, `articleEntities`, `articleEdges`; render entity fields as YAML frontmatter in `core/src/export/markdown.ts:340-366`.
- **Bundle & Performance Impact:** Lives entirely inside the existing lazy `pages.wiki` chunk (`core/src/app/wiki.ts`, `shared/storyBible.ts` excluded from `start` in `app/vite.config.ts`). Zero `start` bundle bytes; `articles` rows stay unchanged and lightweight; 10k-issue lists untouched.
- **AI Agent / MCP Leverage:**
  - Extend `list_articles` with `entityType?` filter and return `entityType` per row; extend `get_article` to return `entity` fields, `edges`, and backlinks (`articleLinks`).
  - Extend `create_article` / `update_article` with `entityType`, `entityFields`, and `portrait`; add `add_article_edges` / `remove_article_edges` (mirroring `add_relations` / `remove_relations`).
  - Unlocks structured agent workflows: *"List all Characters in Faction Iron Guild whose status is alive and check which Quests mention them."*
- **Dependencies & Composability:** Standalone. Supercharges `#2` (typed nodes & labeled edges in Graph), `#3` (canon status per entity), `#4` (schema-aware continuity checks), `#7` (dialogue speaker resolution), and `#9` (timeline swimlanes by Faction/Character).

---

### `#2` — Interactive Story, Quest & Dependency Graph View

**One-line pitch:** A keyboard-navigable, zoomable node-link graph at `/team/KEY/graph` unifying Issue dependencies (`blocks`/`related`/`parentId`) and Wiki story links (`articleLinks` + entity edges).

- **Priority / Value Tier:** High | **Effort:** `L` (1–2w)
- **What Problem It Solves:** Questlines, narrative cause-and-effect, character webs, and critical-path engineering blockers are inherently graphs, not flat lists. Right now, tracing a 5-hop blocker chain or checking which quests touch a faction requires clicking back and forth across 10 separate detail pages.
- **Proposed UX & Keyboard Flow:**
  - Route `/team/KEY/graph` (shortcut `G G`, command menu *"Go to: Graph"*), shown under the current team when `teams.graph` is on (or available as a view toggle from Wiki & Projects).
  - Two focused modes (switch with `1` / `2`, matching Roadmap's Release/Progress tabs):
    1. **Dependency DAG (`1`)**: Layered left-to-right topological layout over the team's open issues (`blocks` solid arrows, `parentId` containment, `related` dashed lines), highlighting critical-path bottlenecks and blocking cycles; filterable by project, label, or status.
    2. **Story & World Web (`2`)**: Force/clustered layout over Wiki pages (`articleLinks`, `parentId`, plus typed `articleEdges` if `#1` is enabled) with toggleable linked Issue nodes.
  - Clicking or pressing `Enter` on a node opens the issue or wiki page beside the graph using `DetailController.beside` (same split-beside pattern as `RoadmapController.open`, `core/src/app/roadmap.ts:440-448`), so `S`/`P`/`L`/`E` shortcuts act directly on the focused node.
  - Keyboard: `Tab` / `Shift+Tab` cycle nodes, `H`/`J`/`K`/`L` or arrow keys jump to connected neighbors (upstream/downstream), `F` fit-to-screen, `+`/`-` zoom, `C` focus 1–2 hop neighborhood of selected node, `Esc` close beside panel.
- **Data Model & Backend Impact:**
  - **Impact on `issues` table:** None.
  - No mandatory new tables! Reads existing `issues` (already in `IssueStore` in memory!), a new team-scoped query `relations.byTeam` (returning edges for non-deleted issues in the team, capped cleanly), and `wiki.graph` (returning `articles` titles/parents + `articleLinks` for the team, plus `articleEntities`/`articleEdges` when `#1` is present).
  - Optional `teams.graph: boolean` toggle (via `update_team_features`); optional local-only layout pins in `localStorage` (`selfbound:graph:<KEY>`).
  - `EXPORT_TABLES`: None (pure visualization over exported data).
- **Bundle & Performance Impact:** Own lazy chunk (`pages.graph` + `core/src/app/graph.ts`, excluded from `start` in `app/vite.config.ts`). Render edges on HTML5 `<canvas>` (or lightweight SVG with viewport culling) and use a tiny deterministic layered/Sugiyama layout (~10–15 KB brotli, no heavy Cytoscape/Three.js bundle). Hard viewport/filter cap (e.g., default active project or 2-hop ego-graph when a team exceeds 300 nodes) guarantees < 16 ms frames even in a 10,000-issue instance.
- **AI Agent / MCP Leverage:**
  - Adds read-only MCP tool `get_dependency_graph` (`team`, `project?`, `includeWiki?`, `rootIdentifier?`, `depth?`) returning adjacency lists, detected cycles, root blockers (zero incoming `blocks`, high fan-out), and orphan subgraphs—letting agents compute critical paths in one call instead of 30 `get_issue` calls.
- **Dependencies & Composability:** Standalone (works immediately over `relations` + `articleLinks`). Becomes dramatically richer with `#1` (color-coded entity types & labeled edges), `#3` (canon/disputed node badges), and `#5` (critical-path jump from Milestone Readiness).

---

### `#3` — Lore Canon & Historical Fact-Check Layer

**One-line pitch:** Add a structured verification & canon lifecycle (`draft` → `unverified` → `verified` → `canon` / `disputed` / `retconned`) and source reliability metadata directly onto Wiki pages and `articleSources`.

- **Priority / Value Tier:** High | **Effort:** `S` (1–2d)
- **What Problem It Solves:** For historically grounded games (medieval weaponry, regional economics, architecture, linguistics) or sprawling fictional settings, the biggest narrative failure mode is silently mixing placeholder AI drafts, unverified Wikipedia skims, and locked world-bible canon—or letting an agent write a new quest based on retconned lore. Selfbound already has `articleSources` (`backend/convex/schema.ts:1058-1071`); it just lacks the verification state that turns citations into a workflow.
- **Proposed UX & Keyboard Flow:**
  - Opt-in per team (`teams.canonCheck: boolean`, requires `team.wiki`).
  - Compact status chip in `ArticleProps.svelte`: `Draft`, `Needs check`, `Verified`, `Canon`, `Disputed`, `Retconned` (with last-verified timestamp + actor tooltip).
  - In `ArticleSources.svelte`, each source gains an optional **Kind** badge (`Primary`, `Secondary`, `World Bible`, `Placeholder`) and **Supports / Claim** short reference line (linking the source to a specific heading or claim in the page).
  - In `WikiTree.svelte`, a quick filter pill (*"Needs verification"*, *"Disputed"*, *"Canon"*) turns the wiki sidebar into a focused fact-check queue; pressing `V` on an open article cycles/opens the verification status picker, and `Shift+D` (*"Escalate to Decision"*) opens a pre-linked SELF-117 Decision (`#3` + Decisions) whenever a lore contradiction needs an owner ruling.
- **Data Model & Backend Impact:**
  - **Impact on `issues` table:** None.
  - Small optional side table `articleCanon`: `{ articleId, teamId, status: 'draft' | 'unverified' | 'verified' | 'canon' | 'disputed' | 'retconned', verifiedAt?, verifiedBy?, disputeNote?, supersedesArticleId?, updatedAt, updatedBy }`, indexed by `by_article`, `by_team_status`.
  - Additive optional fields on `articleSources`: `kind?: 'primary' | 'secondary' | 'bible' | 'placeholder'`, `claimRef?: string`, `verified?: boolean` (zero migration needed; existing rows stay valid).
  - Optional `articleId?: Id<'articles'>` on `decisions` (`schema.ts:1102-1125`, new index `by_article`) so disputed lore questions link directly to the page.
  - `EXPORT_TABLES`: add `articleCanon`; include `canon_status` in `articleMarkdown` frontmatter (`core/src/export/markdown.ts:340-366`).
- **Bundle & Performance Impact:** Tiny addition inside the existing lazy `pages.wiki` chunk (< 2 KB brotli). Zero `start` bundle impact; zero effect on issue lists.
- **AI Agent / MCP Leverage:**
  - Extend `get_article`, `list_articles` (`canonStatus?` filter), `create_article`, `update_article` (`canonStatus`, `disputeNote`, source `kind`/`claimRef`) + add `update_article_source` MCP tool (currently MCP can only `addSources`, not edit or verify existing sources!).
  - Unlocks autonomous AI research & fact-checking loops: an agent audits every `unverified` page, attaches primary historical citations via `addSources`, marks questionable claims `disputed` with `disputeNote` (or opens a Decision), and leaves `canon` lock exclusively or visibly audited for the owner.
- **Dependencies & Composability:** Standalone (builds straight on existing `wiki` + `articleSources`). Pairs powerfully with `#1` (canon status per Character/Quest), `#4` (flagging issues that cite `retconned` or `disputed` pages), and `#9` (filtering timeline to `canon` only).

---

### `#4` — World-Bible Consistency & Continuity Checker

**One-line pitch:** MCP-first structural linting and an on-demand Wiki/Team Health panel that catches broken lore, orphan pages, `blocks` cycles, retcon drift, and untested review items in one pass.

- **Priority / Value Tier:** High | **Effort:** `M` (3–5d)
- **What Problem It Solves:** As a solo game grows past 100 wiki pages and 500 issues, silent rot sets in: quests reference deleted or retconned NPCs, characters are mentioned in 4 issues but have no wiki sheet, two issues mutually block each other, `in_review` work sits without test steps, and—critically today—AI agents calling `get_article` (`backend/convex/ops/mcp.ts:1431-1467`) cannot even see incoming/outgoing `articleLinks`!
- **Proposed UX & Keyboard Flow:**
  - First, immediately expose `backlinks` (`linkedByPages`, `linkedByIssues`, `mentionsIssues`, `linksToPages`) on `get_article` and expand `ops/links.ts:16-19` `LinkSource` to index `decisions.context` and `issueTests.notes`.
  - Add an on-demand **"Continuity Check"** drawer/tab on `/team/KEY/wiki` (or `/team/KEY/audit`, shortcut `G L` / command menu *"Run continuity check"*).
  - Runs deterministic checks on demand (not an always-on subscription!) and groups findings by severity (`Error`, `Warning`, `Info`) with one-click jump to the affected page/issue and one-click *"Create fix issue"* or *"Open Decision"*:
    - Broken `/wiki/<id>` links pointing to trashed/purged pages (cross-checking `articleTombstones`!).
    - Orphan wiki pages (zero incoming `articleLinks` and no children) and deep empty stub pages.
    - Circular or cross-team stalled `blocks` chains in `relations`.
    - Active issues linking to `disputed` or `retconned` pages (when `#3` enabled) or missing entity links/broken typed edges (when `#1` enabled).
    - `in_review` issues with zero `testSteps` (when `team.testing` is enabled) and open `decisions` attached to `done` issues/projects.
- **Data Model & Backend Impact:**
  - **Impact on `issues` table:** None.
  - Zero mandatory new tables! Pure read-only Convex query/action (`ops/continuity.ts`) scanning bounded per-team indexes (`articles.by_team_deleted`, `articleLinks`, `relations`, `decisions.by_team_status`, `issueTests.by_team`, `articleTombstones`).
  - Optionally persist last audit summary in `opsStatus` (non-exported cache, matching `auditSprints`).
  - `EXPORT_TABLES`: None.
- **Bundle & Performance Impact:** Zero `start` bundle impact (loaded lazily only when opening the Continuity drawer/page). On-demand query—not a live reactive subscription—so editing issues or typing in the wiki never triggers background graph scans; bounded read caps mirror `SCAN_MAX = 1000` in `ops/mcp.ts`.
- **AI Agent / MCP Leverage:**
  - Fixes `get_article` to include `links: { incomingPages, outgoingPages, linkedByIssues, mentionsIssues }`.
  - Adds read-only MCP tool `audit_team_continuity` (`team`, `checks?[]`, `project?`) returning structured findings with exact IDs/identifiers.
  - Unlocks a killer solo-dev ritual: run an agent nightly or pre-milestone with *"Run `audit_team_continuity` on `EMB`, cross-check any narrative contradictions in prose using `get_article`, and file concrete `Decisions` for ambiguities."*
- **Dependencies & Composability:** Standalone (already checks `articles`, `articleLinks`, `articleTombstones`, `relations`, `decisions`, `issueTests`). Automatically activates richer rules when `#1` (missing entity fields/dead-character mentions), `#3` (`retconned`/`disputed` drift), `#5` (milestone exit gaps), or `#9` (chronology paradoxes) are installed.

---

### `#5` — Vertical-Slice & Milestone Readiness View

**One-line pitch:** Turn Projects (`readyWhen`) and Roadmap columns into an actionable shipping gate unifying exit criteria, blocking Decisions, Testing queue backlog, critical-path blockers, and lore coverage.

- **Priority / Value Tier:** High | **Effort:** `M` (3–5d)
- **What Problem It Solves:** Knowing a milestone is *"18 / 24 issues done"* (`core/src/roadmap.ts:78-79`) hides whether a vertical slice is actually playable or shippable. The remaining 6 items might be blocked by 3 open architectural Decisions, 4 unverified `in_review` features in Testing, an external `blocks` dependency sitting in Backlog, and an unchecked exit criterion like *"Three builds carry through to the second boss"* (`seed.ts:403`).
- **Proposed UX & Keyboard Flow:**
  - Third tab on the existing Roadmap page (`/team/KEY/roadmap/readiness`, shortcut `3` on Roadmap, or accessible directly from `ProjectsPage.svelte` per project card; command menu *"Roadmap: milestone readiness"*).
  - For each non-canceled project (ordered by `project.order`), displays a structured **Readiness Card**:
    - **Exit Criteria Checklist**: checkable items (upgrading/augmenting `projects.readyWhen` without breaking the existing string field).
    - **Gate Signals Strip**:
      - Issues: `Done / Total` + `Started` + `Blocked externally` (via `relations` `blocks` pointing outside or to open issues).
      - Acceptance: count of `in_review` issues awaiting Testing (click jumps straight to `/team/KEY/testing` filtered to that project!) + count of `open` Decisions on that project (click jumps to `/team/KEY/decisions` filtered to that project!).
      - Knowledge / Spec coverage: linked wiki page count (`wiki.projectCounts`), plus `unverified`/`disputed` count if `#3` is enabled.
      - Public devlog readiness: how many `public: true` issues are missing `publicSummary` or `publicImage` before the next PNG export.
  - Keyboard: `J`/`K` step across project gates or blockers, `Space` toggle focused exit criterion, `Enter` drill into blocker/decision/testing queue, `1`/`2`/`3` switch Release / Progress / Readiness tabs.
- **Data Model & Backend Impact:**
  - **Impact on `issues` table:** None.
  - New `projectCriteria` side table (or optional `criteria?: { id, text, done }[]` field on `projects`—`projects` is small, < 50 rows/team, so a small array on `projects` or a `projectCriteria` table both keep `meta.get` lean; side table `projectCriteria` keyed by `projectId` + `teamId` keeps `meta.get` completely untouched).
  - New read query `roadmap.readiness({ teamId })` aggregating `decisions` (`by_project_status`), `issueTests` (`by_team`), `relations` for open project issues, and `wiki.projectCounts` (plus `articleCanon` if `#3` exists).
  - `EXPORT_TABLES`: add `projectCriteria` (if separate table); include exit criteria in `readmeMarkdown` (`core/src/export/markdown.ts`).
- **Bundle & Performance Impact:** Lives inside the existing lazy `pages.roadmap` chunk (`core/src/app/roadmap.ts`). Subscribes only while the Readiness tab is open. Zero `start` bundle bytes; zero per-row work in issue lists.
- **AI Agent / MCP Leverage:**
  - Adds `get_milestone_readiness` (`team`, `project?`) and `update_project_criteria` (or `criteria` on `update_project`).
  - Lets an agent answer *"Can we cut the Steam Next Fest demo build this Friday?"* in a single tool call, listing every open Decision, untested `in_review` item, unfulfilled exit criterion, and external blocker.
- **Dependencies & Composability:** Standalone (unifies existing Projects, Roadmap, Decisions, Testing, Relations, and Wiki). Automatically pulls in `#3` (lore verification gate), `#6` (latest playtest build pass rate), and `#8` (asset budget warnings) when present.

---

### `#6` — Playtest Build & QA Regression Matrix (Extending SELF-117 Testing Protocol)

**One-line pitch:** Upgrade Testing Protocol from single-issue `in_review` sign-off into build-tagged playtest runs with a platform/hardware matrix, performance notes, custom QA workflow states, and one-key bug filing.

- **Priority / Value Tier:** High | **Effort:** `M` (3–5d)
- **What Problem It Solves:** Game QA is never just checking an issue once in `in_review`:
  1. Today, custom `started` states like `"Playtesting"` or `"Art Review"` map to `in_progress` instead of `in_review` (`backend/convex/shared/workflow.ts:43-50`), so they silently miss the Testing queue (`core/src/app/testing.ts:276`).
  2. When a build ships to Windows, Linux, and Steam Deck (KB/M vs. Gamepad), a feature that passed last week can regress or drop from 60 FPS to 34 FPS—and `issueTests` (`schema.ts:1129-1141`) has no concept of builds, commits, target configurations, or historical pass/fail runs.
- **Proposed UX & Keyboard Flow:**
  - **Fix 1 (Workflow mapping):** Add an optional `testingStateIds?: Id<'workflowStates'>[]` setting under team Testing settings (defaulting to `status === 'in_review'`), so custom game QA states (`"Playtesting"`, `"QA"`, `"Art Review"`) enter the queue natively.
  - **Feature (Playtest Builds tab on `/team/KEY/testing`):** Two tabs on `TestingPage.svelte`: **Review Queue (`1`)** (existing `in_review` acceptance) and **Build Runs (`2`)** (opt-in regression / playtest passes).
  - In **Build Runs**: create a build (`v0.4.0-rc1`, optional git SHA / branch / linked project milestone), pick target profiles (`Win11 · RTX`, `Steam Deck · Gamepad`, `Linux · Vulkan`), and run a compact check matrix across selected issues or saved smoke-test checklists (e.g., *"Boot to Title"*, *"Boss Phase 2 transition"*, *"Save/Load roundtrip"*).
  - Each matrix cell records `pass | fail | blocked | skip`, quick telemetry fields (`fpsAvg`, `fps1Low`, `loadSec`, `note`), and screenshots (via existing `uploadImage` + `ImageViewer` Lightbox).
  - Keyboard: `J`/`K` step rows, `←`/`→` step platform columns, `P`/`F`/`S` mark Pass/Fail/Skip, `B` (**File regression bug**) opens the Create dialog pre-filled with the build tag, platform, perf note, and an automatic `related`/`blocks` link to the tested issue.
- **Data Model & Backend Impact:**
  - **Impact on `issues` table:** None.
  - Optional `testingStateIds` on `teams` (tiny array of state IDs, or stored inside a `teams.testingConfig` object while keeping `teams.testing: boolean` backward-compatible).
  - New side tables:
    - `playtestBuilds`: `{ teamId, name, commitSha?, projectId?, platforms: string[], status: 'open' | 'closed', notes?, createdAt, closedAt? }`, indexed by `by_team_created`.
    - `playtestResults`: `{ buildId, teamId, issueId?, label, platform, verdict: 'pass' | 'fail' | 'blocked' | 'skip', metrics?: { fpsAvg?, fps1Low?, loadSec?, memoryMb? }, note?, filedIssueId?, updatedAt, updatedBy }`, indexed by `by_build`, `by_issue`.
  - Clean up `playtestResults` references in `purgeIssue` (`ops/issues.ts`) and `syncFileRefs` for notes/screenshots.
  - `EXPORT_TABLES`: add `playtestBuilds`, `playtestResults`.
- **Bundle & Performance Impact:** Lives entirely inside the existing lazy `pages.testing` chunk (`core/src/app/testing.ts` + `pages/testing/`). Subscribed only while the Testing page is open. Zero `start` bundle bytes; zero list-rendering cost.
- **AI Agent / MCP Leverage:**
  - Adds MCP tools: `list_playtest_builds`, `create_playtest_build`, `record_playtest_result`, `get_playtest_build` (plus exposing `testingStateIds` in `list_statuses` / `update_team_features`).
  - Lets automated smoke-test runners or CI agents push headless Godot/Unreal/Unity benchmark results (FPS, load times, screenshots) straight into a Selfbound build run, leaving the solo dev to review only failures and regressions.
- **Dependencies & Composability:** Standalone (extends existing SELF-117 `testing`). Feeds build pass rates directly into `#5` (Milestone Readiness) and links cleanly with `#10` (external playtester reports tagged to the same build).

---

### `#7` — Cutscene, Dialogue & Branching Script Pipeline

**One-line pitch:** A lazy Markdown visual-block renderer (```` ```dialogue ````) with screenplay formatting, speaker chips, choice branches, automatic word/line/VO runtime counts, and lightweight VO/localization status tracking.

- **Priority / Value Tier:** Medium | **Effort:** `M` (3–5d)
- **What Problem It Solves:** Game dialogue and cutscenes written in plain Markdown quickly become unreadable walls of `**NPC:** "text"` with broken indentation for player choices, zero visibility into word/line counts (critical for VO budgeting and pacing), and no way to track whether a scene is `Draft`, `Locked`, `VO Recorded`, or `Localized`—without leaving Selfbound for a disconnected external tool.
- **Proposed UX & Keyboard Flow:**
  - Zero-friction authoring via Selfbound's existing visual-block fence system (`app/src/lib/blocks/registry.ts:41-43`, `views.ts:116-159`): author any scene inside a Wiki page or Issue description using a clean, Ink/Fountain-inspired plain-text syntax inside a ```` ```dialogue ```` fence:
    ```dialogue
    @scene: Foundry Gate · Act II
    @status: locked | vo: pending | loc: de,en

    [Camera pans across molten copper bridge]
    EMBER_KNIGHT (guarded): You locked the furnace from the inside.
    ASH_MONK: Not to keep you out. To keep it in.
    -> Ask about the Forgemaster {knows_forgemaster}
       ASH_MONK (quiet): He never left the crucible.
    -> Draw blade
       [SFX: sword_draw.wav]
       EMBER_KNIGHT: Step aside.
    ```
  - **Rendered view & ProseMirror live preview:** Draws a crisp screenplay/branch card with color-coded speaker pills (auto-linking to Character wiki pages when `#1` is present), stage-direction/SFX callouts, indented collapsible choice branches, condition tags (`{knows_forgemaster}`), and a live **Stats Bar** (`42 words · 4 spoken lines · ~18s VO · 2 branches`, plus per-speaker line breakdown and `Copy as JSON / CSV / Ink` button).
  - Editor integration: `/` slash command → *"Dialogue script"* inserts a starter ```` ```dialogue ```` block with live debounced preview underneath (reusing `CodeView` in `app/src/lib/editor/views.ts:116-159` verbatim!).
- **Data Model & Backend Impact:**
  - **Impact on `issues` table:** None.
  - **Zero schema changes required for v1!** Scripts live 100% inside standard Markdown (`articleBodies` / `issueBodies`), so version history (`articleRevisions`), full-text search (`articleSearch`), copy/paste, data export, and MCP `get_article`/`update_article` work out of the box.
  - Optional v1.5 index table `scriptSummaries` (`{ ownerId, teamId, sceneName, status, wordCount, lineCount, speakers[], voState, locStates }`), derived on save like `articleLinks`, only if team-wide script/VO rollups are wanted (no manual duplication).
  - `EXPORT_TABLES`: None required (all source text is already exported in `articleBodies`/`issueBodies` and `markdown/`).
- **Bundle & Performance Impact:** Pure custom renderer registered as one line in `app/src/lib/blocks/registry.ts:41-43` (`{ id: 'dialogue', langs: ['dialogue', 'script'], role: 'group', load: () => import('./dialogue/index.ts') }`). Estimated ~8–12 KB brotli, loaded lazily only when a ```` ```dialogue ```` block scrolls within 200 px of the viewport (`mount.ts:89`). **0 bytes** added to the `start` bundle.
- **AI Agent / MCP Leverage:**
  - Because the format is plain Markdown—exactly like `chart` (`backend/convex/lib/mcp/protocol.ts:26-44`)—add one short grammar example to `INSTRUCTIONS` in `protocol.ts`.
  - AI agents immediately gain the ability to draft branching scenes, audit character voice consistency across pages, translate lines into target locales, or extract VO recording sheets directly via `get_article` / `update_article` with zero new write tools.
- **Dependencies & Composability:** Completely standalone. Pairs cleanly with `#1` (resolving `ASH_MONK` speaker tags to Character entity pages and surfacing *"Scenes featuring this character"*) and `#4` (flagging undefined speakers or dead flags in Continuity Check).

---

### `#8` — Asset & Media Production Tracker

**One-line pitch:** Track 3D, 2D, audio, VFX, and shader asset specs, target vs. actual technical budgets (tris, textures, LUFS), engine paths, and preview media on an opt-in side table—without turning Selfbound into a binary DAM.

- **Priority / Value Tier:** Medium | **Effort:** `M` (3–5d)
- **What Problem It Solves:** In solo/small indie games, art and audio work creates dozens of recurring technical details that don't fit cleanly in prose: *"Where is this file in the Godot/Unreal repo? Is the boss mesh under 18k tris? Are LOD0–LOD2 exported? Is the combat loop mastered to -14 LUFS? Which turnaround image is current?"* Without structured fields, budget regressions slip into builds and neither humans nor CI scripts can query asset compliance.
- **Proposed UX & Keyboard Flow:**
  - Opt-in per team (`teams.assets: boolean`, refused on `wiki: 'only'`).
  - On `IssuePage.svelte` (following the exact layout pattern of `IssuePublic.svelte` and `IssueKnowledge.svelte`), an optional **"Asset Spec"** card lets the owner attach specs to any asset issue:
    - Kind (`3d_model`, `sprite`, `texture`, `animation`, `audio_sfx`, `music`, `vfx`, `ui`, `shader`), engine/repo path (`res://art/boss/hammer_warden.glb`, one-click copy), pipeline stage note, and structured **Budget vs. Actual** rows (e.g., `Tris: 16,420 / 18,000 ✓`, `Tex: 2048 / 2048 ✓`, `LUFS: -11.2 / -14.0 ⚠`).
    - Preview strip reusing existing uploaded images (`files` / `ImageViewer` Lightbox) plus Drive video turntable embeds (and optional Sketchfab/Audio preview link—note: any new embedded iframe host requires an explicit addition to `frame-src` in `app/index.html:8`).
  - Dedicated lightweight filtered view `/team/KEY/assets` (shortcut `G V` — *Vault/Assets*, or filter chip on Issues/Projects) showing a fast visual gallery/table of all issues that carry an `assetSpecs` row, filterable by asset kind and **Over Budget** warnings.
- **Data Model & Backend Impact:**
  - **Impact on `issues` table:** None (strictly separate side table, identical to `publicCards` and `issueTests`).
  - New `assetSpecs` table: `{ issueId, teamId, kind, enginePath?, sourceFile?, budgets: [{ metric, target, actual?, unit? }], previewTokens?: string[], licenseNote?, updatedAt, updatedBy }`, indexed by `by_issue`, `by_team_kind` (`teamId`, `kind`).
  - Lifecycle hooks: `moveAssetSpec` in `backend/convex/ops/move.ts:96-97`, `purgeAssetSpec` in `backend/convex/ops/issues.ts:575-582`, `syncFileRefs` for `previewTokens`.
  - `EXPORT_TABLES`: add `assetSpecs`; render an `## Asset spec` section in `core/src/export/markdown.ts:246-256`.
- **Bundle & Performance Impact:** Own lazy chunk (`pages.assets` + `core/src/app/assets.ts`, excluded from `start` in `app/vite.config.ts`). `IssueAssetSpec.svelte` loads inside the already-lazy `pages.issue` chunk only when `team.assets` is enabled, subscribing after the open frame (same `requestAnimationFrame` pattern as `IssueKnowledge.svelte:25-33`). Zero `start` bundle impact.
- **AI Agent / MCP Leverage:**
  - Expose optional `assetSpec` on `get_issue`, `create_issues`, and `update_issue` (exactly like `publicCard` and `testSteps`/`testingNotes` in `backend/convex/ops/mcp.ts:808-820`), plus `list_assets` (`team`, `kind?`, `overBudgetOnly?`).
  - Unlocks CI/agent automation: a local Blender/Godot/Unreal validation script or coding agent inspects exported `.glb`/`.ogg`/`.png` files, updates `actual` metrics via MCP, and flags over-budget assets before `in_review` testing.
- **Dependencies & Composability:** Standalone. Composes naturally with `#5` (over-budget asset count on Milestone Readiness) and `#6` (asset preview & budget check inside Testing Protocol).

---

### `#9` — In-World Timeline & Narrative Chronology View

**One-line pitch:** A horizontal, zoomable in-world chronology view (`/team/KEY/timeline`) supporting fictional eras or historical years, swimlanes by faction/act/region, and instant plot-hole date checking.

- **Priority / Value Tier:** Specialized | **Effort:** `M` (3–5d)
- **What Problem It Solves:** Real-world roadmap dates (`2027-Q1`) cannot represent story time (`Age of Ash, Year 142`, `Act I · Day 3`, or historical `1348-06`). When writing multi-act RPGs, mysteries, or historical games, solo writers constantly lose track of character ages, travel times, and overlapping faction events across wiki pages.
- **Proposed UX & Keyboard Flow:**
  - Opt-in per team (`teams.timeline: boolean`, requires `team.wiki`), route `/team/KEY/timeline`, shortcut `G C` (*Chronology*).
  - Reuses the clean horizontal axis + sticky swimlane architecture proven in `ProgressView.svelte` (`app/src/pages/roadmap/ProgressView.svelte`), adapted to customizable eras (ordered sequence of named eras with integer/decimal/historical-date positions) instead of calendar quarters.
  - Swimlanes groupable by **Era**, **Act / Project**, **Topic**, or (with `#1`) **Faction / Location / Character**.
  - Clicking an event opens its linked Wiki page or Quest issue in a side panel (`DetailController.beside` / article preview).
  - Keyboard: `J`/`K` step swimlanes/events, `←`/`→` step chronologically, `+`/`-` zoom era scale, `N` create new timeline event, `C` toggle `canon`-only filter (when `#3` is enabled).
- **Data Model & Backend Impact:**
  - **Impact on `issues` table:** None.
  - New `timelineEras` table: `{ teamId, name, order, hue?, description? }`, indexed by `by_team`.
  - New `timelineEvents` table: `{ teamId, eraId?, sortKey: number, displayDate: string, endSortKey?, title, summary?, lane?, articleId?, issueId?, projectId?, updatedAt, updatedBy }`, indexed by `by_team_sort` (`teamId`, `sortKey`), `by_article`, `by_issue`.
  - Cleanup hooks in `purgeArticle` and `purgeIssue` (unlink rather than delete, matching `unlinkIssueDecisions` in `ops/decisions.ts:380-387`).
  - `EXPORT_TABLES`: add `timelineEras`, `timelineEvents`.
- **Bundle & Performance Impact:** Own lazy chunk (`pages.timeline` + `core/src/app/timeline.ts`, excluded from `start` in `app/vite.config.ts`). Pure CSS/SVG bars (no charting library). Zero `start` bundle cost.
- **AI Agent / MCP Leverage:**
  - Adds MCP tools `list_timeline` (`team`, `era?`, `lane?`, `articleId?`), `create_timeline_event`, `update_timeline_event`, `delete_timeline_event`.
  - Agents can query the full chronology in one call to check temporal consistency (*"Does any event involving Character X occur before their birth year or after their death event?"*).
- **Dependencies & Composability:** Standalone. Pairs cleanly with `#1` (Character/Faction swimlanes), `#3` (showing `canon` vs `disputed` event badges), and `#4` (automated chronology paradox detection).

---

### `#10` — Playtest Feedback & External Bug Intake Pipeline

**One-line pitch:** A token-scoped, rate-limited intake endpoint (`POST /intake/<teamKey>`) and MCP batch-triage helper that channels Steam/itch/Discord playtester reports straight into Selfbound's `triage` + `inboxEntries` queue.

- **Priority / Value Tier:** Specialized | **Effort:** `S` (1–2d)
- **What Problem It Solves:** When a solo developer runs a closed playtest or Steam Next Fest demo, bug reports and F8 in-game feedback arrive across Discord, email, and crash logs with inconsistent hardware info and massive duplication. Selfbound deliberately has one owner and no guest accounts (`docs/decisions.md:6-17`), so testers cannot log in—yet `triage` + `inboxEntries` + AI deduplication (`add_relations` `duplicate_of`) is already built to process incoming work fast (`1` accept, `2` duplicate, `3` decline in `core/src/app/actions.ts:258-274`).
- **Proposed UX & Keyboard Flow:**
  - Opt-in per team in Team Settings → **Playtest Intake**: generate a revocable, team-scoped intake token (hashed SHA-256 like agent keys, capped at strict rate limits e.g. 30/min, 500/day, with optional default label `"Playtest"` and max body size 16 KB).
  - Incoming `POST /intake/<teamKey>` payloads (`title`, `description`, `build?`, `platform?`, `fps?`, `saveHash?`, `reporterTag?`, optional screenshot upload) create a `triage` issue with a clean `[!INFO] Playtest report` metadata header and open an `inboxEntries` item so it lands straight in the owner's split Inbox/Triage flow—zero new pages required!
  - In Triage (`G T`), existing `1` (Accept), `2` (Mark as duplicate), and `3` (Decline) keys work unchanged.
- **Data Model & Backend Impact:**
  - **Impact on `issues` table:** None.
  - New `intakeTokens` table: `{ teamId, name, keyHash, keyPrefix, defaultLabelId?, rateLimitPerDay, active, createdAt, revokedAt?, lastUsedAt? }` (omitted from `EXPORT_TABLES` as a secret, matching `oauthTokens` / `agents.keyHash` in `backend/convex/shared/export.ts:59-61`).
  - One new HTTP route in `backend/convex/http.ts` reusing existing SHA-256 token verification (`ops/agents.ts`) and `createIssuesCore` (`ops/issues.ts`) with actor `{ kind: 'system' }` (or new actor kind only if needed—reusing `{ kind: 'system' }` avoids any schema enum migration!).
  - `EXPORT_TABLES`: None (resulting issues export normally).
- **Bundle & Performance Impact:** Zero `start` bundle impact; UI is a small panel inside the already-lazy `pages/settings/TeamDetail.svelte` chunk.
- **AI Agent / MCP Leverage:**
  - Zero new MCP read tools needed (`list_issues` `filter: "triage"` + `list_inbox` already surface incoming reports!).
  - Agents run a triage-prep pass: cluster incoming playtest reports by build/symptom, link duplicates via `add_relations` (`duplicate_of`), attach reproduction steps to `[!AGENT]`, and surface only clean, deduplicated bugs for the owner's 10-second `1`/`2`/`3` triage sweep.
- **Dependencies & Composability:** Standalone. Pairs directly with `#6` (linking playtest intake reports to a matching `playtestBuilds` tag).

---

## 6. Recommended Picking Bundles & Sequencing

### Quick Comparison Matrix

| # | Proposal | Priority | Effort | Schema Change | Bundle Risk | Standalone? | Best Paired With |
|---|---|---|---|---|---|---|---|
| **#1** | Typed Story & World Entities on Wiki | High | `M` (3–5d) | New side tables (`articleEntities`, `articleSchemas`, `articleEdges`) | None (in `wiki` chunk) | Yes | `#2`, `#3`, `#4`, `#7` |
| **#2** | Interactive Story, Quest & Dependency Graph | High | `L` (1–2w) | None (opt-in `teams.graph` flag) | Low (lazy chunk, custom Canvas/SVG) | Yes | `#1`, `#3`, `#5` |
| **#3** | Lore Canon & Historical Fact-Check Layer | High | `S` (1–2d) | Side table `articleCanon` + optional fields on `articleSources` & `decisions` | None (in `wiki` chunk) | Yes | `#1`, `#4`, `#9` |
| **#4** | World-Bible Consistency & Continuity Checker | High | `M` (3–5d) | None (read-only audit + `get_article` backlinks fix) | None (lazy drawer/page) | Yes | `#1`, `#3`, `#5`, `#9` |
| **#5** | Vertical-Slice & Milestone Readiness View | High | `M` (3–5d) | Side table `projectCriteria` | None (in `roadmap` chunk) | Yes | `#3`, `#4`, `#6`, `#8` |
| **#6** | Playtest Build & QA Regression Matrix | High | `M` (3–5d) | Side tables `playtestBuilds`, `playtestResults` + `teams.testingStateIds` | None (in `testing` chunk) | Yes | `#5`, `#10` |
| **#7** | Cutscene, Dialogue & Branching Script Pipeline | Medium | `M` (3–5d) | None (Markdown fence renderer) | None (lazy visual block) | Yes | `#1`, `#4` |
| **#8** | Asset & Media Production Tracker | Medium | `M` (3–5d) | Side table `assetSpecs` | None (lazy `assets` + `issue` chunk) | Yes | `#5`, `#6` |
| **#9** | In-World Timeline & Narrative Chronology View | Specialized | `M` (3–5d) | Side tables `timelineEras`, `timelineEvents` | None (lazy `timeline` chunk) | Yes | `#1`, `#3`, `#4` |
| **#10** | Playtest Feedback & External Bug Intake | Specialized | `S` (1–2d) | Secret table `intakeTokens` + HTTP endpoint | None (in `settings` chunk) | Yes | `#6` |

> **Immediate zero-regret quick win regardless of bundle:** Even before picking a bundle, fixing `get_article` in `backend/convex/ops/mcp.ts:1431-1467` to return `articleLinks` backlinks (part of `#4`) and adding `testingStateIds` so custom QA workflow states enter Testing (part of `#6`) remove two concrete codebase rough edges in < 1 day.

---

### Bundle A — Narrative, Lore & Historical Worldbuilding First

**Selection:** **`#1` + `#3` + `#4`** *(optional add-ons: **`#7`** for dialogue scripts, **`#9`** for chronology)*
- **Best for:** Pre-production, story-heavy RPGs, historically grounded worlds, and heavy AI co-writing/research.
- **Why this sequence works:**
  1. Ship **`#3` (S)** first to establish canon vs. draft hygiene and upgrade `articleSources` for AI fact-checking.
  2. Ship **`#1` (M)** next so Characters, Factions, Quests, and Locations have typed fields and edges.
  3. Ship **`#4` (M)** third to unlock `get_article` backlinks and automated continuity linting across typed entities and canon statuses.
  4. Layer **`#7`** (dialogue block) or **`#9`** (timeline) once active scriptwriting starts.

### Bundle B — Vertical Slice & Playtest Quality

**Selection:** **`#5` + `#6` + `#8`** *(optional add-on: **`#10`** before closed/Steam playtests)*
- **Best for:** Active gameplay production heading toward a playable vertical slice, demo, or Early Access milestone (like the `EMB` Emberfall scenario in `backend/convex/seed.ts:387-455`).
- **Why this sequence works:**
  1. Ship **`#5` (M)** to turn existing Projects + Roadmap + Decisions + Testing into one Milestone Readiness gate.
  2. Ship **`#6` (M)** to support custom playtest workflow states and multi-platform build regression matrices.
  3. Ship **`#8` (M)** to track 3D/art/audio technical budgets and engine paths directly on asset issues.
  4. Add **`#10` (S)** right before opening external playtests so tester bug reports flow straight into Triage.

### Bundle C — Full Solo Indie Studio (Phased Sequencing)

If building the full suite over time without disrupting Selfbound's core polish:

- **Wave 1 — Foundations & High-Leverage Quick Wins (~2 weeks):** **`#3`** (Lore Canon & Fact-Check) → **`#1`** (Typed World Entities) → **`#5`** (Milestone Readiness Gate). Establishes both the narrative bible schema and the milestone shipping gate with zero bundle risk.
- **Wave 2 — Verification, Quality & Scripts (~2–3 weeks):** **`#4`** (Continuity Checker + MCP backlinks) → **`#6`** (Playtest Build Matrix + custom QA states) → **`#7`** (Dialogue Visual Block). Closes the AI verification and playtest loops.
- **Wave 3 — Visual Synthesis & Production Scale (~2–3 weeks):** **`#2`** (Interactive Story & Dependency Graph) → **`#8`** (Asset Production Tracker) → **`#9`** (In-World Timeline) & **`#10`** (External Playtest Intake) as needed for the game's genre and launch phase.
