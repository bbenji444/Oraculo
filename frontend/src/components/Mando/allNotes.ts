/**
 * Lógica de «Todas las notas» (`AllNotesDialog`): cada nota que trajo la
 * búsqueda, sin quitar repetidas ni descartadas, con de qué medio salió.
 *
 * Benji, 12/12/2026: el expediente le entregaba «10 de 14 notas» (las del
 * tema, una por hecho) y quería además «ver todas las notas, así sean más…
 * para yo ver de dónde están sacando esa información». Aquí se clasifica cada
 * una (del tema, cercana, descartada, repetida) y se cuentan los medios.
 *
 * No hace: no dibuja ni filtra el globo; el expediente sigue mostrando el
 * resumen sin repetidas.
 */
import { logoDomain } from '../../services/logos';
import type { Article } from '../../services/searches';
import { outletName } from '../Explore/platforms';
import { articleStanding } from '../Explore/relevance';
import { groupByStory } from '../Explore/stories';

/** Cómo quedó una nota frente a lo que se buscó, en tres grupos fáciles. */
export type NoteKind = 'topic' | 'related' | 'discarded';

/** Filtros de la ventana: todas, por grupo o solo las repetidas. */
export type NotesFilter = 'all' | NoteKind | 'repeated';

/** Un renglón de «Todas las notas». */
export interface NoteRow {
  article: Article;
  kind: NoteKind;
  /** Otro medio ya publicó el mismo hecho (misma historia, ADR-0026). */
  repeated: boolean;
  /** Medio de la nota, para agrupar por fuente. */
  outletKey: string;
}

/** Un medio con cuántas notas aportó. */
export interface OutletCount {
  key: string;
  name: string;
  count: number;
  /** Una de sus notas, para su logo. */
  sample: Article;
}

// Nombre cuando la nota no dice de qué medio es.
const UNKNOWN_OUTLET = 'Medio sin nombre';

/**
 * El grupo de una nota: del tema (relevante o por confirmar), cercana (o sin
 * revisar) o descartada.
 *
 * @param article Nota con sus juicios.
 * @returns Su grupo.
 */
export function noteKind(article: Pick<Article, 'concepts'>): NoteKind {
  const standing = articleStanding(article);
  if (standing === 'relevant' || standing === 'unconfirmed') return 'topic';
  return standing === 'unrelated' ? 'discarded' : 'related';
}

/** De qué medio es la nota, para agrupar: su sitio o, si no, su nombre. */
function outletKeyOf(article: Article): string {
  return logoDomain(article) ?? (outletName(article) ?? UNKNOWN_OUTLET).toLowerCase();
}

/** Más nueva primero; las que no traen fecha, al final. */
function byNewest(a: Article, b: Article): number {
  return (b.published_at ?? '').localeCompare(a.published_at ?? '');
}

/**
 * Todas las notas de la búsqueda, de la más nueva a la más vieja, cada una con
 * su grupo y si repite un hecho que ya trae otra.
 *
 * La primera nota de cada historia es la que cuenta; las demás de la misma
 * historia son «repetidas» (el expediente las junta en una sola tarjeta).
 *
 * @param articles Todas las notas de la búsqueda.
 * @returns Un renglón por nota.
 * @example buildNoteRows([a1, b1, a2]) // a2 con la misma historia que a1 → repeated
 */
export function buildNoteRows(articles: readonly Article[]): NoteRow[] {
  const sorted = [...articles].sort(byNewest);
  const repeated = new Set(
    groupByStory(sorted).flatMap((group) => group.others.map((a) => a.article_id)),
  );
  return sorted.map((article) => ({
    article,
    kind: noteKind(article),
    repeated: repeated.has(article.article_id),
    outletKey: outletKeyOf(article),
  }));
}

/**
 * Los medios de las notas, del que más aportó al que menos.
 *
 * @param rows Renglones de `buildNoteRows`.
 * @returns Un medio por sitio, con su nombre y cuántas notas trae.
 */
export function outletsIn(rows: readonly NoteRow[]): OutletCount[] {
  const byKey = new Map<string, OutletCount>();
  for (const row of rows) {
    const current = byKey.get(row.outletKey);
    if (current) {
      current.count += 1;
      continue;
    }
    byKey.set(row.outletKey, {
      key: row.outletKey,
      name: outletName(row.article) ?? UNKNOWN_OUTLET,
      count: 1,
      sample: row.article,
    });
  }
  return [...byKey.values()].sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name, 'es'),
  );
}

/**
 * Si un renglón pasa el filtro y, si se eligió, el medio.
 *
 * @param row Renglón.
 * @param filter Filtro elegido.
 * @param outlet Medio elegido, o `null` para todos.
 * @returns Si se muestra.
 */
export function matchesNotesFilter(
  row: NoteRow,
  filter: NotesFilter,
  outlet: string | null,
): boolean {
  if (outlet !== null && row.outletKey !== outlet) return false;
  if (filter === 'all') return true;
  if (filter === 'repeated') return row.repeated;
  return row.kind === filter;
}

/**
 * Cuántas notas hay en cada filtro.
 *
 * @param rows Renglones (ya filtrados por medio, si se eligió uno).
 * @returns El conteo de cada filtro.
 */
export function countByFilter(rows: readonly NoteRow[]): Record<NotesFilter, number> {
  const counts: Record<NotesFilter, number> = {
    all: rows.length,
    topic: 0,
    related: 0,
    discarded: 0,
    repeated: 0,
  };
  for (const row of rows) {
    counts[row.kind] += 1;
    if (row.repeated) counts.repeated += 1;
  }
  return counts;
}
