// Testing protocol page of a team (/team/KEY/testing, SELF-117): review queue docked onto the
// team's `in_review` issues, with checkable test steps, extracted screenshots, and 3 verdicts
// (Approve -> done, Needs rework -> warning comment + todo, Skip -> end of session queue).
// Own chunk (app.loadTesting), subscribed only while the page is open.
import { api } from '@selfbound/backend/api';
import type { Id } from '@selfbound/backend/dataModel';
import { extractMarkdownImages, type TestStep } from '@selfbound/backend/shared/review';
import { actorName } from '../format.ts';
import { msg, t } from '../i18n.ts';
import { Slice } from '../observable.ts';
import type { Page } from '../route.ts';
import { workflowsOf } from '../workflow.ts';
import type { CommentDoc, DetailDoc, Issue, IssueId, LabelDoc, ProjectDoc, PullRequestInfo, TeamDoc } from '../types.ts';
import { registerAction } from './actions.ts';
import type { App } from './index.ts';

export interface TestingPlanSummary {
  issueId: IssueId;
  steps: TestStep[];
  notes: string | null;
  updatedAt: number;
}

export interface TestingQueueItem {
  id: IssueId;
  key: string;
  issue: Issue;
  projectId: string | null;
  projectName: string | null;
  labels: LabelDoc[];
  steps: TestStep[];
  stepsDone: number;
  stepsTotal: number;
  notes: string | null;
  skipped: boolean;
}

export interface TestingGroup {
  key: string;
  projectId: string | null;
  projectName: string;
  skipped: boolean;
  items: TestingQueueItem[];
}

export interface TestingScreenshot {
  src: string;
  alt: string;
  source: 'notes' | 'description' | 'comment';
}

export interface TestingComment {
  id: string;
  body: string;
  authorName: string;
  createdAt: number;
}

export interface TestingSessionItem {
  id: IssueId;
  key: string;
  title: string;
  verdict: 'approved' | 'rework';
  at: number;
}

export interface TestingActiveView {
  item: TestingQueueItem;
  detailLoading: boolean;
  description: string;
  steps: TestStep[];
  notes: string | null;
  screenshots: TestingScreenshot[];
  comments: TestingComment[];
  pullRequests: PullRequestInfo[];
}

export interface TestingState {
  team: string | null;
  teamName: string;
  enabled: boolean;
  wikiOnly: boolean;
  plansLoaded: boolean;
  projectId: string | null;
  query: string;
  projects: ProjectDoc[];
  groups: TestingGroup[];
  queue: TestingQueueItem[];
  totalInReview: number;
  selectedId: IssueId | null;
  active: TestingActiveView | null;
  sessionChecked: TestingSessionItem[];
  /** On narrow screens, whether the review card covers the queue list */
  mobileDetail: boolean;
  reworkOpen: boolean;
  reworkNote: string;
  /** Bumped whenever rework opens via button or key 2 so the UI focuses the input */
  reworkFocusTick: number;
  busy: boolean;
}

const INITIAL: TestingState = {
  team: null,
  teamName: '',
  enabled: false,
  wikiOnly: false,
  plansLoaded: false,
  projectId: null,
  query: '',
  projects: [],
  groups: [],
  queue: [],
  totalInReview: 0,
  selectedId: null,
  active: null,
  sessionChecked: [],
  mobileDetail: false,
  reworkOpen: false,
  reworkNote: '',
  reworkFocusTick: 0,
  busy: false,
};

function requestId(prefix: string) {
  return `${prefix}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`;
}

function priorityRank(p: number) {
  return p === 0 ? 5 : p;
}

/** Collects unique screenshots from testing notes, issue description and non-deleted comments. */
export function collectScreenshots(notes: string | null, description: string, comments: readonly CommentDoc[]): TestingScreenshot[] {
  const seen = new Set<string>();
  const out: TestingScreenshot[] = [];
  const push = (text: string | null | undefined, source: TestingScreenshot['source']) => {
    if (!text) return;
    for (const img of extractMarkdownImages(text)) {
      if (seen.has(img.src)) continue;
      seen.add(img.src);
      out.push({ src: img.src, alt: img.alt, source });
    }
  };
  push(notes, 'notes');
  push(description, 'description');
  for (const c of comments) {
    if (c.deletedAt === undefined) push(c.body, 'comment');
  }
  return out;
}

export class TestingController {
  readonly state = new Slice<TestingState>(INITIAL);
  #teamKey: string | null = null;
  #plans = new Map<string, TestingPlanSummary>();
  #plansLoaded = false;
  #projectId: string | null = null;
  #query = '';
  #selectedId: IssueId | null = null;
  #pendingKey: string | null = null;
  #queueIds = new Set<IssueId>();
  #skipped: IssueId[] = [];
  #sessionChecked: TestingSessionItem[] = [];
  #mobileDetail = false;
  #reworkOpen = false;
  #reworkNote = '';
  #reworkFocusTick = 0;
  #restoreRework: { id: IssueId; note: string; openMobile: boolean } | null = null;
  #busy = false;
  #plansWatch: { teamId: Id<'teams'>; release: () => void; stop: () => void } | null = null;
  #detailWatch: { id: IssueId; unsub: () => void } | null = null;
  #mobileHold: (() => void) | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private app: App) {}

  onPage(page: Page) {
    if (page.name === 'testing') this.#enter(page.team, page.key);
    else if (page.name !== 'issue') this.#leave();
  }

  team(): TeamDoc | null {
    if (!this.#teamKey) return null;
    return this.app.store.meta.get()?.teams.find((x) => x.key === this.#teamKey) ?? null;
  }

  onIssues(ids: ReadonlySet<IssueId>) {
    const team = this.team();
    if (!team || this.app.nav.page.get().name !== 'testing') return;
    for (const id of ids) {
      if (this.#queueIds.has(id)) return this.#schedule();
      const issue = this.app.store.get(id);
      if (!issue || issue.teamId === team._id) return this.#schedule();
    }
  }

  onMeta() {
    if (!this.#teamKey) return;
    this.#subscribePlans();
    this.#schedule();
  }

  onAgents() {
    if (!this.#teamKey) return;
    this.#schedule();
  }

  #schedule() {
    this.#timer ??= setTimeout(() => {
      this.#timer = null;
      this.#recompute();
    }, 0);
  }

  #enter(key: string, issueKey?: string) {
    const teamChanged = this.#teamKey !== key;
    this.#teamKey = key;
    if (teamChanged) {
      this.#plans = new Map();
      this.#plansLoaded = false;
      this.#projectId = null;
      this.#query = '';
      this.#selectedId = null;
      this.#skipped = [];
      this.#sessionChecked = [];
      this.#reworkOpen = false;
      this.#reworkNote = '';
      this.#setMobileDetail(false);
    }
    if (issueKey) {
      this.#pendingKey = issueKey.toUpperCase();
      const found = this.app.store.byKey(issueKey);
      if (found) {
        this.#selectedId = found._id;
        this.#pendingKey = null;
        this.#setMobileDetail(true);
      }
    }
    this.#subscribePlans();
    this.#recompute();
  }

  #leave() {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    this.#stopPlansWatch();
    this.#stopDetailWatch();
    this.#releaseMobileHold();
    this.#teamKey = null;
    this.#plans = new Map();
    this.#plansLoaded = false;
    this.#selectedId = null;
    this.#pendingKey = null;
    this.#queueIds.clear();
    this.#reworkOpen = false;
    this.#reworkNote = '';
    this.#restoreRework = null;
    this.#mobileDetail = false;
    this.#busy = false;
    if (this.state.get().team !== null) this.state.set(INITIAL);
  }

  #inReviewCache: { teamId: string; version: number; items: Issue[] } | null = null;

  #subscribePlans() {
    const team = this.team();
    if (!team) return;
    if (this.#plansWatch?.teamId === team._id) return;
    this.#stopPlansWatch();
    const { slice, release } = this.app.store.watch(api.testing.plans, { teamId: team._id, inReviewOnly: true });
    const update = () => {
      const rows = slice.get();
      if (!rows) return;
      this.#plans = new Map(rows.map((r) => [r.issueId as string, r as TestingPlanSummary]));
      this.#plansLoaded = true;
      this.#recompute();
    };
    const stop = slice.subscribe(update);
    this.#plansWatch = { teamId: team._id, release, stop };
    update();
  }

  #stopPlansWatch() {
    if (!this.#plansWatch) return;
    this.#plansWatch.stop();
    this.#plansWatch.release();
    this.#plansWatch = null;
  }

  #watchActiveDetail(id: IssueId | null) {
    if (this.#detailWatch?.id === id) return;
    this.#stopDetailWatch();
    if (!id) return;
    const unsub = this.app.store.watchDetail(id, () => this.#recompute());
    this.#detailWatch = { id, unsub };
  }

  #stopDetailWatch() {
    if (!this.#detailWatch) return;
    this.#detailWatch.unsub();
    this.#detailWatch = null;
  }

  #releaseMobileHold() {
    if (!this.#mobileHold) return;
    const fn = this.#mobileHold;
    this.#mobileHold = null;
    fn();
  }

  #setMobileDetail(open: boolean) {
    this.#mobileDetail = open;
    if (open && this.app.mobile.get() && !this.#mobileHold) {
      this.#mobileHold = this.app.nav.hold(() => {
        this.#mobileHold = null;
        this.#mobileDetail = false;
        this.#reworkOpen = false;
        this.#recompute();
      });
    } else if (!open) {
      this.#releaseMobileHold();
    }
  }

  #recompute() {
    const team = this.team();
    const meta = this.app.store.meta.get();
    const agents = this.app.store.agents.get();
    const projects = team ? (meta?.projects ?? []).filter((p) => p.teamId === team._id).sort((a, b) => a.order - b.order) : [];
    const projectMap = new Map(projects.map((p) => [p._id as string, p]));
    const labelMap = new Map((meta?.labels ?? []).map((l) => [l._id as string, l]));

    if (this.#projectId && !projectMap.has(this.#projectId)) this.#projectId = null;

    const version = this.app.store.version.get();
    let allInReview: Issue[];
    if (!team) {
      allInReview = [];
    } else if (this.#inReviewCache?.teamId === team._id && this.#inReviewCache.version === version) {
      allInReview = this.#inReviewCache.items;
    } else {
      allInReview = this.app.store
        .all()
        .filter((i) => i.teamId === team._id && i.status === 'in_review' && i.deletedAt === undefined && i.snoozedUntil === undefined && !i.pending);
      this.#inReviewCache = { teamId: team._id, version, items: allInReview };
    }

    // Drop skipped ids that are no longer in_review.
    const inReviewIds = new Set(allInReview.map((i) => i._id));
    if (this.#skipped.some((id) => !inReviewIds.has(id))) {
      this.#skipped = this.#skipped.filter((id) => inReviewIds.has(id));
    }

    // Resolve pending deep-link key once issues arrive.
    if (this.#pendingKey) {
      const hit = allInReview.find((i) => i.key.toUpperCase() === this.#pendingKey);
      if (hit) {
        this.#selectedId = hit._id;
        this.#pendingKey = null;
        this.#setMobileDetail(true);
      }
    }

    const q = this.#query.trim().toLowerCase();
    const filtered = allInReview.filter((issue) => {
      if (this.#projectId && issue.projectId !== this.#projectId) return false;
      if (!q) return true;
      const plan = this.#plans.get(issue._id);
      const proj = issue.projectId ? projectMap.get(issue.projectId)?.name : '';
      return (
        issue.key.toLowerCase().includes(q) ||
        issue.title.toLowerCase().includes(q) ||
        (proj && proj.toLowerCase().includes(q)) ||
        (plan?.notes && plan.notes.toLowerCase().includes(q)) ||
        (plan?.steps.some((s) => s.text.toLowerCase().includes(q)) ?? false)
      );
    });

    const skippedSet = new Set(this.#skipped);
    const toItem = (issue: Issue): TestingQueueItem => {
      const plan = this.#plans.get(issue._id);
      const steps = plan?.steps ?? [];
      return {
        id: issue._id,
        key: issue.key,
        issue,
        projectId: issue.projectId ?? null,
        projectName: issue.projectId ? (projectMap.get(issue.projectId)?.name ?? null) : null,
        labels: issue.labelIds.map((id) => labelMap.get(id)).filter((l): l is LabelDoc => !!l),
        steps,
        stepsDone: steps.filter((s) => s.done).length,
        stepsTotal: steps.length,
        notes: plan?.notes ?? null,
        skipped: skippedSet.has(issue._id),
      };
    };

    const sortItems = (a: TestingQueueItem, b: TestingQueueItem) =>
      priorityRank(a.issue.priority) - priorityRank(b.issue.priority) || b.issue.updatedAt - a.issue.updatedAt;

    const regular = filtered.filter((i) => !skippedSet.has(i._id)).map(toItem);
    const skippedItems = this.#skipped
      .map((id) => filtered.find((i) => i._id === id))
      .filter((i): i is Issue => !!i)
      .map(toItem);

    // Group non-skipped items by project order (no project last), then skipped section at the end.
    const byProject = new Map<string, TestingQueueItem[]>();
    for (const item of regular) {
      const key = item.projectId ?? '__none__';
      const list = byProject.get(key) ?? [];
      list.push(item);
      byProject.set(key, list);
    }

    const groups: TestingGroup[] = [];
    for (const project of projects) {
      const list = byProject.get(project._id);
      if (!list?.length) continue;
      list.sort(sortItems);
      groups.push({ key: project._id, projectId: project._id, projectName: project.name, skipped: false, items: list });
    }
    const noProject = byProject.get('__none__');
    if (noProject?.length) {
      noProject.sort(sortItems);
      groups.push({ key: '__none__', projectId: null, projectName: t('No project'), skipped: false, items: noProject });
    }
    if (skippedItems.length > 0) {
      groups.push({ key: '__skipped__', projectId: null, projectName: t('Skipped'), skipped: true, items: skippedItems });
    }

    const queue = groups.flatMap((g) => g.items);
    this.#queueIds = new Set(queue.map((q) => q.id));

    if (this.#restoreRework) {
      const { id, note, openMobile } = this.#restoreRework;
      if (queue.some((qItem) => qItem.id === id)) {
        this.#selectedId = id;
        this.#reworkOpen = true;
        this.#reworkNote = note;
        this.#reworkFocusTick++;
        if (openMobile) this.#setMobileDetail(true);
        this.#restoreRework = null;
      } else {
        const live = this.app.store.get(id);
        if (!live || live.status !== 'in_review' || live.deletedAt !== undefined) this.#restoreRework = null;
      }
    }

    let selectedId = this.#selectedId;
    if (selectedId && !queue.some((qItem) => qItem.id === selectedId)) {
      selectedId = queue[0]?.id ?? null;
      this.#selectedId = selectedId;
      this.#reworkOpen = false;
      this.#reworkNote = '';
      if (!selectedId) this.#setMobileDetail(false);
    } else if (!selectedId && queue.length > 0) {
      selectedId = queue[0]!.id;
      this.#selectedId = selectedId;
    }

    this.#watchActiveDetail(selectedId);

    let active: TestingActiveView | null = null;
    if (selectedId) {
      const item = queue.find((x) => x.id === selectedId);
      if (item) {
        const detail: DetailDoc | null | undefined = this.app.store.detail(selectedId);
        const steps = detail?.testPlan?.steps ?? item.steps;
        const notes = detail?.testPlan ? detail.testPlan.notes : item.notes;
        const description = detail?.body.markdown ?? '';
        const rawComments = detail?.comments ?? [];
        const comments: TestingComment[] = rawComments
          .filter((c) => c.deletedAt === undefined)
          .map((c) => ({
            id: String(c._id),
            body: c.body,
            authorName: c.authorName ?? actorName(c.author, agents),
            createdAt: c.createdAt,
          }));
        const screenshots = collectScreenshots(notes, description, rawComments);
        active = {
          item: { ...item, steps, stepsDone: steps.filter((s) => s.done).length, stepsTotal: steps.length, notes },
          detailLoading: detail === undefined,
          description,
          steps,
          notes,
          screenshots,
          comments,
          pullRequests: detail?.pullRequests ?? [],
        };
      }
    }

    this.state.set({
      team: this.#teamKey,
      teamName: team?.name ?? this.#teamKey ?? '',
      enabled: team?.testing === true && team?.wiki !== 'only',
      wikiOnly: team?.wiki === 'only',
      plansLoaded: this.#plansLoaded,
      projectId: this.#projectId,
      query: this.#query,
      projects,
      groups,
      queue,
      totalInReview: allInReview.length,
      selectedId,
      active,
      sessionChecked: this.#sessionChecked,
      mobileDetail: this.#mobileDetail,
      reworkOpen: this.#reworkOpen,
      reworkNote: this.#reworkNote,
      reworkFocusTick: this.#reworkFocusTick,
      busy: this.#busy,
    });
  }

  // ---------------------------------------------------------------- Filters & Selection

  setProject(projectId: string | null) {
    const next = projectId || null;
    if (this.#projectId === next) return;
    this.#projectId = next;
    this.#recompute();
  }

  setQuery(query: string) {
    if (this.#query === query) return;
    this.#query = query;
    this.#recompute();
  }

  select(id: IssueId, opts: { openMobile?: boolean } = {}) {
    this.#restoreRework = null;
    if (this.#selectedId !== id) {
      this.#selectedId = id;
      this.#reworkOpen = false;
      this.#reworkNote = '';
    }
    if (opts.openMobile) this.#setMobileDetail(true);
    this.#recompute();
  }

  closeMobileDetail() {
    this.#reworkOpen = false;
    this.#setMobileDetail(false);
    this.#recompute();
  }

  step(delta: 1 | -1) {
    const { queue, selectedId } = this.state.get();
    if (queue.length === 0) return;
    this.app.cues.emit('tap');
    const i = selectedId ? queue.findIndex((x) => x.id === selectedId) : -1;
    const next = i < 0 ? (delta > 0 ? queue[0]! : queue.at(-1)!) : queue[Math.max(0, Math.min(queue.length - 1, i + delta))]!;
    if (next.id !== selectedId) {
      this.#selectedId = next.id;
      this.#reworkOpen = false;
      this.#reworkNote = '';
      this.#recompute();
    }
  }

  openIssue() {
    const id = this.state.get().selectedId;
    if (id) this.app.openIssue(id);
  }

  // ---------------------------------------------------------------- Test steps

  async toggleStep(stepId: string, done?: boolean) {
    const active = this.state.get().active;
    const team = this.team();
    if (!active || !team) return;
    const step = active.steps.find((s) => s.id === stepId);
    if (!step) return;
    const nextDone = done ?? !step.done;
    const issueId = active.item.id;
    this.app.cues.emit(nextDone ? 'toggleOn' : 'toggleOff');
    try {
      await this.app.store.call(
        api.testing.toggleStep,
        { issueId, stepId, done: nextDone },
        (store) => {
          const plans = store.getQuery(api.testing.plans, { teamId: team._id, inReviewOnly: true });
          if (plans) {
            store.setQuery(
              api.testing.plans,
              { teamId: team._id, inReviewOnly: true },
              plans.map((p) => (p.issueId === issueId ? { ...p, steps: p.steps.map((s) => (s.id === stepId ? { ...s, done: nextDone } : s)) } : p)),
            );
          }
          const detail = store.getQuery(api.issues.detail, { id: issueId });
          if (detail?.testPlan) {
            store.setQuery(api.issues.detail, { id: issueId }, {
              ...detail,
              testPlan: { ...detail.testPlan, steps: detail.testPlan.steps.map((s) => (s.id === stepId ? { ...s, done: nextDone } : s)) },
            });
          }
        },
      );
    } catch (error) {
      this.app.toasts.error(t('Test step not updated'), error);
    }
  }

  // ---------------------------------------------------------------- Verdicts

  async approve() {
    const active = this.state.get().active;
    if (!active || this.#busy) return;
    const { item } = active;
    const nextId = this.#nextIdAfter(item.id);
    this.#busy = true;
    this.#reworkOpen = false;
    this.#reworkNote = '';
    this.#recompute();
    try {
      const meta = this.app.store.meta.get();
      const doneState = workflowsOf(meta).forStatus(item.issue.teamId, 'done');
      const now = Date.now();
      await this.app.store.call(
        api.testing.approve,
        { issueId: item.id, requestId: requestId('test-approve') },
        (store) => {
          const bucket = store.getQuery(api.issues.bucket, { bucket: item.issue.bucket });
          if (bucket) {
            store.setQuery(
              api.issues.bucket,
              { bucket: item.issue.bucket },
              bucket.map((doc) =>
                doc._id === item.id
                  ? { ...doc, status: 'done' as const, ...(doneState ? { stateId: doneState._id } : {}), completedAt: now, updatedAt: now }
                  : doc,
              ),
            );
          }
        },
      );
      this.app.cues.emit('success');
      this.#recordChecked(item, 'approved');
      this.#selectedId = nextId;
      if (!nextId) this.#setMobileDetail(false);
      this.app.toasts.show(t('{key} approved', { key: item.key }));
    } catch (error) {
      this.app.toasts.error(t('Issue not approved'), error);
    } finally {
      this.#busy = false;
      this.#recompute();
    }
  }

  openRework() {
    const cur = this.state.get();
    if (!cur.active || this.#busy) return;
    this.#reworkOpen = true;
    this.#reworkFocusTick++;
    this.state.set({ ...cur, reworkOpen: true, reworkFocusTick: this.#reworkFocusTick });
  }

  closeRework() {
    if (!this.#reworkOpen) return;
    this.#reworkOpen = false;
    this.state.set({ ...this.state.get(), reworkOpen: false });
  }

  setReworkNote(value: string) {
    if (this.#reworkNote === value) return;
    this.#reworkNote = value;
    this.state.set({ ...this.state.get(), reworkNote: value });
  }

  async submitRework() {
    const active = this.state.get().active;
    const rawNote = this.#reworkNote;
    const note = rawNote.trim();
    if (!active || this.#busy) return;
    if (!note) {
      this.app.toasts.show(t('Add a short note explaining what needs rework.'), undefined, 'error');
      this.#reworkFocusTick++;
      this.#recompute();
      return;
    }
    const { item } = active;
    const nextId = this.#nextIdAfter(item.id);
    const wasMobileDetail = this.#mobileDetail;
    this.#busy = true;
    this.#recompute();
    try {
      const meta = this.app.store.meta.get();
      const todoState = workflowsOf(meta).forStatus(item.issue.teamId, 'todo');
      const now = Date.now();
      await this.app.store.call(
        api.testing.requestRework,
        { issueId: item.id, note, requestId: requestId('test-rework') },
        (store) => {
          const bucket = store.getQuery(api.issues.bucket, { bucket: item.issue.bucket });
          if (bucket) {
            store.setQuery(
              api.issues.bucket,
              { bucket: item.issue.bucket },
              bucket.map((doc) =>
                doc._id === item.id
                  ? { ...doc, status: 'todo' as const, ...(todoState ? { stateId: todoState._id } : {}), completedAt: undefined, updatedAt: now }
                  : doc,
              ),
            );
          }
        },
      );
      this.app.cues.emit('warning');
      this.#recordChecked(item, 'rework');
      if (this.#selectedId === item.id) {
        this.#reworkOpen = false;
        this.#reworkNote = '';
        this.#selectedId = nextId;
        if (!nextId) this.#setMobileDetail(false);
      }
      this.app.toasts.show(t('{key} sent back for rework', { key: item.key }));
    } catch (error) {
      // Restore the typed note (and mobile detail if it was open) only for the original issue
      // once rollback returns it to the queue.
      this.#restoreRework = { id: item.id, note: rawNote, openMobile: wasMobileDetail };
      this.app.toasts.error(t('Rework not saved'), error);
    } finally {
      this.#busy = false;
      this.#recompute();
    }
  }

  skip() {
    const { queue, selectedId } = this.state.get();
    if (!selectedId || queue.length === 0) return;
    this.app.cues.emit('tap');
    const currentIndex = queue.findIndex((x) => x.id === selectedId);
    const next = queue[currentIndex + 1]?.id ?? (queue.length > 1 ? queue[0]!.id : selectedId);
    this.#skipped = [...this.#skipped.filter((id) => id !== selectedId), selectedId];
    this.#reworkOpen = false;
    this.#reworkNote = '';
    this.#selectedId = next;
    this.#recompute();
  }

  async enableFeature() {
    const team = this.team();
    if (!team || team.wiki === 'only') return;
    try {
      await this.app.store.call(api.teams.update, { teamId: team._id, testing: true });
      this.app.cues.emit('toggleOn');
      this.app.toasts.show(t('Testing protocol turned on for {team}', { team: team.name }));
    } catch (error) {
      this.app.toasts.error(t('Team not updated'), error);
    }
  }

  #recordChecked(item: TestingQueueItem, verdict: 'approved' | 'rework') {
    this.#sessionChecked = [
      { id: item.id, key: item.key, title: item.issue.title, verdict, at: Date.now() },
      ...this.#sessionChecked.filter((x) => x.id !== item.id),
    ];
  }

  #nextIdAfter(id: IssueId): IssueId | null {
    const queue = this.state.get().queue;
    const i = queue.findIndex((x) => x.id === id);
    if (i < 0) return queue[0]?.id ?? null;
    return queue[i + 1]?.id ?? queue[i - 1]?.id ?? null;
  }
}

// ---------------------------------------------------------------- Testing page keyboard
// Registered only with this chunk (extension point registerAction).

const testingPage = (a: App) => a.nav.page.get().name === 'testing' && !!a.testingLoaded();
const testingReady = (a: App) => testingPage(a) && !!a.testing.state.get().active && !a.testing.state.get().reworkOpen && !a.testing.state.get().busy;

for (const action of [
  { id: 'testing.down', label: msg('Next issue to test'), section: 'Testing', keys: ['j', 'arrowdown'], hidden: true, when: (a) => testingPage(a) && !a.testing.state.get().reworkOpen, run: (a) => a.testing.step(1) },
  { id: 'testing.up', label: msg('Previous issue to test'), section: 'Testing', keys: ['k', 'arrowup'], hidden: true, when: (a) => testingPage(a) && !a.testing.state.get().reworkOpen, run: (a) => a.testing.step(-1) },
  { id: 'testing.approve', label: msg('Approve issue'), section: 'Testing', keys: ['1'], icon: 'check', keywords: 'approve ok pass done abnehmen freigeben', when: testingReady, run: (a) => void a.testing.approve() },
  { id: 'testing.rework', label: msg('Request rework'), section: 'Testing', keys: ['2'], icon: 'close', keywords: 'rework fail bug nachbesserung zurück', when: testingReady, run: (a) => a.testing.openRework() },
  { id: 'testing.skip', label: msg('Skip for now'), section: 'Testing', keys: ['3'], icon: 'chevronRight', keywords: 'skip later überspringen später', when: testingReady, run: (a) => a.testing.skip() },
  { id: 'testing.openIssue', label: msg('Open issue details'), section: 'Testing', keys: ['o'], icon: 'open', keywords: 'open issue details öffnen', when: testingReady, run: (a) => a.testing.openIssue() },
] as Parameters<typeof registerAction>[0][]) {
  registerAction(action);
}
