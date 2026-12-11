// @vitest-environment jsdom
/** Expediente sin noticias: dice qué se buscó en vez de rellenar (11/12/2026). */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { Search } from '../../services/searches';
import { endedEmpty, noNewsMessage } from './mission';
import { NoNewsCard } from './NoNewsCard';

const ACOSTA = {
  concepts: [{ id: 54, name: 'DATOS Y REDES DE SISTEMA ACOSTA' }],
  region_name: 'Ciudad de México',
  date_from: '2026-12-05',
  date_to: '2026-12-11',
};

afterEach(cleanup);

describe('noNewsMessage', () => {
  it('dice qué, dónde y cuándo se buscó', () => {
    expect(noNewsMessage(ACOSTA)).toBe(
      'Ninguna noticia habla de «DATOS Y REDES DE SISTEMA ACOSTA» en Ciudad de México del 05/12/2026 al 11/12/2026.',
    );
  });

  it('el mundo se dice «todo el mundo»', () => {
    expect(noNewsMessage({ ...ACOSTA, region_name: 'Mundo' })).toBe(
      'Ninguna noticia habla de «DATOS Y REDES DE SISTEMA ACOSTA» en todo el mundo del 05/12/2026 al 11/12/2026.',
    );
  });

  it('un solo día se dice con «el»', () => {
    expect(noNewsMessage({ ...ACOSTA, date_from: '2026-12-11' })).toBe(
      'Ninguna noticia habla de «DATOS Y REDES DE SISTEMA ACOSTA» en Ciudad de México el 11/12/2026.',
    );
  });
});

describe('endedEmpty', () => {
  it('solo cuando terminó y no trajo nada', () => {
    expect(endedEmpty({ status: 'completed', results_count: 0 })).toBe(true);
    expect(endedEmpty({ status: 'partial', results_count: 0 })).toBe(true);
    expect(endedEmpty({ status: 'running', results_count: 0 })).toBe(false);
    expect(endedEmpty({ status: 'failed', results_count: 0 })).toBe(false);
    expect(endedEmpty({ status: 'completed', results_count: 3 })).toBe(false);
  });
});

describe('NoNewsCard', () => {
  it('dice qué probar sin repetir el botón ni explicar cómo se buscó', () => {
    // Benji, 11/12/2026: «Ajustar consulta» ya está en el renglón de la consulta.
    render(<NoNewsCard search={{ ...ACOSTA, search_id: 'x', results_count: 0 } as Search} />);

    expect(screen.getByRole('status').textContent).toContain('Ninguna noticia habla de');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(/o en todo el mundo/)).toBeTruthy();
    expect(screen.queryByText(/fuentes|rellenar/)).toBeNull();
  });
});
