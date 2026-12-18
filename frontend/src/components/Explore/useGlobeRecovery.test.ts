// @vitest-environment jsdom
/** El globo siempre se ve: se rearma o va el plano (17/12/2026). */
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MAX_GLOBE_REBUILDS } from '../../map/flatGlobe';
import { GLOBE_PROBE_MS, useGlobeRecovery } from './useGlobeRecovery';

afterEach(() => {
  vi.useRealTimers();
});

describe('useGlobeRecovery', () => {
  it('si pierde los gráficos y hay 3D, rearma el globo', () => {
    const { result } = renderHook(() => useGlobeRecovery(() => true));
    act(() => {
      result.current.fail();
    });
    expect(result.current.build).toBe(1);
    expect(result.current.down).toBeNull();
  });

  it('si Chrome bloqueó el 3D, va el globo plano y lo dice', () => {
    const { result } = renderHook(() => useGlobeRecovery(() => false));
    act(() => {
      result.current.fail();
    });
    expect(result.current.build).toBe(0);
    expect(result.current.down).toBe('blocked');
  });

  it('tras 3 rearmados seguidos, el plano; y vuelve al 3D cuando se puede', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useGlobeRecovery(() => true));
    for (let i = 0; i <= MAX_GLOBE_REBUILDS; i += 1) {
      act(() => {
        result.current.fail();
      });
    }
    expect(result.current.build).toBe(MAX_GLOBE_REBUILDS);
    expect(result.current.down).toBe('lost');
    // A los 5 minutos (la prueba de cada GLOBE_PROBE_MS cae justo ahí) la
    // cuenta se libera y lo rearma.
    expect((5 * 60 * 1000) % GLOBE_PROBE_MS).toBe(0);
    act(() => {
      vi.advanceTimersByTime(5 * 60 * 1000);
    });
    expect(result.current.down).toBeNull();
    expect(result.current.build).toBe(MAX_GLOBE_REBUILDS + 1);
  });

  it('si estaba bloqueado, vuelve al 3D en cuanto Chrome lo desbloquea, aunque no queden intentos', () => {
    let available = true;
    const { result } = renderHook(() => useGlobeRecovery(() => available));
    for (let i = 0; i < MAX_GLOBE_REBUILDS; i += 1) {
      act(() => {
        result.current.fail();
      });
    }
    available = false;
    act(() => {
      result.current.fail();
    });
    expect(result.current.down).toBe('blocked');
    available = true;
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(result.current.down).toBeNull();
    expect(result.current.build).toBe(MAX_GLOBE_REBUILDS + 1);
  });

  it('«Reintentar 3D» no cuenta intentos, pero sin 3D sigue el plano', () => {
    let available = false;
    const { result } = renderHook(() => useGlobeRecovery(() => available));
    act(() => {
      result.current.fail();
    });
    act(() => {
      result.current.retry();
    });
    expect(result.current.down).toBe('blocked');
    available = true;
    act(() => {
      result.current.retry();
    });
    expect(result.current.down).toBeNull();
    expect(result.current.build).toBe(1);
  });
});
