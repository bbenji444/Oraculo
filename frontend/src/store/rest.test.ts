// @vitest-environment jsdom
/**
 * El reposo (`store/rest.ts`): tras el tiempo sin uso entra en reposo, marca
 * `<html data-reposo>` y cualquier uso lo despierta al instante.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isResting, REST_AFTER_MS, startRestWatch, useRestStore } from './rest';

let stop: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
});

function hide(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('reposo', () => {
  it('son 10 s sin uso (Benji, 14/12/2026)', () => {
    expect(REST_AFTER_MS).toBe(10_000);
  });

  it('sin uso entra en reposo y marca el html', () => {
    stop = startRestWatch();
    vi.advanceTimersByTime(REST_AFTER_MS - 1);
    expect(isResting()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(isResting()).toBe(true);
    expect(document.documentElement.dataset.reposo).toBe('');
  });

  it('mover el mouse aplaza el reposo y lo despierta al instante', () => {
    stop = startRestWatch();
    vi.advanceTimersByTime(REST_AFTER_MS - 1000);
    window.dispatchEvent(new Event('pointermove'));
    vi.advanceTimersByTime(REST_AFTER_MS - 1);
    expect(isResting()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(isResting()).toBe(true);

    window.dispatchEvent(new Event('touchstart'));
    expect(isResting()).toBe(false);
    expect(document.documentElement.dataset.reposo).toBeUndefined();
    // Y vuelve a contar desde ahí.
    vi.advanceTimersByTime(REST_AFTER_MS);
    expect(isResting()).toBe(true);
  });

  it('cuentan también las teclas, la rueda y el desplazamiento', () => {
    stop = startRestWatch();
    for (const name of ['keydown', 'wheel', 'scroll', 'pointerdown']) {
      vi.advanceTimersByTime(REST_AFTER_MS);
      expect(isResting()).toBe(true);
      window.dispatchEvent(new Event(name));
      expect(isResting()).toBe(false);
    }
  });

  it('con la pestaña oculta, en reposo de una vez; al volver, despierta', () => {
    stop = startRestWatch();
    hide(true);
    expect(isResting()).toBe(true);
    hide(false);
    expect(isResting()).toBe(false);
  });

  it('al dejar de vigilar sale del reposo', () => {
    stop = startRestWatch();
    vi.advanceTimersByTime(REST_AFTER_MS);
    stop();
    stop = undefined;
    expect(useRestStore.getState().resting).toBe(false);
    expect(document.documentElement.dataset.reposo).toBeUndefined();
  });
});
