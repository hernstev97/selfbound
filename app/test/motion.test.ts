// @vitest-environment jsdom
// Motion tokens in CSS (app.css) and JS (lib/motion.ts) stay the same, and `leave()` cleans up its observer.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DUR, EASE, leave } from '../src/lib/motion.ts';

const css = readFileSync(join(import.meta.dirname, '../src/styles/app.css'), 'utf8');
const token = (name: string) => css.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1].trim();

describe('motion tokens', () => {
  it('durations', () => {
    for (const step of [1, 2, 3, 4] as const) expect(token(`dur-${step}`)).toBe(`${DUR[step]}ms`);
  });
  it('easing curves', () => {
    expect(token('ease')).toBe(EASE.out);
    expect(token('ease-in')).toBe(EASE.in);
    expect(token('ease-glide')).toBe(EASE.glide);
    expect(token('ease-spring')).toBe(EASE.spring);
  });
});

describe('leave transition observer cleanup', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  function setupDom() {
    document.body.innerHTML = '<div data-testid="outer"><button data-testid="inner"></button></div>';
    const instances: { disconnect: ReturnType<typeof vi.fn>; trigger: () => void }[] = [];
    class FakeObserver {
      disconnect = vi.fn();
      observe = vi.fn();
      constructor(cb: MutationCallback) {
        instances.push({ disconnect: this.disconnect, trigger: () => cb([], this as unknown as MutationObserver) });
      }
    }
    vi.stubGlobal('MutationObserver', FakeObserver);
    const node = document.querySelector('[data-testid="outer"]') as HTMLElement & { inert: boolean };
    const child = document.querySelector('[data-testid="inner"]') as HTMLElement;
    node.inert = true;
    return { node, child, instances };
  }

  it('disconnects MutationObserver on outroend so detached nodes are not retained', () => {
    vi.useFakeTimers();
    const { node, child, instances } = setupDom();
    leave(node, { duration: 90 });
    expect(node.hasAttribute('data-testid')).toBe(false);
    expect(child.hasAttribute('data-testid')).toBe(false);
    expect(instances).toHaveLength(1);
    expect(instances[0]!.disconnect).not.toHaveBeenCalled();

    node.dispatchEvent(new CustomEvent('outroend'));
    expect(instances[0]!.disconnect).toHaveBeenCalledTimes(1);
  });

  it('restores test ids and disconnects observer when inert is lifted mid-transition', () => {
    vi.useFakeTimers();
    const { node, child, instances } = setupDom();
    leave(node, { duration: 90 });
    node.inert = false;
    instances[0]!.trigger();
    expect(instances[0]!.disconnect).toHaveBeenCalledTimes(1);
    expect(node.getAttribute('data-testid')).toBe('outer');
    expect(child.getAttribute('data-testid')).toBe('inner');
  });

  it('disconnects observer via fallback timer when detached without outroend', () => {
    vi.useFakeTimers();
    const { node, instances } = setupDom();
    leave(node, { duration: 90 });
    node.remove();
    vi.advanceTimersByTime(150);
    expect(instances[0]!.disconnect).toHaveBeenCalledTimes(1);
  });
});
