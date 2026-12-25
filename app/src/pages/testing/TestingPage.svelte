<script lang="ts">
  // Per-team Testing protocol (/team/KEY/testing, SELF-117): desktop split queue + review card
  // and mobile 2-layer touch UI. Docks directly onto the team's `in_review` issues, shows checkable
  // test steps, testing notes, extracted screenshots (with Lightbox zoom), linked PRs, and 3
  // verdicts: Approve (1 -> done), Needs rework (2 -> warning comment + todo), Skip (3 -> end).
  import '../../styles/pages.css';
  import '../../styles/testing.css';
  import { ICON, PRIORITY_LABEL, relativeTime } from '@selfbound/core';
  import { t, tc } from '@selfbound/core/i18n';
  import { tick } from 'svelte';
  import { app } from '../../app-instance.ts';
  import { fromSlice } from '../../slice.svelte.ts';
  import Markdown from '../../components/Markdown.svelte';
  import TeamLogo from '../../components/TeamLogo.svelte';
  import ImageViewer, { type ViewerImage } from '../../components/pr/ImageViewer.svelte';
  import { tip } from '../../lib/ui.ts';

  const tstSlice = fromSlice(app.testing.state);
  const mobileSlice = fromSlice(app.mobile);
  const metaSlice = fromSlice(app.store.meta);
  const s = $derived(tstSlice.current);
  const active = $derived(s.active);
  const mobile = $derived(mobileSlice.current);
  const layer = $derived(!mobile ? null : s.mobileDetail && active ? 'detail' : 'list');
  const teamBadge = $derived(s.team ? metaSlice.current?.teams.find((x) => x.key === s.team) : null);
  const teamLogoData = $derived(teamBadge ? app.list.teamBadge(teamBadge._id) : null);

  const checkedCount = $derived(s.sessionChecked.length);
  const remainingCount = $derived(s.totalInReview);
  const progressPct = $derived(checkedCount + remainingCount > 0 ? Math.round((checkedCount / (checkedCount + remainingCount)) * 100) : 0);

  let reworkEl = $state<HTMLTextAreaElement>();
  let viewer = $state<{ images: ViewerImage[]; index: number } | null>(null);
  let listEl = $state<HTMLElement | null>(null);
  let detailEl = $state<HTMLElement | null>(null);
  const selectedId = $derived(s.selectedId);

  $effect(() => {
    const id = selectedId;
    if (detailEl) detailEl.scrollTop = 0;
    if (!id || !listEl) return;
    listEl.querySelector<HTMLElement>(`[data-issue-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
  });

  $effect(() => {
    void s.reworkFocusTick;
    if (!s.reworkOpen) return;
    void tick().then(() => reworkEl?.focus());
  });

  function openViewer(images: ViewerImage[], index: number) {
    viewer = { images, index };
  }

  function openShot(index: number) {
    if (!active) return;
    const images: ViewerImage[] = active.screenshots.map((shot) => ({
      src: shot.src,
      alt: shot.alt,
      href: shot.src,
    }));
    openViewer(images, index);
  }

  function openIssueLink(e: MouseEvent, key: string) {
    if (e.metaKey || e.ctrlKey || e.button !== 0) return;
    e.preventDefault();
    app.nav.go({ name: 'issue', key });
  }

  function openPrLink(e: MouseEvent, repo: string, number: number) {
    if (e.metaKey || e.ctrlKey || e.button !== 0) return;
    e.preventDefault();
    app.nav.go({ name: 'pr', repo, number });
  }

  function sourceLabel(source: 'notes' | 'description' | 'comment') {
    if (source === 'notes') return t('Testing notes');
    if (source === 'comment') return t('Comment');
    return t('Description');
  }
</script>

<header class="location-bar tst-bar" data-testid="location-bar">
  {#if layer === 'detail'}
    <button class="icon-btn plain" aria-label={t('Back')} data-testid="testing-back" onclick={() => app.testing.closeMobileDetail()}>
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
      <span class="icon">{@html ICON.testing}</span><span class="crumb-title">{tc('area', 'Testing')}</span>
    </span>
    {#if s.enabled}
      <span class="tst-progress-pill tnum" data-testid="testing-progress">
        <span>{t('{checked} checked · {remaining} remaining', { checked: checkedCount, remaining: remainingCount })}</span>
        {#if checkedCount + remainingCount > 0}
          <span class="tst-progress-track" aria-hidden="true">
            <span class="tst-progress-fill" style:width="{progressPct}%"></span>
          </span>
        {/if}
      </span>
    {/if}
  </div>
  <span class="bar-spacer"></span>
  {#if s.enabled && active}
    <button
      class="btn ghost small"
      title={tip(t('Open issue'), 'testing.openIssue')}
      data-testid="testing-open-issue"
      onclick={() => app.testing.openIssue()}
    >
      <span class="icon">{@html ICON.open}</span><span class="btn-label">{t('Open issue')}</span>
    </button>
  {/if}
</header>

{#if !s.enabled}
  <div class="tst-empty" data-testid="testing-disabled">
    <div class="tst-empty-icon"><span class="icon">{@html ICON.testing}</span></div>
    <div class="tst-empty-title">{t('Testing protocol is turned off for {team}', { team: s.teamName })}</div>
    <div class="tst-empty-text">
      {#if s.wikiOnly}
        {t('Knowledge-only teams have no issues, so the testing protocol is not available.')}
      {:else}
        {t('Check issues in review step by step, inspect screenshots in full size, and approve or send back for rework.')}
      {/if}
    </div>
    <div class="tst-empty-actions">
      {#if !s.wikiOnly}
        <button class="btn primary" data-testid="testing-enable" onclick={() => void app.testing.enableFeature()}>
          {t('Turn on Testing')}
        </button>
      {/if}
      {#if s.team}
        <button class="btn ghost" onclick={() => app.openTeamSettings(s.team)}>
          {t('Team settings')}
        </button>
      {/if}
    </div>
  </div>
{:else}
  <div class="tst-shell" data-layer={layer ?? undefined} data-testid="testing-page">
    <section class="tst-queue-pane" aria-label={t('Testing queue')}>
      <div class="tst-filters">
        <div class="tst-search-wrap">
          <span class="icon">{@html ICON.search}</span>
          <input
            type="search"
            class="tst-search"
            value={s.query}
            placeholder={t('Filter issues in review …')}
            aria-label={t('Filter issues in review')}
            data-testid="testing-search"
            oninput={(e) => app.testing.setQuery(e.currentTarget.value)}
          />
          {#if s.query}
            <button
              type="button"
              class="tst-search-clear"
              aria-label={t('Clear search')}
              onclick={() => app.testing.setQuery('')}
            >
              <span class="icon">{@html ICON.close}</span>
            </button>
          {/if}
        </div>
        {#if s.projects.length > 0}
          <div class="tst-project-row">
            <span class="dp-select">
              <select
                aria-label={t('Project')}
                data-testid="testing-project-filter"
                value={s.projectId ?? ''}
                onchange={(e) => app.testing.setProject(e.currentTarget.value || null)}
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

      <div class="tst-queue-scroll" data-testid="testing-queue" bind:this={listEl}>
        {#if s.groups.length === 0}
          <div class="tst-empty" data-testid="testing-queue-empty">
            <div class={['tst-empty-icon', checkedCount > 0 && remainingCount === 0 && 'done']}>
              <span class="icon">{@html checkedCount > 0 && remainingCount === 0 ? ICON.check : ICON.testing}</span>
            </div>
            <div class="tst-empty-title">
              {#if s.query || s.projectId}
                {t('No matching issues in review')}
              {:else if checkedCount > 0}
                {t('All caught up')}
              {:else}
                {t('Nothing in review')}
              {/if}
            </div>
            <div class="tst-empty-text">
              {#if s.query || s.projectId}
                {t('Clear the filter to see all issues waiting for review.')}
              {:else if checkedCount > 0}
                {t('{checked} checked in this session, 0 remaining in review.', { checked: checkedCount })}
              {:else}
                {t('Issues moved to "In Review" appear here automatically for step-by-step acceptance.')}
              {/if}
            </div>
            {#if s.query || s.projectId}
              <div class="tst-empty-actions">
                <button
                  class="btn ghost small"
                  onclick={() => {
                    app.testing.setQuery('');
                    app.testing.setProject(null);
                  }}
                >
                  {t('Clear filters')}
                </button>
              </div>
            {/if}
          </div>
        {:else}
          {#each s.groups as group (group.key)}
            <div class={['tst-group', group.skipped && 'skipped']} data-testid="testing-group">
              <div class="tst-group-head">
                <span>{group.projectName}</span>
                <span class="tnum">{group.items.length}</span>
              </div>
              {#each group.items as item (item.id)}
                <button
                  class={['tst-row', s.selectedId === item.id && 'active', item.skipped && 'skipped']}
                  data-testid="testing-row"
                  data-issue-id={item.id}
                  data-issue-key={item.key}
                  data-skipped={item.skipped ? '1' : '0'}
                  onclick={() => app.testing.select(item.id, { openMobile: mobile })}
                >
                  <div class="tst-row-top">
                    <span class="icon mi p-priority p-{item.issue.priority}" aria-hidden="true"></span>
                    <span class="tst-row-key">{item.key}</span>
                    <span class="grow"></span>
                    <span>{relativeTime(item.issue.updatedAt)}</span>
                  </div>
                  <div class="tst-row-title">{item.issue.title}</div>
                  <div class="tst-row-foot">
                    {#if item.stepsTotal > 0}
                      <span class={['tst-step-badge tnum', item.stepsDone === item.stepsTotal && 'complete']}>
                        {t('{done}/{total} steps', { done: item.stepsDone, total: item.stepsTotal })}
                      </span>
                    {:else}
                      <span class="tst-step-badge">{t('Review')}</span>
                    {/if}
                    {#if item.skipped}
                      <span class="tst-step-badge">{t('Skipped')}</span>
                    {/if}
                  </div>
                </button>
              {/each}
            </div>
          {/each}
        {/if}

        {#if s.sessionChecked.length > 0}
          <div class="tst-session" data-testid="testing-session">
            <div class="tst-group-head">
              <span>{t('Checked this session')}</span>
              <span class="tnum">{s.sessionChecked.length}</span>
            </div>
            {#each s.sessionChecked as done (done.id)}
              <a
                class="tst-session-row"
                href="/issue/{done.key}"
                onclick={(e) => openIssueLink(e, done.key)}
              >
                <span class={['tst-session-dot', done.verdict]} aria-hidden="true"></span>
                <span class="tst-row-key">{done.key}</span>
                <span class="tst-session-title">{done.title}</span>
              </a>
            {/each}
          </div>
        {/if}
      </div>

      <div class="tst-list-foot" aria-hidden="true">
        <span><kbd>J</kbd><kbd>K</kbd>{t('Navigate')}</span>
        <span><kbd>1</kbd>{t('Approve')}</span>
        <span><kbd>2</kbd>{t('Rework')}</span>
        <span><kbd>3</kbd>{t('Skip')}</span>
        <span><kbd>O</kbd>{tc('verb', 'Open')}</span>
      </div>
    </section>

    <section class="tst-detail-pane" aria-label={t('Issue review')} data-testid="testing-detail">
      {#if !active}
        <div class="tst-empty">
          <div class={['tst-empty-icon', checkedCount > 0 && remainingCount === 0 && 'done']}>
            <span class="icon">{@html checkedCount > 0 && remainingCount === 0 ? ICON.check : ICON.testing}</span>
          </div>
          <div class="tst-empty-title">
            {checkedCount > 0 && remainingCount === 0 ? t('All issues checked') : t('Select an issue to test')}
          </div>
          <div class="tst-empty-text">
            {checkedCount > 0 && remainingCount === 0
              ? t('No issues remain in review for {team}.', { team: s.teamName })
              : t('Pick an issue from the queue on the left to start checking.')}
          </div>
        </div>
      {:else}
        {@const item = active.item}
        <div class="tst-detail-scroll" bind:this={detailEl}>
          <div class="tst-detail-inner">
            <div class="tst-head">
              <div class="tst-head-meta">
                <a
                  class="tst-key-link"
                  href="/issue/{item.key}"
                  data-testid="testing-issue-key"
                  onclick={(e) => openIssueLink(e, item.key)}
                >
                  <span>{item.key}</span>
                  <span class="icon">{@html ICON.open}</span>
                </a>
                {#if item.issue.priority > 0}
                  <span class="tst-meta-chip">
                    <span class="icon mi p-priority p-{item.issue.priority}" aria-hidden="true"></span>
                    {PRIORITY_LABEL[item.issue.priority]}
                  </span>
                {/if}
                {#if item.projectName}
                  <span class="tst-meta-chip">{item.projectName}</span>
                {/if}
                {#each item.labels as label (label._id)}
                  <span class="tst-meta-chip">
                    <span class="label-dot" style:--hue={label.hue}></span>
                    {label.name}
                  </span>
                {/each}
                {#each active.pullRequests as pr (pr._id)}
                  <a
                    class={['tst-meta-chip', pr.state === 'merged' ? 'pr-merged' : pr.state === 'open' ? 'pr-open' : '']}
                    href="/pr/{pr.repo}/{pr.number}"
                    data-testid="testing-pr-link"
                    onclick={(e) => openPrLink(e, pr.repo, pr.number)}
                  >
                    <span class="icon">{@html ICON.pr}</span>
                    <span>#{pr.number}</span>
                  </a>
                {/each}
              </div>
              <h1 class="tst-title" data-testid="testing-issue-title">{item.issue.title}</h1>
            </div>

            {#if active.steps.length > 0}
              <div class="tst-card" data-testid="testing-steps">
                <div class="tst-card-head">
                  <span class="tst-section-title">{t('Test steps')}</span>
                  <span class={['tst-step-badge tnum', item.stepsDone === item.stepsTotal && 'complete']} data-testid="testing-steps-count">
                    {t('{done} / {total} done', { done: item.stepsDone, total: item.stepsTotal })}
                  </span>
                </div>
                <div class="tst-steps">
                  {#each active.steps as step (step.id)}
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={step.done}
                      class={['tst-step', step.done && 'done']}
                      data-testid="testing-step"
                      data-step-id={step.id}
                      onclick={() => void app.testing.toggleStep(step.id)}
                    >
                      <span class="tst-check" aria-hidden="true">
                        {#if step.done}<span class="icon">{@html ICON.check}</span>{/if}
                      </span>
                      <span class="tst-step-text">{step.text}</span>
                    </button>
                  {/each}
                </div>
              </div>
            {/if}

            {#if active.notes}
              <div class="tst-card" data-testid="testing-notes">
                <div class="tst-card-head">
                  <span class="tst-section-title">{t('Testing notes')}</span>
                </div>
                <Markdown markdown={active.notes} onimage={openViewer} />
              </div>
            {/if}

            {#if active.screenshots.length > 0}
              <div class="tst-card" data-testid="testing-screenshots">
                <div class="tst-card-head">
                  <span class="tst-section-title">{t('Screenshots')}</span>
                  <span class="tst-fallback-hint tnum">{active.screenshots.length}</span>
                </div>
                <div class="tst-shots">
                  {#each active.screenshots as shot, i (shot.src)}
                    <button
                      type="button"
                      class="tst-shot"
                      data-testid="testing-screenshot"
                      onclick={() => openShot(i)}
                    >
                      <span class="tst-shot-frame">
                        <img src={shot.src} alt={shot.alt || t('Screenshot')} loading="lazy" referrerpolicy="no-referrer" />
                      </span>
                      <span class="tst-shot-cap">
                        <span class="tst-shot-alt">{shot.alt || t('Screenshot')}</span>
                        <span>{sourceLabel(shot.source)}</span>
                      </span>
                    </button>
                  {/each}
                </div>
              </div>
            {/if}

            <div class="tst-card" data-testid="testing-description">
              <div class="tst-card-head">
                <span class="tst-section-title">{t('Description')}</span>
                {#if active.steps.length === 0 && !active.notes}
                  <span class="tst-fallback-hint">{t('No structured test steps — review from description')}</span>
                {/if}
              </div>
              {#if active.detailLoading}
                <div class="tst-fallback-hint">{t('Loading details …')}</div>
              {:else if active.description.trim()}
                <Markdown markdown={active.description} onimage={openViewer} />
              {:else}
                <div class="tst-fallback-hint">{t('No description yet.')}</div>
              {/if}
            </div>

            {#if active.comments.length > 0}
              <div class="tst-card" data-testid="testing-comments">
                <div class="tst-card-head">
                  <span class="tst-section-title">{t('Comments')}</span>
                  <span class="tst-fallback-hint tnum">{active.comments.length}</span>
                </div>
                <div class="tst-comments">
                  {#each active.comments as comment (comment.id)}
                    <div class="tst-comment">
                      <div class="tst-comment-head">
                        <span class="tst-comment-author">{comment.authorName}</span>
                        <span>{relativeTime(comment.createdAt)}</span>
                      </div>
                      <Markdown markdown={comment.body} onimage={openViewer} />
                    </div>
                  {/each}
                </div>
              </div>
            {/if}
          </div>
        </div>

        <footer class="tst-footer">
          <div class="tst-footer-inner">
            {#if s.reworkOpen}
              <div class="tst-rework-box" data-testid="testing-rework-panel">
                <label class="tst-rework-label" for="tst-rework-note">
                  {t('What needs rework on {key}?', { key: item.key })}
                </label>
                <textarea
                  id="tst-rework-note"
                  bind:this={reworkEl}
                  rows={3}
                  value={s.reworkNote}
                  placeholder={t('Describe the issue found during testing. Posts a warning comment and moves the issue back to Todo …')}
                  data-testid="testing-rework-note"
                  oninput={(e) => app.testing.setReworkNote(e.currentTarget.value)}
                  onkeydown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      e.stopPropagation();
                      app.testing.closeRework();
                    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault();
                      void app.testing.submitRework();
                    }
                  }}
                ></textarea>
                <div class="tst-rework-actions">
                  <button type="button" class="btn ghost" disabled={s.busy} onclick={() => app.testing.closeRework()}>
                    {t('Cancel')}
                  </button>
                  <button
                    type="button"
                    class="tst-rework-send"
                    disabled={s.busy || !s.reworkNote.trim()}
                    data-testid="testing-rework-submit"
                    onclick={() => void app.testing.submitRework()}
                  >
                    {t('Send back for rework')}
                  </button>
                </div>
              </div>
            {:else}
              <div class="tst-verdicts">
                <button
                  type="button"
                  class="tst-verdict tst-btn-approve"
                  disabled={s.busy}
                  data-testid="testing-approve"
                  onclick={() => void app.testing.approve()}
                >
                  <span class="icon">{@html ICON.check}</span>
                  <span>{t('Approve')}</span>
                  <kbd>1</kbd>
                </button>
                <button
                  type="button"
                  class="tst-verdict tst-btn-rework"
                  disabled={s.busy}
                  data-testid="testing-rework"
                  onclick={() => app.testing.openRework()}
                >
                  <span class="icon">{@html ICON.close}</span>
                  <span>{t('Needs rework')}</span>
                  <kbd>2</kbd>
                </button>
                <button
                  type="button"
                  class="tst-verdict tst-btn-skip"
                  disabled={s.busy}
                  data-testid="testing-skip"
                  onclick={() => app.testing.skip()}
                >
                  <span>{t('Skip')}</span>
                  <kbd>3</kbd>
                </button>
              </div>
            {/if}
          </div>
        </footer>
      {/if}
    </section>
  </div>
{/if}

{#if viewer}
  <ImageViewer images={viewer.images} bind:index={viewer.index} onclose={() => (viewer = null)} />
{/if}
