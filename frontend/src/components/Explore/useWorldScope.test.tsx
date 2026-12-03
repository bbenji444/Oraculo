// @vitest-environment jsdom
/**
 * Al cargar o recargar la página, el alcance queda en «Todo el mundo» aunque
 * se hubiera guardado otra región (Benji, 02/12/2026). Se prueba con el
 * localStorage de verdad y la rehidratación del store, como al recargar.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useExplorerStore } from '../../store/explorer';
import { useWorldScope } from './useWorldScope';

const WORLD_ID = 999;
const JALISCO_ID = 272;
const STORAGE_KEY = 'monitor-noticias:explorar';

vi.mock('../../hooks/useRegions', () => ({
  useRegionsByLevel: (level: string) => ({
    data: level === 'world' ? [{ id: WORLD_ID, level: 'world', name: 'Mundo' }] : [],
  }),
}));

const initial = useExplorerStore.getState();

/** Guarda en el navegador lo que habría dejado una visita anterior. */
function saveVisit(state: Record<string, unknown>): void {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ state, version: 1 }));
}

/**
 * Como recargar la pestaña: el store vuelve a leer lo guardado. No se
 * reinicia aquí: cada `setState` vuelve a escribir lo guardado y borraría la
 * visita anterior (ya se reinició en `beforeEach`).
 */
async function reload(): Promise<void> {
  await useExplorerStore.persist.rehydrate();
}

beforeEach(() => {
  useExplorerStore.setState(initial, true);
  window.localStorage.clear();
});
afterEach(() => {
  window.localStorage.clear();
});

describe('useWorldScope', () => {
  it('al recargar con una región guardada, queda «Todo el mundo»', async () => {
    saveVisit({ regionId: JALISCO_ID, conceptIds: [3], searchId: null, range: { kind: '30' } });

    await reload();
    // Lo guardado ya no manda: la región se suelta al leerlo...
    expect(useExplorerStore.getState().regionId).toBeNull();
    renderHook(() => {
      useWorldScope();
    });

    // ...y el hook elige el mundo en cuanto conoce su id.
    await waitFor(() => {
      expect(useExplorerStore.getState().regionId).toBe(WORLD_ID);
    });
    // Lo demás de la consulta se conserva.
    expect(useExplorerStore.getState()).toMatchObject({ conceptIds: [3], range: { kind: '30' } });
  });

  it('con una búsqueda abierta se ve igual; la consulta nueva ya es en el mundo', async () => {
    saveVisit({ regionId: JALISCO_ID, searchId: 'b1', conceptIds: [3] });

    await reload();
    renderHook(() => {
      useWorldScope();
    });

    // El globo sigue encuadrando la zona de la búsqueda abierta.
    expect(useExplorerStore.getState()).toMatchObject({
      searchId: 'b1',
      regionId: JALISCO_ID,
      worldOnNewQuery: true,
    });

    useExplorerStore.getState().clearGlobe('atlantic');

    await waitFor(() => {
      expect(useExplorerStore.getState().regionId).toBe(WORLD_ID);
    });
    expect(useExplorerStore.getState()).toMatchObject({ searchId: null, worldOnNewQuery: false });
  });

  it('sin recargar, «Nueva consulta» conserva la región elegida', () => {
    useExplorerStore.getState().selectRegion(JALISCO_ID);
    useExplorerStore.getState().openSearch('b2');
    renderHook(() => {
      useWorldScope();
    });

    useExplorerStore.getState().clearGlobe('atlantic');

    expect(useExplorerStore.getState().regionId).toBe(JALISCO_ID);
  });

  it('reabrir una búsqueda del historial tras recargar no pierde su región al ajustarla', async () => {
    saveVisit({ regionId: JALISCO_ID, searchId: 'b1' });
    await reload();

    useExplorerStore.getState().restoreSearch({
      searchId: 'b3',
      regionId: 14,
      conceptIds: [3],
      dateFrom: '2026-11-01',
      dateTo: '2026-11-07',
    });
    useExplorerStore.getState().clearGlobe();

    expect(useExplorerStore.getState().regionId).toBe(14);
  });

  it('no toca una región ya elegida', () => {
    useExplorerStore.getState().selectRegion(JALISCO_ID);

    renderHook(() => {
      useWorldScope();
    });

    expect(useExplorerStore.getState().regionId).toBe(JALISCO_ID);
  });
});
