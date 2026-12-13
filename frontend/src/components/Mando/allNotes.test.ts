/** «Todas las notas»: grupos, repetidas y medios (Benji, 12/12/2026). */
import { describe, expect, it } from 'vitest';

import type { Article } from '../../services/searches';
import { buildNoteRows, countByFilter, matchesNotesFilter, outletsIn } from './allNotes';

function note(id: number, overrides: Partial<Article> = {}): Article {
  return {
    article_id: id,
    title: `Nota ${String(id)}`,
    source_name: 'Milenio',
    source_domain: 'milenio.com',
    url: `https://www.milenio.com/${String(id)}`,
    published_at: `2026-12-${String(10 + id)}T12:00:00Z`,
    summary: null,
    concepts: [
      {
        concept_id: 1,
        name: 'Hackeo',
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

const DISCARDED = {
  concepts: [
    {
      concept_id: 1,
      name: 'Hackeo',
      is_relevant: false,
      relevance_score: 0.1,
      relevance_reason: 'Habla de otra cosa',
    },
  ],
} as Partial<Article>;

describe('buildNoteRows', () => {
  it('pone las más nuevas primero y marca las repetidas de un mismo hecho', () => {
    const rows = buildNoteRows([
      note(1, { story_id: 7 }),
      note(3, { story_id: 7, source_name: 'El Universal', source_domain: 'eluniversal.com.mx' }),
      note(2, DISCARDED),
    ]);

    expect(rows.map((r) => r.article.article_id)).toEqual([3, 2, 1]);
    expect(rows.map((r) => r.repeated)).toEqual([false, false, true]);
    expect(rows.map((r) => r.kind)).toEqual(['topic', 'discarded', 'topic']);
  });
});

describe('outletsIn', () => {
  it('cuenta las notas de cada medio, del que más aportó al que menos', () => {
    const rows = buildNoteRows([
      note(1),
      note(2, { source_domain: 'www.milenio.com' }),
      note(3, { source_name: 'El Universal', source_domain: 'eluniversal.com.mx' }),
    ]);

    expect(outletsIn(rows).map((o) => [o.name, o.count])).toEqual([
      ['Milenio', 2],
      ['El Universal', 1],
    ]);
  });
});

describe('filtros', () => {
  it('filtra por grupo, por repetidas y por medio, y cuenta cada filtro', () => {
    const rows = buildNoteRows([
      note(1, { story_id: 7 }),
      note(2, { story_id: 7 }),
      note(3, { ...DISCARDED, source_name: 'Proceso', source_domain: 'proceso.com.mx' }),
    ]);

    expect(countByFilter(rows)).toEqual({
      all: 3,
      topic: 2,
      related: 0,
      discarded: 1,
      repeated: 1,
    });
    expect(rows.filter((r) => matchesNotesFilter(r, 'discarded', null))).toHaveLength(1);
    expect(rows.filter((r) => matchesNotesFilter(r, 'all', 'proceso.com.mx'))).toHaveLength(1);
    expect(rows.filter((r) => matchesNotesFilter(r, 'repeated', null))).toHaveLength(1);
  });
});
