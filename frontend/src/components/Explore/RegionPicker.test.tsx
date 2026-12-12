// @vitest-environment jsdom
/**
 * Selector de región: «Todo el mundo» busca sin país (ADR-0112) y «México»
 * regresa al país. El alcance por defecto ya no lo elige él (useWorldScope).
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useExplorerStore } from '../../store/explorer';
import { RegionPicker } from './RegionPicker';

const MEXICO_ID = 258;
const WORLD_ID = 999;
const WORLD = {
  id: WORLD_ID,
  level: 'world',
  name: 'Mundo',
  display_name: 'Mundo',
  parent_id: null,
  ancestors: [],
};
// Otro país, como cuando se busca «Estados Unidos» en el buscador.
const USA = {
  id: 301,
  level: 'country',
  name: 'Estados Unidos',
  display_name: 'Estados Unidos',
  parent_id: WORLD_ID,
  ancestors: [{ id: WORLD_ID, level: 'world', name: 'Mundo' }],
};
// La región que devuelve el detalle; cada prueba la cambia si la necesita.
let detail: typeof WORLD | typeof USA | undefined;

vi.mock('../../hooks/useRegions', () => ({
  useRegionDetail: () => ({ data: detail }),
  useRegionsByLevel: (level: string) => ({
    data:
      level === 'world'
        ? [WORLD]
        : [
            { id: 259, name: 'Aguascalientes', parent_id: MEXICO_ID },
            { id: 260, name: 'Baja California', parent_id: MEXICO_ID },
          ],
  }),
  useChildRegions: () => ({ data: undefined }),
}));
vi.mock('../GeoExplorer/SearchBox', () => ({ SearchBox: () => null }));

const initial = useExplorerStore.getState();

beforeEach(() => {
  useExplorerStore.setState(initial, true);
  detail = undefined;
});
afterEach(cleanup);

describe('RegionPicker', () => {
  it('ya no elige México por su cuenta: el alcance por defecto lo pone useWorldScope', async () => {
    render(<RegionPicker />);

    // Si todavía eligiera México, lo haría en el efecto tras el primer render.
    await waitFor(() => {
      screen.getByRole('button', { name: 'Todo el mundo' });
    });
    expect(useExplorerStore.getState().regionId).toBeNull();
  });

  it('no cambia una región que ya estaba elegida', () => {
    useExplorerStore.getState().selectRegion(260);

    render(<RegionPicker />);

    expect(useExplorerStore.getState().regionId).toBe(260);
  });

  it('«Todo el mundo» elige la región Mundo', () => {
    useExplorerStore.getState().selectRegion(260);
    render(<RegionPicker />);

    fireEvent.click(screen.getByRole('button', { name: 'Todo el mundo' }));

    expect(useExplorerStore.getState().regionId).toBe(WORLD_ID);
  });

  it('en el mundo no hay estados que elegir y «México» regresa a México', () => {
    useExplorerStore.getState().selectRegion(WORLD_ID);
    detail = WORLD;
    render(<RegionPicker />);

    expect(screen.getByRole('button', { name: 'Todo el mundo' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    screen.getByText(/Noticias en español de cualquier país/);
    expect(screen.queryByRole('combobox', { name: 'Estado' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'México' }));

    expect(useExplorerStore.getState().regionId).toBe(MEXICO_ID);
  });

  it('desde otro país, «Todo México» de la lista de estados regresa a México', () => {
    // Benji, 11/12/2026: con Estados Unidos elegido, picar «Todo México» no
    // hacía nada; había que pasar por «Todo el mundo».
    useExplorerStore.getState().selectRegion(USA.id);
    detail = USA;
    render(<RegionPicker />);

    fireEvent.click(screen.getByRole('combobox', { name: 'Estado' }));
    // HudSelect elige con mousedown (no pierde el foco antes).
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Todo México' }));

    expect(useExplorerStore.getState().regionId).toBe(MEXICO_ID);
  });

  it('desde otro país también se regresa con el botón «México»', () => {
    useExplorerStore.getState().selectRegion(USA.id);
    detail = USA;
    render(<RegionPicker />);

    expect(
      screen.getByRole('button', { name: 'Estados Unidos' }).getAttribute('aria-pressed'),
    ).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'México' }));

    expect(useExplorerStore.getState().regionId).toBe(MEXICO_ID);
  });
});
