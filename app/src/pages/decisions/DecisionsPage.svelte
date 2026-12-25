<script lang="ts">
  // Per-team Decisions area (/team/KEY/decisions, SELF-117): desktop split master-detail +
  // mobile 2-layer touch UI, with Markdown context, Lightbox images, option cards, custom answer
  // & note, and full keyboard shortcuts (J/K, 1–9, Enter, D, R, N).
  import '../../styles/pages.css';
  import '../../styles/decisions.css';
  import { ICON, relativeTime, type DecisionFilter } from '@selfbound/core';
  import { t, tn } from '@selfbound/core/i18n';
  import { app } from '../../app-instance.ts';
  import { fromSlice } from '../../slice.svelte.ts';
  import Markdown from '../../components/Markdown.svelte';
  import TeamLogo from '../../components/TeamLogo.svelte';
  import ImageViewer, { type ViewerImage } from '../../components/pr/ImageViewer.svelte';
  import { tip } from '../../lib/ui.ts';
  import NewDecisionDialog from './NewDecisionDialog.svelte';

  const decSlice = fromSlice(app.decisions.state);
  const mobileSlice = fromSlice(app.mobile);
  const metaSlice = fromSlice(app.store.meta);
  const s = $derived(decSlice.current);
  const d = $derived(s.selected);
  const mobile = $derived(mobileSlice.current);
  const layer = $derived(!mobile ? null : s.mobileDetail && d ? 'detail' : 'list');
  const teamBadge = $derived(s.team ? metaSlice.current?.teams.find((x) => x.key === s.team) : null);
  const teamLogoData = $derived(teamBadge ? app.list.teamBadge(teamBadge._id) : null);

  let viewer = $state<{ images: ViewerImage[]; index: number } | null>(null);
  let listEl = $state<HTMLElement | null>(null);
  let detailEl = $state<HTMLElement | null>(null);
  const selectedId = $derived(s.selectedId);

  $effect(() => {
    const id = selectedId;
    if (detailEl) detailEl.scrollTop = 0;
    if (!id || !listEl) return;
    listEl.querySelector<HTMLElement>(`[data-decision-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
  });

  function openViewer(images: ViewerImage[], index: number) {
    viewer = { images, index };
  }

  const chosenOption = $derived(d && d.chosenOptionId ? (d.options.find((o) => o.id === d.chosenOptionId) ?? null) : null);
  const pickedOption = $derived(d && s.pickedOptionId ? (d.options.find((o) => o.id === s.pickedOptionId) ?? null) : null);
  const canConfirm = $derived(!!d && d.status === 'open' && !s.busy && (s.pickedOptionId !== null || s.customAnswer.trim().length > 0));

  const FILTERS: { id: DecisionFilter; label: () => string; count: () => number }[] = [
    { id: 'open', label: () => t('Open'), count: () => s.counts.open },
    { id: 'decided', label: () => t('Decided'), count: () => s.counts.decided },
    { id: 'all', label: () => t('All'), count: () => s.counts.all },
  ];

  function openIssueLink(e: MouseEvent, key: string) {
    if (e.metaKey || e.ctrlKey || e.button !== 0) return;
    e.preventDefault();
    app.nav.go({ name: 'issue', key });
  }
</script>

<header class="location-bar dec-bar" data-testid="location-bar">
  {#if layer === 'detail'}
    <button class="icon-btn plain" aria-label={t('Back')} data-testid="decisions-back" onclick={() => app.decisions.closeMobileDetail()}>
      <span class="icon">{@html ICON.back}</span>
    </button>
  {:else}
    <button class="icon-btn plain mobile-only" aria-label={t('Navigation')} onclick={() => app.toggleSidebar()}>
      <span class="icon">{@html ICON.menu}</span>
    </button>
  {/if}
  <div class="crumbs">
    {#if teamLogoData && layer !== 'detail'}
      <span class="crumb">
        <TeamLogo team={teamLogoData} size={14} /><span class="crumb-title">{teamLogoData.name}</span>
      </span>
      <span class="icon crumb-sep">{@html ICON.chevronRight}</span>
    {/if}
    <span class="crumb">
      <span class="icon">{@html ICON.decisions}</span><span class="crumb-title">{t('Decisions')}</span>
    </span>
    {#if s.enabled && s.counts.totalOpen > 0}
      <span class="dec-open-pill tnum" data-testid="decisions-open-badge">
        {t('{count} open', { count: s.counts.totalOpen })}
      </span>
    {/if}
  </div>
  <span class="bar-spacer"></span>
  {#if s.enabled && layer !== 'detail'}
    <button
      class="btn primary small"
      title={tip(t('New decision'), 'decisions.new')}
      data-testid="decisions-new"
      onclick={() => app.decisions.openCreate()}
    >
      <span class="icon">{@html ICON.plus}</span><span class="btn-label">{t('New decision')}</span>
    </button>
  {/if}
</header>

{#if !s.enabled}
  <div class="dec-empty" data-testid="decisions-disabled">
    <div class="dec-empty-icon"><span class="icon">{@html ICON.decisions}</span></div>
    <div class="dec-empty-title">{t('Decisions are turned off for {team}', { team: s.teamName })}</div>
    <div class="dec-empty-text">
      {t('Collect open product, design and architecture questions with clear options and decide with one tap or keystroke. Agents can create and read decisions via MCP.')}
    </div>
    <div class="dec-empty-actions">
      <button class="btn primary" data-testid="decisions-enable" onclick={() => void app.decisions.enableFeature()}>
        {t('Turn on Decisions')}
      </button>
      {#if s.team}
        <button class="btn ghost" onclick={() => app.openTeamSettings(s.team)}>
          {t('Team settings')}
        </button>
      {/if}
    </div>
  </div>
{:else}
  <div class="dec-shell" data-layer={layer ?? undefined} data-testid="decisions-page">
    <section class="dec-list-pane" aria-label={t('Decisions')}>
      <div class="dec-filters">
        <div class="dec-tabs" role="tablist" aria-label={t('Filter decisions')}>
          {#each FILTERS as tab (tab.id)}
            <button
              role="tab"
              aria-selected={s.filter === tab.id}
              class={['dec-tab', s.filter === tab.id && 'active']}
              data-testid="decisions-filter-{tab.id}"
              onclick={() => app.decisions.setFilter(tab.id)}
            >
              <span>{tab.label()}</span>
              <span class="dec-tab-count tnum">{tab.count()}</span>
            </button>
          {/each}
        </div>
        {#if s.projects.length > 0}
          <div class="dec-project-row">
            <span class="dp-select">
              <select
                aria-label={t('Project')}
                data-testid="decisions-project-filter"
                value={s.projectId ?? ''}
                onchange={(e) => app.decisions.setProject(e.currentTarget.value || null)}
              >
                <option value="">{t('All projects')}</option>
                {#each s.projects as project (project._id)}
                  <option value={project._id}>{project.name}</option>
                {/each}
              </select>
              <span class="icon">{@html ICON.chevronDown}</span>
            </span>
          </div>
        {/if}
      </div>

      <div class="dec-list" data-testid="decisions-list" bind:this={listEl}>
        {#if !s.loaded}
          <div class="dec-empty">
            <div class="dec-empty-text">{t('Loading decisions …')}</div>
          </div>
        {:else if s.items.length === 0}
          <div class="dec-empty" data-testid="decisions-list-empty">
            <div class="dec-empty-icon"><span class="icon">{@html s.filter === 'open' && s.counts.all > 0 ? ICON.check : ICON.decisions}</span></div>
            <div class="dec-empty-title">
              {#if s.filter === 'open' && s.counts.all > 0}
                {t('No open decisions')}
              {:else if s.filter === 'decided'}
                {t('No decided questions yet')}
              {:else}
                {t('No decisions yet')}
              {/if}
            </div>
            <div class="dec-empty-text">
              {#if s.filter === 'open' && s.counts.all > 0}
                {t('Everything is decided. Switch to Decided to review past choices.')}
              {:else}
                {t('Create a question with options here, or let an agent add one via MCP.')}
              {/if}
            </div>
            <div class="dec-empty-actions">
              {#if s.filter === 'open' && s.counts.all > 0}
                <button class="btn ghost small" onclick={() => app.decisions.setFilter('decided')}>{t('Show decided')}</button>
              {:else}
                <button class="btn primary small" onclick={() => app.decisions.openCreate()}>{t('New decision')}</button>
              {/if}
            </div>
          </div>
        {:else}
          {#each s.items as item (item._id)}
            {@const itemChosen = item.chosenOptionId ? item.options.find((o) => o.id === item.chosenOptionId) : null}
            <button
              class={['dec-item', s.selectedId === item._id && 'active']}
              data-testid="decision-row"
              data-decision-id={item._id}
              data-status={item.status}
              onclick={() => app.decisions.select(item._id, { openMobile: mobile })}
            >
              <div class="dec-item-top">
                <span class={['dec-dot', item.status]} aria-hidden="true"></span>
                <span class="dec-item-title">{item.title}</span>
              </div>
              <div class="dec-item-meta">
                {#if item.projectName}<span class="dec-chip">{item.projectName}</span>{/if}
                {#if item.issueIdentifier}<span class="dec-chip mono">{item.issueIdentifier}</span>{/if}
                {#if item.options.length > 0}
                  <span>{tn(item.options.length, '{count} option', '{count} options')}</span>
                {/if}
                <span>{relativeTime(item.updatedAt)}</span>
              </div>
              {#if item.status === 'decided'}
                <div class="dec-item-choice">
                  {itemChosen ? `${itemChosen.id} · ${itemChosen.label}` : (item.customAnswer ?? t('Decided'))}
                </div>
              {:else if item.status === 'dismissed'}
                <div class="dec-item-choice dismissed">{t('Dismissed')}</div>
              {/if}
            </button>
          {/each}
        {/if}
      </div>

      <div class="dec-list-foot" aria-hidden="true">
        <span><kbd>J</kbd><kbd>K</kbd>{t('Navigate')}</span>
        <span><kbd>1</kbd>–<kbd>9</kbd>{t('Pick')}</span>
        <span><kbd>↵</kbd>{t('Confirm')}</span>
        <span><kbd>D</kbd>{t('Dismiss')}</span>
        <span><kbd>N</kbd>{t('New')}</span>
      </div>
    </section>

    <section class="dec-detail-pane" aria-label={t('Decision details')} data-testid="decision-detail">
      {#if !d}
        <div class="dec-empty">
          <div class="dec-empty-icon"><span class="icon">{@html ICON.decisions}</span></div>
          <div class="dec-empty-title">{t('Select a decision')}</div>
          <div class="dec-empty-text">{t('Choose a question from the list or press N to create a new one.')}</div>
        </div>
      {:else}
        <div class="dec-detail-scroll" bind:this={detailEl}>
          <div class="dec-detail-inner">
            <div class="dec-head-meta">
              <span class={['dec-status-badge', d.status]} data-testid="decision-status">
                {d.status === 'open' ? t('Open') : d.status === 'decided' ? t('Decided') : t('Dismissed')}
              </span>
              {#if d.projectName}
                <span class="dec-chip">{d.projectName}</span>
              {/if}
              {#if d.issueIdentifier}
                <a class="dec-chip mono" href="/issue/{d.issueIdentifier}" data-testid="decision-issue-link" onclick={(e) => openIssueLink(e, d.issueIdentifier!)}>
                  {d.issueIdentifier}{d.issueTitle ? ` · ${d.issueTitle}` : ''}
                </a>
              {/if}
              <span>{t('Asked by {name}', { name: d.authorName })} · {relativeTime(d.createdAt)}</span>
            </div>

            <h1 class="dec-title" data-testid="decision-title">{d.title}</h1>

            {#if d.context}
              <div class="dec-context" data-testid="decision-context">
                <Markdown markdown={d.context} onimage={openViewer} />
              </div>
            {/if}

            {#if d.status !== 'open'}
              <div class={['dec-outcome', d.status === 'dismissed' && 'dismissed']} data-testid="decision-outcome">
                <div class="dec-outcome-head">
                  <span class="icon">{@html d.status === 'decided' ? ICON.check : ICON.close}</span>
                  <span>
                    {#if d.status === 'decided'}
                      {d.deciderName ? t('Decided by {name}', { name: d.deciderName }) : t('Decided')}
                    {:else}
                      {d.deciderName ? t('Dismissed by {name}', { name: d.deciderName }) : t('Dismissed')}
                    {/if}
                    {#if d.decidedAt} · {relativeTime(d.decidedAt)}{/if}
                  </span>
                </div>
                {#if d.status === 'decided'}
                  <div class="dec-outcome-answer" data-testid="decision-outcome-answer">
                    {#if chosenOption}
                      {chosenOption.id} · {chosenOption.label}
                    {:else if d.customAnswer}
                      {d.customAnswer}
                    {/if}
                  </div>
                  {#if chosenOption && d.customAnswer}
                    <div class="dec-outcome-note">{d.customAnswer}</div>
                  {/if}
                {/if}
                {#if d.note}
                  <div class="dec-outcome-note" data-testid="decision-outcome-note">{d.note}</div>
                {/if}
              </div>
            {/if}

            {#if d.options.length > 0}
              <div>
                <div class="dec-section-label">{t('Options')}</div>
                <div class="dec-options" role="radiogroup" aria-label={t('Options')}>
                  {#each d.options as opt, i (opt.id)}
                    {@const picked = d.status === 'open' && s.pickedOptionId === opt.id}
                    {@const chosen = d.status === 'decided' && d.chosenOptionId === opt.id}
                    <button
                      type="button"
                      role="radio"
                      aria-checked={picked || chosen}
                      disabled={d.status !== 'open' || s.busy}
                      class={['dec-option', picked && 'picked', chosen && 'chosen', d.status !== 'open' && 'readonly']}
                      data-testid="decision-option"
                      data-option-id={opt.id}
                      onclick={() => app.decisions.pickOption(opt.id)}
                    >
                      <span class="dec-opt-key">{opt.id}</span>
                      <span class="dec-opt-body">
                        <span class="dec-opt-head">
                          <span class="dec-opt-label">{opt.label}</span>
                          {#if opt.recommended}
                            <span class="dec-rec-badge">{t('Recommended')}</span>
                          {/if}
                        </span>
                        {#if opt.description}
                          <span class="dec-opt-desc">{opt.description}</span>
                        {/if}
                      </span>
                      {#if d.status === 'open' && i < 9}
                        <span class="dec-opt-shortcut" aria-hidden="true">{i + 1}</span>
                      {/if}
                    </button>
                  {/each}
                </div>
              </div>
            {/if}

            {#if d.status === 'open'}
              <div class="dec-inputs">
                <div class="dec-field">
                  <label for="dec-custom-answer">{d.options.length > 0 ? t('Or custom answer') : t('Answer')}</label>
                  <input
                    id="dec-custom-answer"
                    type="text"
                    value={s.customAnswer}
                    placeholder={d.options.length > 0 ? t('Write your own option instead …') : t('Write your decision …')}
                    data-testid="decision-custom-answer"
                    oninput={(e) => app.decisions.setCustomAnswer(e.currentTarget.value)}
                    onkeydown={(e) => {
                      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && canConfirm) {
                        e.preventDefault();
                        void app.decisions.confirm();
                      }
                    }}
                  />
                </div>
                <div class="dec-field">
                  <label for="dec-note">{t('Note (optional)')}</label>
                  <textarea
                    id="dec-note"
                    rows={2}
                    value={s.note}
                    placeholder={t('Short reasoning or instructions for the agent …')}
                    data-testid="decision-note"
                    oninput={(e) => app.decisions.setNote(e.currentTarget.value)}
                    onkeydown={(e) => {
                      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && canConfirm) {
                        e.preventDefault();
                        void app.decisions.confirm();
                      }
                    }}
                  ></textarea>
                </div>
              </div>
            {/if}
          </div>
        </div>

        <footer class="dec-footer">
          <div class="dec-footer-inner">
            {#if d.status === 'open'}
              <button
                type="button"
                class="btn ghost"
                disabled={s.busy}
                data-testid="decision-dismiss"
                onclick={() => void app.decisions.dismiss()}
              >
                {t('Dismiss')}<kbd>D</kbd>
              </button>
              <button
                type="button"
                class="icon-btn plain"
                title={t('Delete')}
                aria-label={t('Delete')}
                disabled={s.busy}
                data-testid="decision-delete"
                onclick={() => void app.decisions.remove()}
              >
                <span class="icon">{@html ICON.trash}</span>
              </button>
              <span class="grow"></span>
              <button
                type="button"
                class="btn primary dec-footer-primary"
                disabled={!canConfirm}
                data-testid="decision-confirm"
                onclick={() => void app.decisions.confirm()}
              >
                <span class="icon">{@html ICON.check}</span>
                {#if pickedOption}
                  {t('Confirm {id}', { id: pickedOption.id })}
                {:else}
                  {t('Confirm decision')}
                {/if}
                <kbd>↵</kbd>
              </button>
            {:else}
              <button
                type="button"
                class="icon-btn plain"
                title={t('Delete')}
                aria-label={t('Delete')}
                disabled={s.busy}
                data-testid="decision-delete"
                onclick={() => void app.decisions.remove()}
              >
                <span class="icon">{@html ICON.trash}</span>
              </button>
              <span class="grow"></span>
              <button
                type="button"
                class="btn primary dec-footer-primary"
                disabled={s.busy}
                data-testid="decision-reopen"
                onclick={() => void app.decisions.reopen()}
              >
                <span class="icon">{@html ICON.restore}</span>{t('Reopen')}<kbd>R</kbd>
              </button>
            {/if}
          </div>
        </footer>
      {/if}
    </section>
  </div>
{/if}

{#if s.creating}
  <NewDecisionDialog projects={s.projects} busy={s.busy} close={() => app.decisions.closeCreate()} />
{/if}

{#if viewer}
  <ImageViewer images={viewer.images} bind:index={viewer.index} onclose={() => (viewer = null)} />
{/if}
