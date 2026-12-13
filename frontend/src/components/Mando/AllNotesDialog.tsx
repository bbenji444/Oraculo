/**
 * «Todas las notas»: botón del expediente y su ventana al centro (Benji,
 * 12/12/2026: «quiero que me entregues el resumen… sin duplicados. Y aparte
 * me des una opción de ver todas las notas, así sean más notas… para yo ver
 * de dónde están sacando esa información»).
 *
 * El expediente sigue siendo el resumen: las del tema, una por hecho. La
 * ventana enseña cada nota que trajo la búsqueda, también las repetidas, las
 * cercanas y las descartadas, cada una con su marca, y arriba los medios con
 * su logo y cuántas notas dio cada uno; picar un medio deja solo sus notas.
 * Cada renglón abre la nota original o la enseña en el globo.
 *
 * Se cierra con la ✕, con Esc o con un clic en el fondo oscuro, como
 * «Anteriores».
 *
 * No hace: no cambia qué notas cuenta el expediente; «Ver en el globo» solo
 * enciende lo necesario para que esa nota se vea (`onLocate`).
 */
import { type CSSProperties, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import type { Article } from '../../services/searches';
import { ExternalLink } from '../ExternalLink';
import { formatDay } from '../Explore/format';
import { PlatformMark } from '../Explore/PlatformMark';
import { isNewsPlatform, outletName, platformInfo, platformOf } from '../Explore/platforms';
import { standingNote } from '../Explore/relevance';
import { SourceLogo } from '../Explore/SourceLogo';
import { StandingBadge } from '../Explore/StandingNote';
import { GLASS } from '../Explore/ui';
import { Icon } from '../ui/Icon';
import {
  buildNoteRows,
  countByFilter,
  matchesNotesFilter,
  type NoteRow,
  type NotesFilter,
  outletsIn,
} from './allNotes';

// Los renglones entran uno tras otro solo los primeros: con 300 notas la
// última tardaría segundos en aparecer.
const STAGGERED_ROWS = 14;

const FILTERS: readonly { value: NotesFilter; label: string; hint: string }[] = [
  { value: 'all', label: 'Todas', hint: 'Cada nota que trajo la búsqueda' },
  { value: 'topic', label: 'Del tema', hint: 'Las que sí son de lo que se buscó' },
  {
    value: 'repeated',
    label: 'Repetidas',
    hint: 'El mismo hecho publicado por otro medio: el expediente las junta en una tarjeta',
  },
  {
    value: 'related',
    label: 'Cercanas',
    hint: 'Del mismo tema, pero no de lo que se pidió, o sin revisar',
  },
  {
    value: 'discarded',
    label: 'Descartadas',
    hint: 'Parece que no son de lo que se buscó; puede ser un error',
  },
];

/** «14 notas», «1 nota». */
function notesLabel(count: number): string {
  return `${String(count)} ${count === 1 ? 'nota' : 'notas'}`;
}

interface NoteRowItemProps {
  row: NoteRow;
  index: number;
  onLocate: (article: Article) => void;
}

/** Un renglón: logo, título, medio y fecha, marcas, y sus dos acciones. */
function NoteRowItem({ row, index, onLocate }: NoteRowItemProps) {
  const { article } = row;
  const platform = platformOf(article);
  const outlet =
    outletName(article) ??
    (isNewsPlatform(platform) ? 'Medio sin nombre' : platformInfo(platform).label);
  const note = standingNote(article);
  const place = article.primary_location?.place;
  return (
    <li
      className="all-notes-row"
      data-kind={row.kind}
      style={{ '--i': Math.min(index, STAGGERED_ROWS) } as CSSProperties}
    >
      <SourceLogo article={article} size="md" className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-[13px] leading-snug text-slate-50" title={article.title}>
          {article.title}
        </p>
        <p className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-slate-400">
          <PlatformMark platform={platform} />
          <span className="max-w-[14rem] truncate text-sky-200/90">{outlet}</span>
          {article.published_at && <span>· {formatDay(article.published_at)}</span>}
          {place && <span className="max-w-[12rem] truncate">· {place}</span>}
          {note && <StandingBadge note={note} title={note.reason ?? note.hint} />}
          {row.repeated && (
            <span
              className="standing-badge"
              data-standing="repeated"
              title="Otro medio publicó el mismo hecho: en el expediente van en una sola tarjeta"
            >
              Repetida
            </span>
          )}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={() => {
            onLocate(article);
          }}
          title="Ver esta nota en el globo"
          aria-label={`Ver en el globo: ${article.title}`}
          className="hud-icon-btn size-7"
        >
          <Icon name="public" />
        </button>
        <ExternalLink
          href={article.url}
          title="Abrir la nota original en otra pestaña"
          className="hud-icon-btn size-7"
        >
          <Icon name="open_in_new" />
          <span className="sr-only">Abrir la nota original</span>
        </ExternalLink>
      </div>
    </li>
  );
}

interface AllNotesDialogProps {
  /** Todas las notas de la búsqueda. */
  articles: readonly Article[];
  /** Enseña la nota en el globo (enciende lo que haga falta para que se vea). */
  onLocate: (article: Article) => void;
}

/** El botón «Todas las notas» del expediente, con su ventana. */
export function AllNotesButton({ articles, onLocate }: AllNotesDialogProps) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<NotesFilter>('all');
  const [outlet, setOutlet] = useState<string | null>(null);
  const panelId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => buildNoteRows(articles), [articles]);
  const outlets = useMemo(() => outletsIn(rows), [rows]);

  // Esc la cierra y, al abrir, el foco entra a la ventana.
  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (articles.length === 0) return null;

  // Los conteos de los filtros respetan el medio elegido.
  const ofOutlet = rows.filter((row) => matchesNotesFilter(row, 'all', outlet));
  const counts = countByFilter(ofOutlet);
  // Un filtro que se queda sin notas al elegir un medio vuelve a «Todas».
  const active: NotesFilter = filter !== 'all' && counts[filter] === 0 ? 'all' : filter;
  const visible = ofOutlet.filter((row) => matchesNotesFilter(row, active, null));
  const locate = (article: Article) => {
    onLocate(article);
    setOpen(false);
  };

  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpen(true);
        }}
        title="Ver cada nota que trajo la búsqueda, con su medio, también las repetidas y descartadas"
        className="hud-btn hud-btn--sm shrink-0 gap-1.5 px-2.5 py-1 text-[11px]"
      >
        <Icon name="newspaper" />
        Todas · {articles.length}
      </button>

      {open &&
        createPortal(
          <div
            className="mando-modal-backdrop fixed inset-0 z-[60] flex items-center justify-center p-4"
            onPointerDown={(event) => {
              if (event.target === event.currentTarget) setOpen(false);
            }}
          >
            <div
              ref={panelRef}
              id={panelId}
              role="dialog"
              aria-modal="true"
              aria-label="Todas las notas"
              tabIndex={-1}
              className={`${GLASS} mando-modal all-notes flex w-[46rem] max-w-full flex-col gap-3 p-5 outline-none`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="mando-kicker">Todas las notas · {articles.length}</p>
                  <p className="mt-1 text-[12px] leading-snug text-slate-400">
                    El expediente muestra el resumen: las del tema y sin repetir. Aquí van todas las
                    que se encontraron, con el medio de cada una.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                  }}
                  aria-label="Cerrar todas las notas"
                  className="hud-icon-btn size-7 shrink-0 text-sm"
                >
                  <Icon name="close" className="text-lg" />
                </button>
              </div>

              <section aria-label="Medios" className="space-y-1.5">
                <p className="hud-label mb-0">Medios · {outlets.length}</p>
                <ul className="all-notes-sources">
                  {outlets.map((item, index) => {
                    const pressed = outlet === item.key;
                    return (
                      <li key={item.key}>
                        <button
                          type="button"
                          aria-pressed={pressed}
                          onClick={() => {
                            setOutlet(pressed ? null : item.key);
                          }}
                          title={
                            pressed
                              ? 'Volver a ver las notas de todos los medios'
                              : `Ver solo las notas de ${item.name}`
                          }
                          className="all-notes-source"
                          style={{ '--i': Math.min(index, STAGGERED_ROWS) } as CSSProperties}
                        >
                          <SourceLogo article={item.sample} size="sm" />
                          <span className="max-w-[10rem] truncate">{item.name}</span>
                          <span className="all-notes-source-count">{item.count}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>

              <div role="group" aria-label="Qué notas ver" className="flex flex-wrap gap-1.5">
                {FILTERS.filter((f) => f.value === 'all' || counts[f.value] > 0).map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    aria-pressed={active === f.value}
                    onClick={() => {
                      setFilter(f.value);
                    }}
                    title={f.hint}
                    className="all-notes-filter"
                    data-filter={f.value}
                  >
                    {f.label}
                    <span className="tabular-nums opacity-70">{counts[f.value]}</span>
                  </button>
                ))}
              </div>

              <ul aria-label="Notas" className="all-notes-list">
                {visible.length === 0 && (
                  <li className="px-2 py-3 text-xs text-slate-500">Nada con este filtro.</li>
                )}
                {visible.map((row, index) => (
                  <NoteRowItem
                    key={row.article.article_id}
                    row={row}
                    index={index}
                    onLocate={locate}
                  />
                ))}
              </ul>
              <p className="text-right text-[11px] text-slate-500">
                {notesLabel(visible.length)}
                {outlet !== null || active !== 'all' ? ` de ${String(articles.length)}` : ''}
              </p>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
