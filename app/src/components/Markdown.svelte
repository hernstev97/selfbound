<script module lang="ts">
  // Agent details the reader opened, per `keep` key, while the app runs.
  const opened = new Map<string, Set<number>>();
</script>

<script lang="ts">
  // Rendered Markdown (marked + DOMPurify, loaded on demand). Plain text until the library is loaded.
  // Code blocks with a language get highlighted a moment later (own chunks); every block gets a
  // "Copy" button and the language at the top right. With `ontoggle` tasks can be clicked, with
  // `onlang` the language chosen (description, your own comments); the change happens in the source
  // text (lib/tasks.ts, lib/codeLang.ts), not here.
  import type { Attachment } from 'svelte/attachments';
  import { parsePath } from '@selfbound/core';
  import { t } from '@selfbound/core/i18n';
  import { languageLabel } from '../lib/languages.ts';
  import { fenceGrammars, grammarsReady, loadGrammars } from '../lib/highlightLoad.ts';
  import { cardEmbeds, driveEmbeds, highlightVersion, onHighlightChange, onMarkdownReady, renderMarkdown, setLinkKeys, withoutAgentDetails } from '../lib/markdown.ts';
  import LangPicker from './LangPicker.svelte';
  import type { ViewerImage } from './pr/ImageViewer.svelte';
  import { app } from '../app-instance.ts';

  interface Props {
    markdown: string;
    class?: string;
    ontoggle?: (index: number, total: number) => void;
    onlang?: (index: number, total: number, lang: string) => void;
    onimage?: (images: ViewerImage[], index: number) => void;
    /** Remembers which agent details are open under this key (issue or page id) while the app runs */
    keep?: string;
  }

  let { markdown, class: cls = '', ontoggle, onlang, onimage, keep }: Props = $props();
  let ready = $state(false);
  let colors = $state(highlightVersion());
  const grammars = $derived(fenceGrammars(markdown));
  $effect(() => {
    const meta = app.store.meta.get();
    if (meta) setLinkKeys(meta.teams.flatMap((team) => [team.key, ...(team.previousKeys ?? [])]));
  });
  $effect(() => onMarkdownReady(() => (ready = true)));
  $effect(() => {
    colors = highlightVersion(); // a change between init and now
    return onHighlightChange((loaded) => {
      if (grammars.length === 0) return;
      if (loaded && !grammars.some((g) => loaded.includes(g))) return;
      colors = highlightVersion();
    });
  });
  const html = $derived.by(() => {
    void colors; // render again once highlighting is loaded or the theme changed
    return ready ? renderMarkdown(markdown) : null;
  });

  $effect(() => {
    if (ready && grammars.length > 0 && !grammarsReady(grammars)) loadGrammars(grammars).catch(() => {}); // if loading fails, the block stays plain
  });

  let root = $state<HTMLElement>();

  // After every new HTML (reads `html`, so it runs again afterwards): insert Drive players and
  // YouTube/X cards once they become visible.
  const embeds: Attachment<HTMLElement> = (el) => {
    void html;
    const stopDrive = driveEmbeds(el);
    const stopCards = cardEmbeds(el);
    return () => {
      stopDrive?.();
      stopCards?.();
    };
  };

  // Issue mentions get their live status icon and title.
  const mentions: Attachment<HTMLElement> = (el) => {
    void html;
    if (!el.querySelector('a.xlink-issue')) return;
    let stop: (() => void) | undefined;
    let gone = false;
    import('../lib/mentions.ts').then(({ decorateMentions }) => {
      if (!gone) stop = decorateMentions(el, app.store);
    }, () => {}); // if loading fails, the links stay plain
    return () => {
      gone = true;
      stop?.();
    };
  };

  // Visual blocks (```mermaid …): drawn once visible; the module loads only if the text has one.
  const blocks: Attachment<HTMLElement> = (el) => {
    void html;
    if (!el.querySelector('.vblock[data-block]')) return;
    let stop: (() => void) | undefined;
    let gone = false;
    import('../lib/blocks/mount.ts').then(({ mountBlocks }) => {
      if (!gone) stop = mountBlocks(el);
    }, () => {}); // if loading fails, the source block stays
    return () => {
      gone = true;
      stop?.();
    };
  };

  // Buttons are added after sanitizing (DOMPurify deliberately drops <button>).
  // Language: selectable where editing is allowed, otherwise only its name (and only if set).
  $effect(() => {
    html;
    const editable = !!onlang;
    if (!root) return;
    const copyText = t('Copy');
    const chooseText = t('Choose language');
    for (const block of root.querySelectorAll<HTMLElement>('.codeblock')) {
      block.querySelector('.codebar')?.remove();
      const bar = document.createElement('div');
      bar.className = 'codebar';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'codecopy';
      button.dataset.testid = 'code-copy';
      button.textContent = copyText;
      bar.append(button);
      const lang = block.dataset.lang ?? '';
      if (editable || lang) {
        const label = document.createElement(editable ? 'button' : 'span');
        label.className = lang ? 'codelang' : 'codelang empty';
        label.dataset.testid = 'code-lang';
        label.textContent = languageLabel(lang);
        if (label instanceof HTMLButtonElement) {
          label.type = 'button';
          label.title = chooseText;
          label.setAttribute('aria-haspopup', 'listbox');
        }
        bar.append(label);
      }
      block.append(bar);
    }
  });

  // Agent details (`> [!AGENT]`) start closed. One the reader opened stays open when the text renders
  // again (a ticked task, a saved edit) and, with `keep`, when the same issue is shown again. Closed ones
  // are set too: another issue with the same text keeps the DOM.
  const local = new Set<number>();
  $effect(() => {
    html;
    const set = keep ? opened.get(keep) : local;
    if (!root) return;
    root.querySelectorAll<HTMLDetailsElement>('details.callout-agent').forEach((el, i) => {
      const want = !!set?.has(i);
      if (el.open !== want) {
        el.dataset.syncOpen = String(want);
        el.open = want;
      }
    });
  });
  function setAgentOpen(el: HTMLDetailsElement, open: boolean) {
    if (!root) return;
    const i = [...root.querySelectorAll('details.callout-agent')].indexOf(el);
    if (i < 0) return; // replaced in the meantime
    const set = keep ? (opened.get(keep) ?? remember(keep)) : local;
    if (open) set.add(i);
    else set.delete(i);
  }
  // `toggle` does not bubble: caught on the way down.
  function agentToggle(event: Event) {
    const el = event.target as HTMLElement;
    if (!root || !(el instanceof HTMLDetailsElement) || !el.classList.contains('callout-agent')) return;
    if (el.dataset.syncOpen !== undefined) {
      const expected = el.dataset.syncOpen === 'true';
      delete el.dataset.syncOpen;
      if (el.open === expected) return;
    }
    setAgentOpen(el, el.open);
  }
  function remember(key: string) {
    if (opened.size >= 200) opened.delete(opened.keys().next().value!);
    const set = new Set<number>();
    opened.set(key, set);
    return set;
  }

  let picker = $state<{ index: number; total: number; current: string; anchor: DOMRect } | null>(null);

  function pickLang(lang: string) {
    const p = picker;
    picker = null;
    if (p && onlang) onlang(p.index, p.total, lang);
  }

  // Make tasks clickable (DOMPurify sets them to `disabled`).
  $effect(() => {
    html;
    if (!root || !ontoggle) return;
    root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((box, i) => {
      box.disabled = false;
      box.dataset.task = String(i);
      box.dataset.testid = 'task-box';
      box.setAttribute('aria-label', box.checked ? t('Mark as open') : t('Mark as done'));
    });
  });

  async function onclick(event: MouseEvent) {
    // Opening or closing agent details does not start editing the text.
    const summary = (event.target as Element).closest('summary');
    if (summary) {
      event.stopPropagation();
      const details = summary.closest<HTMLDetailsElement>('details.callout-agent');
      if (details) {
        // Record synchronously for the current `keep` before navigation can race the async `toggle` event.
        const next = !details.open;
        details.dataset.syncOpen = String(next);
        setAgentOpen(details, next);
      }
      return;
    }
    // Using a chart (table toggle, hovering and clicking in the plot) does not start editing the text.
    if ((event.target as Element).closest('.vchart-toggle, .vchart-svg, .vchart-table')) {
      event.stopPropagation();
      return;
    }
    const box = (event.target as Element).closest<HTMLInputElement>('input[data-task]');
    if (box && ontoggle) {
      // The check mark comes with the saved text (optimistically), not from the browser.
      event.preventDefault();
      event.stopPropagation();
      ontoggle(Number(box.dataset.task), root?.querySelectorAll('input[data-task]').length ?? 0);
      return;
    }
    const langButton = (event.target as Element).closest<HTMLButtonElement>('button.codelang');
    if (langButton && onlang && root) {
      event.stopPropagation();
      const blocks = [...root.querySelectorAll<HTMLElement>('.codeblock')];
      const block = langButton.closest<HTMLElement>('.codeblock')!;
      picker = { index: blocks.indexOf(block), total: blocks.length, current: block.dataset.lang ?? '', anchor: langButton.getBoundingClientRect() };
      return;
    }
    // Links into the app (knowledge page, issue): without a modifier key, open in the app instead of reloading.
    const nav = (event.target as Element).closest<HTMLAnchorElement>('a[data-nav]');
    if (nav) {
      event.stopPropagation();
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
      event.preventDefault();
      const page = parsePath(nav.getAttribute('href') ?? '');
      if (page.name === 'issue' || page.name === 'article') app.nav.go(page);
      return;
    }
    // Click on an embedded image: open the in-tab image viewer when the host supplies `onimage`.
    if (onimage && root && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      const img = (event.target as Element).closest('img');
      if (img instanceof HTMLImageElement) {
        const viewable = (el: HTMLImageElement) => !(el.complete && el.naturalWidth > 0 && el.naturalWidth < 48 && el.naturalHeight < 48);
        if (viewable(img)) {
          event.preventDefault();
          event.stopPropagation();
          const all = [...root.querySelectorAll('img')].filter(viewable);
          const images = all.map((el) => ({
            src: el.currentSrc || el.src,
            alt: el.getAttribute('alt') ?? '',
            href: el.closest('a')?.getAttribute('href') || el.src,
          }));
          onimage(images, Math.max(0, all.indexOf(img)));
          return;
        }
      }
    }
    const button = (event.target as Element).closest<HTMLButtonElement>('.codecopy');
    if (!button) return;
    event.stopPropagation();
    const code = button.closest('.codeblock')?.querySelector('code')?.textContent ?? '';
    try {
      await navigator.clipboard.writeText(code);
      button.textContent = t('Copied');
    } catch {
      button.textContent = t('Not possible');
    }
    setTimeout(() => (button.textContent = t('Copy')), 1500);
  }
</script>

{#if html !== null}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class={['md', onimage && 'md-zoomable', cls]} bind:this={root} {onclick} ontogglecapture={agentToggle} {@attach embeds} {@attach blocks} {@attach mentions}>{@html html}</div>
{:else}
  <!-- Until the renderer is loaded: the source, without the agent details that will show closed -->
  <div class={['md', cls]} style="white-space: pre-wrap">{withoutAgentDetails(markdown)}</div>
{/if}

{#if picker && onlang}
  <LangPicker current={picker.current} anchor={picker.anchor} onpick={pickLang} onclose={() => (picker = null)} />
{/if}

<style>
  .md :global(img) {
    max-width: 100%;
    height: auto;
    border-radius: 6px;
    vertical-align: top;
  }
  .md.md-zoomable :global(img) {
    cursor: zoom-in;
  }
  .md :global(a.md-img) {
    display: inline-block;
    max-width: 100%;
    border-radius: 6px;
    outline-offset: 2px;
  }
  .md :global(a.md-img img) {
    display: block;
    /* Light images in the dark theme (and vice versa) need an edge. */
    box-shadow: 0 0 0 1px var(--border);
  }
  .md :global(.upload-note) {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-radius: 6px;
    border: 1px dashed var(--border-strong);
    color: var(--text-muted);
    font-size: 0.92em;
  }
  .md :global(.upload-note.failed) {
    color: var(--danger-text);
    border-color: color-mix(in oklch, var(--danger) 50%, transparent);
  }
  .md :global(.drive-embed) {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-width: 640px;
    margin: 0.5em 0;
  }
  .md :global(.drive-embed iframe) {
    width: 100%;
    aspect-ratio: 16 / 9;
    border: 0;
    border-radius: 8px;
    background: var(--bg-raised);
    box-shadow: 0 0 0 1px var(--border);
  }
  .md :global(.drive-open) {
    font-size: 0.86em;
    color: var(--text-muted);
  }
</style>
