<script lang="ts">
  // Color picker: the dot shows the color, a click opens the palette.
  import { HUES } from '@selfbound/core/app/admin';
  import { t } from '@selfbound/core/i18n';
  import { backCloses, keepInView } from '../../lib/ui.ts';

  let { hue, pick, label = t('Color'), testid }: { hue: number; pick: (hue: number) => void; label?: string; testid?: string } = $props();
  let open = $state(false);
  let trigger = $state<HTMLButtonElement>();

  function outside(node: HTMLElement) {
    const onDown = (e: PointerEvent) => {
      if (!node.contains(e.target as Node) && e.target !== trigger) open = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      open = false;
      trigger?.focus();
    };
    const timer = setTimeout(() => window.addEventListener('pointerdown', onDown));
    window.addEventListener('keydown', onKey, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }
</script>

<span class="hue-picker">
  <button type="button" class="hue-dot" style:--hue={hue} aria-label={label} aria-expanded={open} title={label} data-testid={testid} bind:this={trigger} onclick={() => (open = !open)}></button>
  {#if open}
    <span class="hue-pop" role="listbox" aria-label={label} {@attach outside} {@attach keepInView} {@attach backCloses(() => (open = false))}>
      {#each HUES as h (h)}
        <button
          type="button"
          class={['hue-dot', h === hue && 'on']}
          style:--hue={h}
          role="option"
          aria-selected={h === hue}
          aria-label={t('Hue {hue}', { hue: h })}
          onclick={() => {
            open = false;
            if (h !== hue) pick(h);
          }}
        ></button>
      {/each}
    </span>
  {/if}
</span>
