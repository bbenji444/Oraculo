/**
 * Botón «Anteriores» del Centro de mando y su ventana al centro (Benji,
 * 12/12/2026: «lo que son las anteriores, ponlas de una manera en la cual sea
 * una ventana pop para que no ocupe tanto espacio… como si estuvieras en el
 * historial»).
 *
 * Antes las corridas y búsquedas anteriores iban en un renglón de fichas al
 * pie de la consola, que la hacía más alta y tapaba el globo. Ahora un botón
 * en el encabezado abre la lista: las últimas corridas del monitor automático
 * y tus búsquedas recientes, cada una con su región, sus días y sus notas. Un
 * clic la reabre sin volver a buscar; abajo, «Ver todo el historial».
 *
 * Se cierra con la ✕, con Esc o con un clic en el fondo oscuro, como el
 * filtro del expediente.
 *
 * No hace: no busca de nuevo ni gasta nada; reabre lo guardado
 * (`restoreSearch`), igual que «Abrir en el globo» del historial.
 */
import { type CSSProperties, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { useSearchHistory } from '../../hooks/useSearches';
import { isFinished, type Search, subdivisionsOf } from '../../services/searches';
import { useExplorerStore } from '../../store/explorer';
import { GLASS } from '../Explore/ui';
import { Icon } from '../ui/Icon';
import { missionLabel, recentLabel, recentMissions, runLabel } from './mission';

/** Cuántas corridas automáticas se listan (las tres del día: 7, 15 y 23 h). */
const DIALOG_RUNS = 3;
/** Cuántas búsquedas propias se listan; las demás, en Historial. */
const DIALOG_RECENTS = 8;

/** «305 notas», «1 nota». */
function notesLabel(count: number): string {
  return `${String(count)} ${count === 1 ? 'nota' : 'notas'}`;
}

/** Las últimas corridas automáticas terminadas, de la más nueva a la más vieja. */
function latestRuns(history: readonly Search[]): Search[] {
  return history
    .filter((s) => s.trigger === 'automatic' && isFinished(s.status))
    .slice(0, DIALOG_RUNS);
}

interface MissionRowProps {
  search: Search;
  title: string;
  /** Posición, para la entrada escalonada. */
  index: number;
  run?: boolean;
  onOpen: (search: Search) => void;
}

function MissionRow({ search, title, index, run = false, onOpen }: MissionRowProps) {
  return (
    <li>
      <button
        type="button"
        onClick={() => {
          onOpen(search);
        }}
        className="mando-history-row"
        data-run={run ? '' : undefined}
        style={{ '--i': index } as CSSProperties}
      >
        <span aria-hidden="true" className={run ? 'hud-dot hud-dot--live' : 'mando-history-dot'} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] text-slate-50">{title}</span>
          <span className="block truncate text-[11px] text-slate-400">
            {missionLabel(search)} · {notesLabel(search.results_count)}
          </span>
        </span>
        <Icon name="chevron_right" className="mando-history-go" />
      </button>
    </li>
  );
}

/** El botón «Anteriores» del encabezado de la consola, con su ventana. */
export function RecentMissionsButton() {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const history = useSearchHistory();
  const restoreSearch = useExplorerStore((s) => s.restoreSearch);
  const items = history.data?.pages.flatMap((page) => page.items) ?? [];
  const runs = latestRuns(items);
  const recents = recentMissions(items, DIALOG_RECENTS);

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

  if (runs.length === 0 && recents.length === 0) return null;

  const reopen = (search: Search) => {
    restoreSearch({
      searchId: search.search_id,
      regionId: search.region_id,
      conceptIds: search.concepts.map((c) => c.id),
      dateFrom: search.date_from,
      dateTo: search.date_to,
      providers: search.providers,
      subdivisionIds: subdivisionsOf(search),
    });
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
        title="Abrir una corrida o una búsqueda anterior sin volver a buscar"
        className="hud-btn hud-btn--sm shrink-0 gap-1.5 px-3 py-1 text-[11px]"
      >
        <Icon name="history" />
        Anteriores
      </button>

      {open &&
        createPortal(
          // El fondo oscuro cierra la ventana; la ventana va al centro.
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
              aria-label="Búsquedas anteriores"
              tabIndex={-1}
              className={`${GLASS} mando-modal mando-history w-[34rem] max-w-full space-y-4 p-5 outline-none`}
            >
              <div className="flex items-center justify-between">
                <p className="mando-kicker">Búsquedas anteriores</p>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                  }}
                  aria-label="Cerrar búsquedas anteriores"
                  className="hud-icon-btn size-7 text-sm"
                >
                  <Icon name="close" className="text-lg" />
                </button>
              </div>

              {runs.length > 0 && (
                <section aria-label="Corridas automáticas" className="space-y-1.5">
                  <p className="hud-label mb-0">Monitor automático</p>
                  <ul className="space-y-1">
                    {runs.map((run, index) => (
                      <MissionRow
                        key={run.search_id}
                        search={run}
                        title={runLabel(run)}
                        index={index}
                        run
                        onOpen={reopen}
                      />
                    ))}
                  </ul>
                </section>
              )}

              {recents.length > 0 && (
                <section aria-label="Tus búsquedas" className="space-y-1.5">
                  <p className="hud-label mb-0">Tus búsquedas</p>
                  <ul className="space-y-1">
                    {recents.map((search, index) => (
                      <MissionRow
                        key={search.search_id}
                        search={search}
                        title={recentLabel(search)}
                        index={runs.length + index}
                        onOpen={reopen}
                      />
                    ))}
                  </ul>
                </section>
              )}

              <a
                href="#/historial"
                onClick={() => {
                  setOpen(false);
                }}
                className="flex items-center justify-end gap-1 text-[11px] text-sky-300 hover:text-sky-100 focus-visible:outline-2 focus-visible:outline-sky-400"
              >
                Ver todo el historial <Icon name="arrow_forward" />
              </a>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
