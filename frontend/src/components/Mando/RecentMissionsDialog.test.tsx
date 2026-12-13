// @vitest-environment jsdom
/** «Anteriores» en una ventana: corridas y búsquedas, y un clic las reabre (12/12/2026). */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Search } from '../../services/searches';
import { useExplorerStore } from '../../store/explorer';
import { RecentMissionsButton } from './RecentMissionsDialog';

function search(overrides: Partial<Search>): Search {
  return {
    search_id: 'a',
    status: 'completed',
    trigger: 'manual',
    region_id: 7,
    region_name: 'Jalisco',
    concepts: [{ id: 1, name: 'Robo de autos' }],
    date_from: '2026-12-05',
    date_to: '2026-12-11',
    providers: ['gdelt'],
    results_count: 12,
    created_at: '2026-12-11T18:00:00Z',
    scheduled_for: null,
    window_start: null,
    window_end: null,
    ...overrides,
  } as Search;
}

let history: Search[] = [];
vi.mock('../../hooks/useSearches', () => ({
  useSearchHistory: () => ({ data: { pages: [{ items: history }] } }),
}));

const initial = useExplorerStore.getState();

beforeEach(() => {
  useExplorerStore.setState(initial, true);
  history = [
    search({
      search_id: 'corrida',
      trigger: 'automatic',
      scheduled_for: '2026-12-11T21:00:00Z',
      region_name: 'México',
    }),
    search({ search_id: 'mia' }),
  ];
});
afterEach(cleanup);

describe('RecentMissionsButton', () => {
  it('abre una ventana con las corridas y tus búsquedas', () => {
    render(<RecentMissionsButton />);
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Anteriores/ }));

    screen.getByRole('dialog', { name: 'Búsquedas anteriores' });
    screen.getByRole('region', { name: 'Corridas automáticas' });
    screen.getByText(/Tu búsqueda del 11 dic: Robo de autos en Jalisco/);
  });

  it('un clic reabre la búsqueda sin volver a buscar y cierra la ventana', () => {
    render(<RecentMissionsButton />);
    fireEvent.click(screen.getByRole('button', { name: /Anteriores/ }));

    fireEvent.click(screen.getByText(/Tu búsqueda del 11 dic/));

    expect(useExplorerStore.getState().searchId).toBe('mia');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('sin nada que reabrir no ocupa lugar', () => {
    history = [];
    render(<RecentMissionsButton />);

    expect(screen.queryByRole('button', { name: /Anteriores/ })).toBeNull();
  });
});
