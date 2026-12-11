/**
 * Campo de fecha con calendario de la consola táctica (28/10/2026).
 *
 * Reemplaza al `<input type="date">`: su calendario lo dibuja el navegador y
 * no se puede estilizar (salía gris, como de Windows). Benji pidió que el
 * calendario tuviera «este estilo y efecto». Al abrir:
 * - el calendario se despliega desde el campo, hacia abajo o hacia arriba
 *   según quepa;
 * - al cambiar de mes, los días entran deslizándose del lado al que se va;
 * - el día bajo el mouse se ilumina, hoy lleva un aro y el elegido brilla;
 * - con `rangeFrom` y `rangeTo`, los días entre las dos fechas se marcan como
 *   una banda.
 *
 * Tres vistas (Benji, 11/12/2026: «tengo que regresar manualmente mes por mes
 * para modificar el mes y el año»): el título del mes abre la vista de meses
 * y, desde ahí, el año abre la de años. Elegir un año baja a sus meses y
 * elegir un mes baja a sus días. Las flechas mueven un mes, un año o doce
 * años según la vista.
 *
 * Teclado: las flechas mueven el día (arriba y abajo, de semana en semana),
 * RePág y AvPág cambian de mes, Enter elige y Escape cierra (en la vista de
 * meses o años, Escape regresa a los días).
 *
 * El calendario se dibuja en `document.body` (portal), como `HudSelect`, para
 * que no lo recorte ningún panel.
 *
 * No hace: no guarda el valor (lo recibe y avisa con `onChange`).
 */
import {
  type CSSProperties,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

import {
  addDays,
  isIsoDate,
  longDate,
  monthGrid,
  monthName,
  monthOf,
  monthOutOfBounds,
  monthShort,
  type MonthView,
  monthTitle,
  outOfBounds,
  shiftMonth,
  shortDate,
  todayInMexico,
  WEEKDAYS,
  yearOutOfBounds,
  YEARS_PER_PAGE,
  yearsPage,
} from '../../ui/calendar';
import { Icon } from './Icon';

interface HudDatePickerProps {
  /** `AAAA-MM-DD`, o vacío si no hay fecha. */
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  /** Para enlazarlo con un `<label htmlFor>`. */
  id?: string;
  /** Nombre del calendario para el lector de pantalla («Desde»). */
  label: string;
  /** Primer y último día que se puede elegir. */
  min?: string;
  max?: string;
  /** El rango elegido, para marcar la banda entre las dos fechas. */
  rangeFrom?: string;
  rangeTo?: string;
}

/** Qué se elige en la cuadrícula: días de un mes, meses de un año o años. */
type CalendarMode = 'days' | 'months' | 'years';

// Medidas del calendario abierto, en píxeles (para decidir hacia dónde abre).
const CALENDAR_WIDTH = 288;
const CALENDAR_HEIGHT = 352;
const GAP = 6;
const VIEWPORT_MARGIN = 12;
const MONTHS_PER_YEAR = 12;
// Las flechas: un día a los lados, una semana arriba y abajo.
const KEY_STEP: Readonly<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
};

interface Placement {
  left: number;
  top?: number;
  bottom?: number;
  above: boolean;
}

function placeNear(anchor: DOMRect): Placement {
  const below = window.innerHeight - anchor.bottom - GAP - VIEWPORT_MARGIN;
  const room = anchor.top - GAP - VIEWPORT_MARGIN;
  const above = below < CALENDAR_HEIGHT && room > below;
  const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - CALENDAR_WIDTH - VIEWPORT_MARGIN);
  const left = Math.min(Math.max(anchor.left, VIEWPORT_MARGIN), maxLeft);
  return above
    ? { left, above, bottom: window.innerHeight - anchor.top + GAP }
    : { left, above, top: anchor.bottom + GAP };
}

/** Lo que dice el título en cada vista. */
function headerTitle(mode: CalendarMode, view: MonthView): string {
  if (mode === 'days') return monthTitle(view);
  if (mode === 'months') return String(view.year);
  const years = yearsPage(view.year);
  return `${String(years[0] ?? view.year)} – ${String(years.at(-1) ?? view.year)}`;
}

export function HudDatePicker({
  value,
  onChange,
  id,
  label,
  min,
  max,
  rangeFrom,
  rangeTo,
}: HudDatePickerProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const today = todayInMexico();
  const chosen = isIsoDate(value) ? value : undefined;
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<Placement | null>(null);
  const [view, setView] = useState<MonthView>(() => monthOf(chosen ?? today));
  const [mode, setMode] = useState<CalendarMode>('days');
  // Hacia dónde se movió el mes, para que los días entren de ese lado.
  const [direction, setDirection] = useState<1 | -1>(1);
  const [focused, setFocused] = useState(chosen ?? today);

  const close = useCallback(() => {
    setOpen(false);
    setPlace(null);
  }, []);
  const openCalendar = () => {
    const start = chosen ?? (max !== undefined && today > max ? max : today);
    setView(monthOf(start));
    setFocused(start);
    setMode('days');
    setOpen(true);
  };
  const choose = (iso: string | undefined) => {
    onChange(iso);
    close();
    triggerRef.current?.focus();
  };
  /** Las flechas: un mes, un año o una página de años, según la vista. */
  const stepOf = (delta: number) =>
    mode === 'days'
      ? delta
      : mode === 'months'
        ? delta * MONTHS_PER_YEAR
        : delta * YEARS_PER_PAGE * MONTHS_PER_YEAR;
  const go = (delta: number) => {
    setDirection(delta > 0 ? 1 : -1);
    setView((current) => shiftMonth(current, stepOf(delta)));
  };
  /** Si moverse con la flecha deja la vista sin nada que elegir. */
  const blockedStep = (delta: number): boolean => {
    const next = shiftMonth(view, stepOf(delta));
    if (mode === 'days') return monthOutOfBounds(next, min, max);
    if (mode === 'months') return yearOutOfBounds(next.year, min, max);
    return yearsPage(next.year).every((year) => yearOutOfBounds(year, min, max));
  };
  const zoomOut = () => {
    setMode((current) => (current === 'days' ? 'months' : 'years'));
  };
  const pickYear = (year: number) => {
    setDirection(year >= view.year ? 1 : -1);
    setView({ year, month: view.month });
    setMode('months');
  };
  const pickMonth = (month: number) => {
    const next = { year: view.year, month };
    setDirection(month >= view.month ? 1 : -1);
    setView(next);
    // El teclado sigue en el mismo día del mes nuevo (o el primero elegible).
    const day = Math.min(
      Number(focused.slice(8)),
      new Date(Date.UTC(next.year, month + 1, 0)).getUTCDate(),
    );
    const iso = `${String(next.year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    setFocused(min !== undefined && iso < min ? min : max !== undefined && iso > max ? max : iso);
    setMode('days');
  };

  // Se coloca antes de pintar, junto al campo; y otra vez si algo se mueve.
  useLayoutEffect(() => {
    if (!open) return;
    const reposition = () => {
      const trigger = triggerRef.current;
      if (trigger) setPlace(placeNear(trigger.getBoundingClientRect()));
    };
    reposition();
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    return () => {
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reposition);
    };
  }, [open]);

  // Clic fuera del campo y del calendario: se cierra.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      close();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open, close]);

  // El día con el foco del teclado siempre tiene el foco del navegador; en
  // las vistas de meses y años, el que está elegido.
  useEffect(() => {
    if (!open || !place) return;
    const selector = mode === 'days' ? `[data-iso="${focused}"]` : '[data-current]';
    panelRef.current?.querySelector<HTMLButtonElement>(selector)?.focus();
  }, [open, place, focused, view, mode]);

  const onGridKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = KEY_STEP[event.key];
    if (step !== undefined) {
      event.preventDefault();
      const next = addDays(focused, step);
      const nextView = monthOf(next);
      if (nextView.month !== view.month || nextView.year !== view.year) {
        setDirection(step > 0 ? 1 : -1);
        setView(nextView);
      }
      setFocused(next);
    } else if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      go(event.key === 'PageUp' ? -1 : 1);
    }
  };
  const onPanelKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (mode !== 'days') {
      setMode('days');
      return;
    }
    close();
    triggerRef.current?.focus();
  };

  const days = monthGrid(view);
  const bandFrom = isIsoDate(rangeFrom) ? rangeFrom : undefined;
  const bandTo = isIsoDate(rangeTo) ? rangeTo : undefined;
  const style: CSSProperties | undefined = place
    ? { left: place.left, width: CALENDAR_WIDTH, top: place.top, bottom: place.bottom }
    : undefined;
  const todayView = monthOf(today);
  const chosenView = chosen ? monthOf(chosen) : undefined;
  // key: cada vista y cada página entra con su propia animación.
  const gridKey = `${mode}-${String(view.year)}-${String(mode === 'days' ? view.month : 0)}`;

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (open) close();
          else openCalendar();
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && !open) {
            event.preventDefault();
            openCalendar();
          }
        }}
        className="hud-select hud-select--sm hud-date"
      >
        <span className={chosen ? 'tabular-nums' : 'text-slate-500'}>
          {chosen ? shortDate(chosen) : 'dd/mm/aaaa'}
        </span>
        <Icon name="calendar_today" className="hud-select-chevron" />
      </button>
      {open &&
        place &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={`Elegir fecha: ${label}`}
            data-above={place.above}
            data-mode={mode}
            className="hud-calendar"
            style={style}
            onKeyDown={onPanelKey}
          >
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  go(-1);
                }}
                disabled={blockedStep(-1)}
                aria-label={
                  mode === 'days'
                    ? 'Mes anterior'
                    : mode === 'months'
                      ? 'Año anterior'
                      : 'Años anteriores'
                }
                className="hud-icon-btn hud-calendar-arrow size-7 text-sm"
                data-side="prev"
              >
                <Icon name="chevron_left" className="text-lg" />
              </button>
              {/* El título abre la vista de arriba: meses y luego años. En la
                  de años ya no hay a dónde subir. key: entra con un destello. */}
              <button
                key={`${mode}-${String(view.year)}-${String(view.month)}`}
                type="button"
                onClick={zoomOut}
                disabled={mode === 'years'}
                aria-label={
                  mode === 'days'
                    ? `${monthTitle(view)}: elegir otro mes o año`
                    : mode === 'months'
                      ? `${String(view.year)}: elegir otro año`
                      : headerTitle(mode, view)
                }
                className="hud-calendar-title"
              >
                {headerTitle(mode, view)}
                {mode !== 'years' && (
                  <Icon name="expand_more" className="hud-calendar-title-icon" />
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  go(1);
                }}
                disabled={blockedStep(1)}
                aria-label={
                  mode === 'days'
                    ? 'Mes siguiente'
                    : mode === 'months'
                      ? 'Año siguiente'
                      : 'Años siguientes'
                }
                className="hud-icon-btn hud-calendar-arrow size-7 text-sm"
                data-side="next"
              >
                <Icon name="chevron_right" className="text-lg" />
              </button>
            </div>
            {mode === 'days' ? (
              <>
                <div className="hud-calendar-week" aria-hidden="true">
                  {WEEKDAYS.map((day) => (
                    <span key={day}>{day}</span>
                  ))}
                </div>
                <div
                  key={gridKey}
                  role="group"
                  aria-label={monthTitle(view)}
                  className="hud-calendar-grid"
                  style={{ '--dir': direction } as CSSProperties}
                  onKeyDown={onGridKey}
                >
                  {days.map((day, index) => {
                    const disabled = outOfBounds(day.iso, min, max);
                    const inBand =
                      bandFrom !== undefined &&
                      bandTo !== undefined &&
                      day.iso > bandFrom &&
                      day.iso < bandTo;
                    const isEdge = day.iso === bandFrom || day.iso === bandTo;
                    return (
                      <button
                        key={day.iso}
                        type="button"
                        data-iso={day.iso}
                        tabIndex={day.iso === focused ? 0 : -1}
                        disabled={disabled}
                        aria-label={longDate(day.iso)}
                        aria-pressed={day.iso === chosen}
                        data-outside={day.inMonth ? undefined : ''}
                        data-today={day.iso === today ? '' : undefined}
                        data-band={inBand ? '' : undefined}
                        data-edge={isEdge ? '' : undefined}
                        className="hud-calendar-day"
                        // Columna y fila: los días entran en diagonal.
                        style={
                          { '--i': index % 7, '--row': Math.floor(index / 7) } as CSSProperties
                        }
                        onClick={() => {
                          choose(day.iso);
                        }}
                      >
                        {day.day}
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <div
                key={gridKey}
                role="group"
                aria-label={mode === 'months' ? `Meses de ${String(view.year)}` : 'Años'}
                className="hud-calendar-cells"
                style={{ '--dir': direction } as CSSProperties}
              >
                {mode === 'months'
                  ? Array.from({ length: MONTHS_PER_YEAR }, (_, month) => {
                      const cell = { year: view.year, month };
                      return (
                        <button
                          key={month}
                          type="button"
                          disabled={monthOutOfBounds(cell, min, max)}
                          aria-label={`${monthName(month)} de ${String(view.year)}`}
                          aria-pressed={
                            chosenView?.year === view.year && chosenView.month === month
                          }
                          data-current={month === view.month ? '' : undefined}
                          data-today={
                            todayView.year === view.year && todayView.month === month
                              ? ''
                              : undefined
                          }
                          className="hud-calendar-cell"
                          style={{ '--i': month } as CSSProperties}
                          onClick={() => {
                            pickMonth(month);
                          }}
                        >
                          {monthShort(month)}
                        </button>
                      );
                    })
                  : yearsPage(view.year).map((year, index) => (
                      <button
                        key={year}
                        type="button"
                        disabled={yearOutOfBounds(year, min, max)}
                        aria-pressed={chosenView?.year === year}
                        data-current={year === view.year ? '' : undefined}
                        data-today={todayView.year === year ? '' : undefined}
                        className="hud-calendar-cell"
                        style={{ '--i': index } as CSSProperties}
                        onClick={() => {
                          pickYear(year);
                        }}
                      >
                        {year}
                      </button>
                    ))}
              </div>
            )}
            <div className="flex items-center justify-between border-t border-sky-400/10 pt-2">
              <button
                type="button"
                onClick={() => {
                  choose(undefined);
                }}
                className="hud-calendar-link"
              >
                Borrar
              </button>
              <button
                type="button"
                disabled={outOfBounds(today, min, max)}
                onClick={() => {
                  choose(today);
                }}
                className="hud-calendar-link"
              >
                Hoy
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
