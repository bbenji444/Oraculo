// @vitest-environment jsdom
/** Ventana «Todas las notas»: todas, sus medios y «Ver en el globo» (12/12/2026). */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Article } from '../../services/searches';
import { AllNotesButton } from './AllNotesDialog';

function note(id: number, overrides: Partial<Article> = {}): Article {
  return {
    article_id: id,
    title: `Nota ${String(id)}`,
    source_name: 'Milenio',
    source_domain: 'milenio.com',
    url: `https://www.milenio.com/${String(id)}`,
    published_at: `2026-12-1${String(id)}T12:00:00Z`,
    summary: null,
    concepts: [
      {
        concept_id: 1,
        name: 'X',
        is_relevant: true,
        relevance_score: 0.9,
        relevance_reason: null,
      },
    ],
    primary_location: null,
    in_region: null,
    providers: [],
    ...overrides,
  } as Article;
}

const ARTICLES = [
  note(1, { story_id: 4 }),
  note(2, { story_id: 4, source_name: 'El Universal', source_domain: 'eluniversal.com.mx' }),
  note(3, {
    concepts: [
      {
        concept_id: 1,
        name: 'X',
        is_relevant: false,
        relevance_score: 0.1,
        relevance_reason: 'Otra',
      },
    ],
  }),
];

afterEach(cleanup);

function openDialog() {
  fireEvent.click(screen.getByRole('button', { name: /Todas · 3/ }));
  return screen.getByRole('dialog', { name: 'Todas las notas' });
}

describe('AllNotesButton', () => {
  it('abre la ventana con cada nota, también la repetida y la descartada', () => {
    render(<AllNotesButton articles={ARTICLES} onLocate={vi.fn()} />);

    const dialog = openDialog();

    const list = within(dialog).getByRole('list', { name: 'Notas' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    within(list).getByText('Repetida');
    within(list).getByText('Descartada');
  });

  it('un medio deja solo sus notas', () => {
    render(<AllNotesButton articles={ARTICLES} onLocate={vi.fn()} />);
    openDialog();

    fireEvent.click(screen.getByRole('button', { name: /El Universal/ }));

    const list = screen.getByRole('list', { name: 'Notas' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    within(list).getByText('Nota 2');
  });

  it('«Ver en el globo» avisa qué nota y cierra la ventana', () => {
    const onLocate = vi.fn();
    render(<AllNotesButton articles={ARTICLES} onLocate={onLocate} />);
    openDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Ver en el globo: Nota 3' }));

    expect(onLocate).toHaveBeenCalledWith(ARTICLES[2]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
