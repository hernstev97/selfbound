<script lang="ts">
  // Modal dialog to create a new decision from the UI (N or "+ New decision").
  import { ICON, type ProjectDoc } from '@selfbound/core';
  import { DECISION_LIMITS, defaultOptionId } from '@selfbound/backend/shared/review';
  import { t } from '@selfbound/core/i18n';
  import type { Id } from '@selfbound/backend/dataModel';
  import { app } from '../../app-instance.ts';
  import { imageInput, pickImages, textareaField } from '../../lib/imageInput.ts';
  import { leave } from '../../lib/motion.ts';
  import { modal } from '../../lib/modal.ts';
  import { autofocus, backCloses } from '../../lib/ui.ts';

  let { projects, busy, close }: { projects: ProjectDoc[]; busy: boolean; close: () => void } = $props();

  interface OptionDraft {
    key: number;
    label: string;
    description: string;
    recommended: boolean;
  }

  let nextKey = 3;
  let title = $state('');
  let context = $state('');
  let projectId = $state('');
  let issueKey = $state('');
  let options = $state<OptionDraft[]>([
    { key: 1, label: '', description: '', recommended: false },
    { key: 2, label: '', description: '', recommended: false },
  ]);
  let contextEl = $state<HTMLTextAreaElement>();
  let formEl = $state<HTMLFormElement>();

  function addOption() {
    if (options.length >= DECISION_LIMITS.optionsMax) return;
    options = [...options, { key: nextKey++, label: '', description: '', recommended: false }];
  }

  function removeOption(key: number) {
    options = options.filter((o) => o.key !== key);
  }

  function toggleRecommended(key: number) {
    options = options.map((o) => ({ ...o, recommended: o.key === key ? !o.recommended : false }));
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle || busy) return;
    const filledOptions = options
      .map((o, i) => ({
        id: defaultOptionId(i),
        label: o.label.trim(),
        ...(o.description.trim() ? { description: o.description.trim() } : {}),
        ...(o.recommended ? { recommended: true } : {}),
      }))
      .filter((o) => o.label.length > 0);
    await app.decisions.create({
      title: cleanTitle,
      context: context.trim() || undefined,
      options: filledOptions,
      projectId: (projectId || undefined) as Id<'projects'> | undefined,
      issueKey: issueKey.trim() || undefined,
    });
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="overlay dialog-overlay"
  out:leave|global
  {@attach modal({ focus: false })}
  {@attach backCloses(() => close())}
  onpointerdown={(e) => {
    if (e.target === e.currentTarget) close();
  }}
  onkeydown={(e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  }}
>
  <div class="dialog dec-dialog" role="dialog" aria-modal="true" aria-label={t('New decision')} data-testid="decision-create-dialog">
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <form
      class="dec-dialog-form"
      bind:this={formEl}
      onsubmit={submit}
      onkeydown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && title.trim() && !busy) {
          e.preventDefault();
          formEl?.requestSubmit();
        }
      }}
    >
    <h2 class="dialog-title">{t('New decision')}</h2>
    <div class="dec-dialog-body">
      <div class="dec-field">
        <label for="dec-new-title">{t('Question')}</label>
        <input
          id="dec-new-title"
          type="text"
          bind:value={title}
          maxlength={DECISION_LIMITS.titleMax}
          placeholder={t('What needs to be decided?')}
          data-testid="decision-create-title"
          required
          {@attach autofocus}
        />
      </div>

      <div class="dec-field">
        <div class="dec-ctx-head">
          <label for="dec-new-context">{t('Context (Markdown)')}</label>
          <button
            type="button"
            class="btn ghost small"
            onclick={() => contextEl && pickImages(textareaField(contextEl), { create: true })}
          >
            <span class="icon">{@html ICON.image}</span>{t('Add image')}
          </button>
        </div>
        <textarea
          id="dec-new-context"
          bind:this={contextEl}
          bind:value={context}
          rows={4}
          placeholder={t('Background, trade-offs, links or paste screenshots …')}
          data-testid="decision-create-context"
          {@attach imageInput({ create: true })}
        ></textarea>
      </div>

      <div class="dec-field">
        <div class="dec-ctx-head">
          <span class="dec-field-label">{t('Options')}</span>
          {#if options.length < DECISION_LIMITS.optionsMax}
            <button type="button" class="btn ghost small" data-testid="decision-add-option" onclick={addOption}>
              <span class="icon">{@html ICON.plus}</span>{t('Add option')}
            </button>
          {/if}
        </div>
        <div class="dec-opt-editor-list">
          {#each options as opt, i (opt.key)}
            <div class="dec-opt-editor">
              <span class="dec-opt-id-pill">{defaultOptionId(i)}</span>
              <input
                type="text"
                bind:value={opt.label}
                maxlength={DECISION_LIMITS.optionLabelMax}
                placeholder={t('Option {id}', { id: defaultOptionId(i) })}
                data-testid="decision-option-label-{i}"
              />
              <button
                type="button"
                class={['btn small', opt.recommended ? 'primary' : 'ghost']}
                title={t('Mark as recommended')}
                aria-pressed={opt.recommended}
                onclick={() => toggleRecommended(opt.key)}
              >
                <span class="icon">{@html ICON.star}</span>
              </button>
              <button
                type="button"
                class="icon-btn plain"
                aria-label={t('Remove option')}
                onclick={() => removeOption(opt.key)}
              >
                <span class="icon">{@html ICON.close}</span>
              </button>
              <input
                type="text"
                class="dec-opt-editor-desc"
                bind:value={opt.description}
                maxlength={DECISION_LIMITS.optionDescriptionMax}
                placeholder={t('Short explanation (optional)')}
                data-testid="decision-option-desc-{i}"
              />
            </div>
          {/each}
        </div>
      </div>

      <div class="dec-dialog-row">
        {#if projects.length > 0}
          <div class="dec-field">
            <label for="dec-new-project">{t('Project (optional)')}</label>
            <span class="dp-select">
              <select id="dec-new-project" bind:value={projectId} data-testid="decision-create-project">
                <option value="">{t('None')}</option>
                {#each projects as p (p._id)}
                  <option value={p._id}>{p.name}</option>
                {/each}
              </select>
              <span class="icon">{@html ICON.chevronDown}</span>
            </span>
          </div>
        {/if}
        <div class="dec-field">
          <label for="dec-new-issue">{t('Linked issue (optional)')}</label>
          <input
            id="dec-new-issue"
            type="text"
            bind:value={issueKey}
            placeholder="SELF-117"
            data-testid="decision-create-issue"
          />
        </div>
      </div>
    </div>

    <div class="dialog-foot">
      <button type="button" class="btn ghost" onclick={close}>{t('Cancel')}</button>
      <button type="submit" class="btn primary" disabled={busy || !title.trim()} data-testid="decision-create-submit">
        {t('Create decision')}
      </button>
    </div>
    </form>
  </div>
</div>
