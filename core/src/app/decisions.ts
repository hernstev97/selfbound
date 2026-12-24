// Decisions page of a team (/team/KEY/decisions, SELF-117): open questions with concrete options,
// Markdown context (with screenshots), custom answer and note. Its own chunk (app.loadDecisions),
// subscribed only while the page is open.
import { api } from '@selfbound/backend/api';
import type { Id } from '@selfbound/backend/dataModel';
import { DECISION_LIMITS, type DecisionOption, type DecisionStatus } from '@selfbound/backend/shared/review';
import { actorName } from '../format.ts';
import { msg, t } from '../i18n.ts';
import { Slice } from '../observable.ts';
import type { Page } from '../route.ts';
import { OWNER_KIND, type Actor, type IssueId, type ProjectDoc, type TeamDoc } from '../types.ts';
import { registerAction } from './actions.ts';
import type { App } from './index.ts';

export type DecisionId = Id<'decisions'>;
export type DecisionFilter = 'open' | 'decided' | 'all';

export interface DecisionRow {
  _id: DecisionId;
  _creationTime: number;
  teamId: Id<'teams'>;
  projectId?: Id<'projects'>;
  issueId?: IssueId;
  title: string;
  context?: string;
  options: DecisionOption[];
  status: DecisionStatus;
  chosenOptionId?: string;
  customAnswer?: string;
  note?: string;
  decidedAt?: number;
  decidedBy?: Actor;
  createdBy: Actor;
  createdAt: number;
  updatedAt: number;
  issueIdentifier: string | null;
  issueTitle: string | null;
}

export interface DecisionView extends DecisionRow {
  projectName: string | null;
  authorName: string;
  deciderName: string | null;
}

export interface DecisionsState {
  team: string | null;
  teamName: string;
  enabled: boolean;
  loaded: boolean;
  filter: DecisionFilter;
  projectId: string | null;
  projects: ProjectDoc[];
  items: DecisionView[];
  counts: { open: number; decided: number; all: number; totalOpen: number };
  selectedId: DecisionId | null;
  selected: DecisionView | null;
  /** On narrow screens, whether the detail view covers the list */
  mobileDetail: boolean;
  /** Staged answer for the currently selected open decision */
  pickedOptionId: string | null;
  customAnswer: string;
  note: string;
  busy: boolean;
  /** "New decision" dialog is open */
  creating: boolean;
}

export interface CreateDecisionInput {
  title: string;
  context?: string;
  options: { id?: string; label: string; description?: string; recommended?: boolean }[];
  projectId?: Id<'projects'>;
  issueKey?: string;
}

const INITIAL: DecisionsState = {
  team: null,
  teamName: '',
  enabled: false,
  loaded: false,
  filter: 'open',
  projectId: null,
  projects: [],
  items: [],
  counts: { open: 0, decided: 0, all: 0, totalOpen: 0 },
  selectedId: null,
  selected: null,
  mobileDetail: false,
  pickedOptionId: null,
  customAnswer: '',
  note: '',
  busy: false,
  creating: false,
};

function requestId(prefix: string) {
  return `${prefix}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`;
}

export class DecisionsController {
  readonly state = new Slice<DecisionsState>(INITIAL);
  #raw: DecisionRow[] = [];
  #loaded = false;
  #teamKey: string | null = null;
  #teamId: Id<'teams'> | null = null;
  #filter: DecisionFilter = 'open';
  #projectId: string | null = null;
  #selectedId: DecisionId | null = null;
  #pendingDeepLinkId: string | null = null;
  #mobileDetail = false;
  #pickedOptionId: string | null = null;
  #customAnswer = '';
  #note = '';
  #busy = false;
  #creating = false;
  #watch: { teamId: Id<'teams'>; release: () => void; stop: () => void } | null = null;
  #mobileHold: (() => void) | null = null;

  constructor(private app: App) {}

  onPage(page: Page) {
    if (page.name === 'decisions') this.#enter(page.team, page.id);
    else this.#leave();
  }

  team(): TeamDoc | null {
    if (!this.#teamKey) return null;
    return this.app.store.meta.get()?.teams.find((x) => x.key === this.#teamKey) ?? null;
  }

  onMeta() {
    if (!this.#teamKey) return;
    this.#subscribe();
    this.#recompute();
  }

  onAgents() {
    if (!this.#teamKey) return;
    this.#recompute();
  }

  #enter(key: string, deepLinkId?: string) {
    const teamChanged = this.#teamKey !== key;
    this.#teamKey = key;
    if (teamChanged) {
      this.#raw = [];
      this.#loaded = false;
      this.#filter = 'open';
      this.#projectId = null;
      this.#selectedId = null;
      this.#clearDraft();
      this.#creating = false;
      this.#setMobileDetail(false);
    }
    if (deepLinkId) {
      this.#pendingDeepLinkId = deepLinkId;
      this.#selectedId = deepLinkId as DecisionId;
      this.#clearDraft();
      this.#setMobileDetail(true);
    }
    this.#subscribe();
    this.#recompute();
  }

  #leave() {
    this.#stopWatch();
    this.#releaseMobileHold();
    this.#teamKey = null;
    this.#teamId = null;
    this.#raw = [];
    this.#loaded = false;
    this.#selectedId = null;
    this.#pendingDeepLinkId = null;
    this.#mobileDetail = false;
    this.#creating = false;
    this.#busy = false;
    this.#clearDraft();
    if (this.state.get().team !== null) this.state.set(INITIAL);
  }

  #resolvePendingDeepLink() {
    if (!this.#pendingDeepLinkId) return;
    const hit = this.#raw.find((d) => d._id === this.#pendingDeepLinkId);
    if (!hit) return;
    this.#selectedId = hit._id;
    if (this.#filter === 'open' && hit.status !== 'open') this.#filter = 'all';
    else if (this.#filter === 'decided' && hit.status === 'open') this.#filter = 'all';
    if (this.#projectId && hit.projectId !== this.#projectId) this.#projectId = null;
    this.#setMobileDetail(true);
    this.#pendingDeepLinkId = null;
  }

  #subscribe() {
    const team = this.team();
    if (!team) return;
    if (this.#watch?.teamId === team._id) {
      this.#resolvePendingDeepLink();
      return;
    }
    this.#stopWatch();
    this.#teamId = team._id;
    const { slice, release } = this.app.store.watch(api.decisions.list, { teamId: team._id });
    const update = () => {
      const value = slice.get();
      if (!value) return;
      this.#raw = value.decisions as DecisionRow[];
      this.#loaded = true;
      this.#resolvePendingDeepLink();
      this.#recompute();
    };
    const stop = slice.subscribe(update);
    this.#watch = { teamId: team._id, release, stop };
    update();
  }

  #stopWatch() {
    if (!this.#watch) return;
    this.#watch.stop();
    this.#watch.release();
    this.#watch = null;
  }

  #clearDraft() {
    this.#pickedOptionId = null;
    this.#customAnswer = '';
    this.#note = '';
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
    const projectNames = new Map(projects.map((p) => [p._id as string, p.name]));

    // Clear stale project filter if project disappeared.
    if (this.#projectId && !projectNames.has(this.#projectId)) this.#projectId = null;

    const totalOpen = this.#raw.filter((d) => d.status === 'open').length;
    const byProject = this.#projectId ? this.#raw.filter((d) => d.projectId === this.#projectId) : this.#raw;
    const openRows = byProject.filter((d) => d.status === 'open');
    const decidedRows = byProject.filter((d) => d.status !== 'open');

    const matching =
      this.#filter === 'open'
        ? openRows
        : this.#filter === 'decided'
          ? decidedRows
          : [...openRows, ...decidedRows];

    const items: DecisionView[] = matching.map((row) => ({
      ...row,
      projectName: row.projectId ? (projectNames.get(row.projectId) ?? null) : null,
      authorName: actorName(row.createdBy, agents),
      deciderName: row.decidedBy ? actorName(row.decidedBy, agents) : null,
    }));

    let selectedId = this.#selectedId;
    if (selectedId && !items.some((d) => d._id === selectedId)) {
      selectedId = items[0]?._id ?? null;
      this.#selectedId = selectedId;
      this.#clearDraft();
      if (!selectedId) this.#setMobileDetail(false);
    } else if (!selectedId && items.length > 0) {
      selectedId = items[0]!._id;
      this.#selectedId = selectedId;
    }

    const selected = selectedId ? (items.find((d) => d._id === selectedId) ?? null) : null;
    if (selected && this.#pickedOptionId && !selected.options.some((o) => o.id === this.#pickedOptionId)) {
      this.#pickedOptionId = null;
    }

    this.state.set({
      team: this.#teamKey,
      teamName: team?.name ?? this.#teamKey ?? '',
      enabled: team?.decisions === true,
      loaded: this.#loaded,
      filter: this.#filter,
      projectId: this.#projectId,
      projects,
      items,
      counts: {
        open: openRows.length,
        decided: decidedRows.length,
        all: byProject.length,
        totalOpen,
      },
      selectedId,
      selected,
      mobileDetail: this.#mobileDetail,
      pickedOptionId: this.#pickedOptionId,
      customAnswer: this.#customAnswer,
      note: this.#note,
      busy: this.#busy,
      creating: this.#creating,
    });
  }

  // ---------------------------------------------------------------- Filters & Selection

  setFilter(filter: DecisionFilter) {
    if (this.#filter === filter) return;
    this.#filter = filter;
    this.#recompute();
  }

  setProject(projectId: string | null) {
    const next = projectId || null;
    if (this.#projectId === next) return;
    this.#projectId = next;
    this.#recompute();
  }

  select(id: DecisionId, opts: { openMobile?: boolean } = {}) {
    if (this.#selectedId !== id) {
      this.#selectedId = id;
      this.#clearDraft();
    }
    if (opts.openMobile) this.#setMobileDetail(true);
    this.#recompute();
  }

  closeMobileDetail() {
    this.#setMobileDetail(false);
    this.#recompute();
  }

  step(delta: 1 | -1) {
    const { items, selectedId } = this.state.get();
    if (items.length === 0) return;
    this.app.cues.emit('tap');
    const i = selectedId ? items.findIndex((d) => d._id === selectedId) : -1;
    const next = i < 0 ? (delta > 0 ? items[0]! : items.at(-1)!) : items[Math.max(0, Math.min(items.length - 1, i + delta))]!;
    if (next._id !== selectedId) {
      this.#selectedId = next._id;
      this.#clearDraft();
      this.#recompute();
    }
  }

  // ---------------------------------------------------------------- Resolution inputs

  pickOption(optionId: string) {
    const cur = this.state.get();
    const selected = cur.selected;
    if (!selected || selected.status !== 'open') return;
    if (!selected.options.some((o) => o.id === optionId)) return;
    this.app.cues.emit('select');
    this.#pickedOptionId = optionId;
    this.#customAnswer = '';
    this.state.set({ ...cur, pickedOptionId: optionId, customAnswer: '' });
  }

  pickOptionByIndex(index: number) {
    const selected = this.state.get().selected;
    if (!selected || selected.status !== 'open') return;
    const opt = selected.options[index];
    if (!opt) return;
    this.pickOption(opt.id);
  }

  setCustomAnswer(value: string) {
    if (this.#customAnswer === value) return;
    this.#customAnswer = value;
    if (value.trim()) this.#pickedOptionId = null;
    this.state.set({ ...this.state.get(), customAnswer: value, pickedOptionId: this.#pickedOptionId });
  }

  setNote(value: string) {
    if (this.#note === value) return;
    this.#note = value;
    this.state.set({ ...this.state.get(), note: value });
  }

  canConfirm(): boolean {
    const s = this.state.get();
    return !!s.selected && s.selected.status === 'open' && !s.busy && (s.pickedOptionId !== null || s.customAnswer.trim().length > 0);
  }

  // ---------------------------------------------------------------- Mutations

  async confirm() {
    const s = this.state.get();
    const target = s.selected;
    if (!target || target.status !== 'open' || this.#busy) return;
    const chosenOptionId = this.#pickedOptionId;
    const customAnswer = this.#customAnswer.trim() || undefined;
    const note = this.#note.trim() || undefined;
    if (!chosenOptionId && !customAnswer) return;

    const nextOpen = this.#nextIdAfter(target._id);
    this.#busy = true;
    this.#recompute();
    try {
      const teamId = target.teamId;
      const now = Date.now();
      await this.app.store.call(
        api.decisions.resolve,
        {
          id: target._id,
          status: 'decided',
          ...(chosenOptionId ? { chosenOptionId } : {}),
          ...(customAnswer ? { customAnswer } : {}),
          ...(note ? { note } : {}),
          requestId: requestId('dec-resolve'),
        },
        (store) => {
          const list = store.getQuery(api.decisions.list, { teamId });
          if (list) {
            const decisions = list.decisions.map((d) =>
              d._id === target._id
                ? {
                    ...d,
                    status: 'decided' as const,
                    chosenOptionId: chosenOptionId ?? undefined,
                    customAnswer,
                    note,
                    decidedAt: now,
                    decidedBy: { kind: OWNER_KIND },
                    updatedAt: now,
                  }
                : d,
            );
            store.setQuery(api.decisions.list, { teamId }, { ...list, decisions, openCount: decisions.filter((d) => d.status === 'open').length });
          }
          const counts = store.getQuery(api.decisions.openCounts, {});
          if (counts && counts[teamId] && counts[teamId]! <= DECISION_LIMITS.listMax) {
            const next = { ...counts };
            if (next[teamId]! <= 1) delete next[teamId];
            else next[teamId] = next[teamId]! - 1;
            store.setQuery(api.decisions.openCounts, {}, next);
          }
        },
      );
      this.app.cues.emit('success');
      if (this.#selectedId === target._id) {
        this.#clearDraft();
        if (this.#filter === 'open') {
          this.#selectedId = nextOpen;
          if (!nextOpen) this.#setMobileDetail(false);
        }
      }
      const chosen = chosenOptionId ? target.options.find((o) => o.id === chosenOptionId)?.label : null;
      this.app.toasts.show(
        chosen ? t('Decided: {choice}', { choice: chosen }) : t('Decision saved'),
        { label: t('Undo'), run: () => void this.reopen(target._id, { teamId }) },
      );
    } catch (error) {
      this.app.toasts.error(t('Decision not saved'), error);
    } finally {
      this.#busy = false;
      this.#recompute();
    }
  }

  async dismiss() {
    const s = this.state.get();
    const target = s.selected;
    if (!target || target.status !== 'open' || this.#busy) return;
    const note = this.#note.trim() || undefined;
    const nextOpen = this.#nextIdAfter(target._id);
    this.#busy = true;
    this.#recompute();
    try {
      const teamId = target.teamId;
      const now = Date.now();
      await this.app.store.call(
        api.decisions.resolve,
        {
          id: target._id,
          status: 'dismissed',
          ...(note ? { note } : {}),
          requestId: requestId('dec-dismiss'),
        },
        (store) => {
          const list = store.getQuery(api.decisions.list, { teamId });
          if (list) {
            const decisions = list.decisions.map((d) =>
              d._id === target._id
                ? { ...d, status: 'dismissed' as const, chosenOptionId: undefined, customAnswer: undefined, note, decidedAt: now, decidedBy: { kind: OWNER_KIND }, updatedAt: now }
                : d,
            );
            store.setQuery(api.decisions.list, { teamId }, { ...list, decisions, openCount: decisions.filter((d) => d.status === 'open').length });
          }
          const counts = store.getQuery(api.decisions.openCounts, {});
          if (counts && counts[teamId] && counts[teamId]! <= DECISION_LIMITS.listMax) {
            const next = { ...counts };
            if (next[teamId]! <= 1) delete next[teamId];
            else next[teamId] = next[teamId]! - 1;
            store.setQuery(api.decisions.openCounts, {}, next);
          }
        },
      );
      this.app.cues.emit('tap');
      if (this.#selectedId === target._id) {
        this.#clearDraft();
        if (this.#filter === 'open') {
          this.#selectedId = nextOpen;
          if (!nextOpen) this.#setMobileDetail(false);
        }
      }
      this.app.toasts.show(t('Decision dismissed'), { label: t('Undo'), run: () => void this.reopen(target._id, { teamId }) });
    } catch (error) {
      this.app.toasts.error(t('Decision not dismissed'), error);
    } finally {
      this.#busy = false;
      this.#recompute();
    }
  }

  async reopen(id?: DecisionId, opts?: { teamId?: Id<'teams'> }) {
    const targetId = id ?? this.state.get().selectedId;
    const row = targetId ? this.#raw.find((d) => d._id === targetId) : null;
    if (!targetId || this.#busy) return;
    // On the Decisions page, require a non-open row; from a toast Undo after navigating away,
    // allow reopening with the captured teamId even though #leave() cleared #raw.
    if (row ? row.status === 'open' : !opts?.teamId) return;
    const teamId = row?.teamId ?? opts!.teamId!;
    this.#busy = true;
    this.#recompute();
    try {
      const now = Date.now();
      await this.app.store.call(
        api.decisions.reopen,
        { id: targetId, requestId: requestId('dec-reopen') },
        (store) => {
          const list = store.getQuery(api.decisions.list, { teamId });
          if (list) {
            const decisions = list.decisions.map((d) =>
              d._id === targetId
                ? { ...d, status: 'open' as const, chosenOptionId: undefined, customAnswer: undefined, note: undefined, decidedAt: undefined, decidedBy: undefined, updatedAt: now }
                : d,
            );
            store.setQuery(api.decisions.list, { teamId }, { ...list, decisions, openCount: decisions.filter((d) => d.status === 'open').length });
          }
          const counts = store.getQuery(api.decisions.openCounts, {});
          if (counts) {
            const nextCount = Math.min(DECISION_LIMITS.listMax + 1, (counts[teamId] ?? 0) + 1);
            store.setQuery(api.decisions.openCounts, {}, { ...counts, [teamId]: nextCount });
          }
        },
      );
      this.app.cues.emit('tap');
      if (this.#teamId === teamId) {
        this.#selectedId = targetId;
        this.#clearDraft();
      }
      this.app.toasts.show(t('Decision reopened'));
    } catch (error) {
      this.app.toasts.error(t('Decision not reopened'), error);
    } finally {
      this.#busy = false;
      this.#recompute();
    }
  }

  async remove(id?: DecisionId) {
    const targetId = id ?? this.state.get().selectedId;
    const target = targetId ? this.#raw.find((d) => d._id === targetId) : null;
    if (!target || this.#busy) return;
    const nextId = this.#nextIdAfter(target._id);
    this.#busy = true;
    this.#recompute();
    try {
      const teamId = target.teamId;
      await this.app.store.call(
        api.decisions.remove,
        { id: target._id, requestId: requestId('dec-remove') },
        (store) => {
          const list = store.getQuery(api.decisions.list, { teamId });
          if (list) {
            const decisions = list.decisions.filter((d) => d._id !== target._id);
            store.setQuery(api.decisions.list, { teamId }, { ...list, decisions, openCount: decisions.filter((d) => d.status === 'open').length });
          }
          if (target.status === 'open') {
            const counts = store.getQuery(api.decisions.openCounts, {});
            if (counts && counts[teamId] && counts[teamId]! <= DECISION_LIMITS.listMax) {
              const next = { ...counts };
              if (next[teamId]! <= 1) delete next[teamId];
              else next[teamId] = next[teamId]! - 1;
              store.setQuery(api.decisions.openCounts, {}, next);
            }
          }
        },
      );
      this.app.cues.emit('destructive');
      if (this.#selectedId === target._id) {
        this.#selectedId = nextId;
        this.#clearDraft();
        if (!nextId) this.#setMobileDetail(false);
      }
      this.app.toasts.show(t('Decision deleted'));
    } catch (error) {
      this.app.toasts.error(t('Decision not deleted'), error);
    } finally {
      this.#busy = false;
      this.#recompute();
    }
  }

  openCreate() {
    if (!this.state.get().enabled) return;
    this.#creating = true;
    this.#recompute();
  }

  closeCreate() {
    if (!this.#creating) return;
    this.#creating = false;
    this.#recompute();
  }

  async create(input: CreateDecisionInput): Promise<boolean> {
    const team = this.team();
    if (!team || this.#busy) return false;
    let issueId: IssueId | undefined;
    if (input.issueKey?.trim()) {
      const found = this.app.store.byKey(input.issueKey.trim());
      if (!found) {
        this.app.toasts.show(t('Issue {key} not found', { key: input.issueKey.trim().toUpperCase() }), undefined, 'error');
        return false;
      }
      issueId = found._id;
    }
    this.#busy = true;
    this.#recompute();
    try {
      const res = await this.app.store.call(api.decisions.create, {
        teamId: team._id,
        title: input.title,
        ...(input.context?.trim() ? { context: input.context } : {}),
        options: input.options,
        ...(input.projectId ? { projectId: input.projectId } : {}),
        ...(issueId ? { issueId } : {}),
        requestId: requestId('dec-create'),
      });
      this.app.cues.emit('success');
      this.#creating = false;
      if (this.#filter === 'decided') this.#filter = 'open';
      this.#selectedId = res.decisionId as DecisionId;
      this.#clearDraft();
      this.app.toasts.show(t('Decision created'));
      return true;
    } catch (error) {
      this.app.toasts.error(t('Decision not created'), error);
      return false;
    } finally {
      this.#busy = false;
      this.#recompute();
    }
  }

  async enableFeature() {
    const team = this.team();
    if (!team) return;
    try {
      await this.app.store.call(api.teams.update, { teamId: team._id, decisions: true });
      this.app.cues.emit('toggleOn');
      this.app.toasts.show(t('Decisions turned on for {team}', { team: team.name }));
    } catch (error) {
      this.app.toasts.error(t('Team not updated'), error);
    }
  }

  #nextIdAfter(id: DecisionId): DecisionId | null {
    const items = this.state.get().items;
    const i = items.findIndex((d) => d._id === id);
    if (i < 0) return items[0]?._id ?? null;
    return items[i + 1]?._id ?? items[i - 1]?._id ?? null;
  }
}

// ---------------------------------------------------------------- Decisions page keyboard
// Registered only with this chunk (extension point registerAction).

const decisionsPage = (a: App) => a.nav.page.get().name === 'decisions' && !!a.decisionsLoaded() && !a.decisions.state.get().creating;
const openDecision = (a: App) => decisionsPage(a) && a.decisions.state.get().selected?.status === 'open';
const closedDecision = (a: App) => {
  const s = decisionsPage(a) ? a.decisions.state.get().selected : null;
  return !!s && s.status !== 'open';
};

for (const action of [
  { id: 'decisions.down', label: msg('Next decision'), section: 'Decisions', keys: ['j', 'arrowdown'], hidden: true, when: decisionsPage, run: (a) => a.decisions.step(1) },
  { id: 'decisions.up', label: msg('Previous decision'), section: 'Decisions', keys: ['k', 'arrowup'], hidden: true, when: decisionsPage, run: (a) => a.decisions.step(-1) },
  ...Array.from({ length: 9 }, (_, i) => ({
    id: `decisions.pick${i + 1}`,
    label: msg('Pick option'),
    section: 'Decisions' as const,
    keys: [String(i + 1)],
    hidden: true,
    when: (a: App) => openDecision(a) && (a.decisions.state.get().selected?.options.length ?? 0) > i,
    run: (a: App) => a.decisions.pickOptionByIndex(i),
  })),
  { id: 'decisions.confirm', label: msg('Confirm decision'), section: 'Decisions', keys: ['enter'], icon: 'check', keywords: 'confirm decide save bestätigen entscheiden', when: (a) => openDecision(a) && a.decisions.canConfirm(), run: (a) => void a.decisions.confirm() },
  { id: 'decisions.dismiss', label: msg('Dismiss decision'), section: 'Decisions', keys: ['d'], icon: 'close', keywords: 'dismiss skip verwerfen', when: openDecision, run: (a) => void a.decisions.dismiss() },
  { id: 'decisions.reopen', label: msg('Reopen decision'), section: 'Decisions', keys: ['r'], icon: 'restore', keywords: 'reopen wieder öffnen', when: closedDecision, run: (a) => void a.decisions.reopen() },
  { id: 'decisions.new', label: msg('New decision'), section: 'Decisions', keys: ['n'], icon: 'plus', keywords: 'new decision question neue entscheidung frage anlegen', when: (a) => decisionsPage(a) && a.decisions.state.get().enabled, run: (a) => a.decisions.openCreate() },
  { id: 'decisions.filterOpen', label: msg('Decisions: open'), section: 'Decisions', icon: 'decisions', keywords: 'open offen filter', when: decisionsPage, run: (a) => a.decisions.setFilter('open') },
  { id: 'decisions.filterDecided', label: msg('Decisions: decided'), section: 'Decisions', icon: 'check', keywords: 'decided entschieden filter', when: decisionsPage, run: (a) => a.decisions.setFilter('decided') },
  { id: 'decisions.filterAll', label: msg('Decisions: all'), section: 'Decisions', icon: 'decisions', keywords: 'all alle filter', when: decisionsPage, run: (a) => a.decisions.setFilter('all') },
] as Parameters<typeof registerAction>[0][]) {
  registerAction(action);
}
