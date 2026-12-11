// @vitest-environment jsdom
/**
 * Historial sin costos ni fuentes (Benji, 11/12/2026): «no quiero que me
 * muestres para nada cuánto nos está costando la inteligencia artificial».
 * Eso solo va en la bitácora; aquí ni un superusuario ve créditos, dólares
 * ni de qué proveedor vino la búsqueda.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import search from '../../test/fixtures/explorar/search.json';
import type { Me } from '../../services/auth';
import { HistoryPage } from './HistoryPage';

const BENJI: Me = {
  username: 'benji',
  display_name: 'Benjamin',
  role: 'superuser',
  sections: ['explorar', 'historial'],
  auth_mode: 'keys',
};
// Una búsqueda que sí gastó: créditos, dólares de la IA y dos proveedores.
const SPENT = {
  ...search,
  credits_used: 3,
  llm_cost_usd: 0.0421,
  providers: ['searchapi', 'google_news_rss'],
};

function renderHistory() {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ items: [SPENT], next_cursor: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    ),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['auth', 'me'], BENJI);
  render(
    <QueryClientProvider client={client}>
      <HistoryPage />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('HistoryPage sin costos (Benji, 11/12/2026)', () => {
  it('una búsqueda con créditos y costo de IA no muestra ni uno ni otro', async () => {
    renderHistory();

    expect(await screen.findByText('Extorsión · Jalisco')).toBeTruthy();
    const text = document.body.textContent;
    expect(text).toContain('notas');
    expect(text).not.toMatch(/USD|crédito|US\$/i);
    expect(text).not.toMatch(/SearchApi|Google News|Fuentes:/);
    expect(text).toContain('Reabrir una búsqueda no vuelve a buscar');
  });
});
