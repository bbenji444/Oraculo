/**
 * Centro de mando (diseño «Centro de mando», 27/10/2026): la búsqueda abajo
 * al centro, escrita como una orden que se lee de corrido:
 *
 *   Rastrear [01 FGR] en [02 Jalisco] durante [03 los últimos 7 días] vía [04 2 fuentes gratis]
 *
 * Cada parte entre corchetes se toca y sube una tarjeta para cambiarla (los
 * mismos controles del diseño 2). Sin concepto es la «búsqueda general»: se
 * busca lo escrito en la barra de arriba, como en Google, y «Iniciar barrido»
 * hace lo mismo que su «Buscar» (Benji, 11/12/2026). A la derecha, el costo estimado con cifras
 * que corren y el botón «Iniciar barrido» con aro de carga y onda expansiva.
 * Abajo, las consultas recientes y la última corrida automática para
 * reabrirlas sin costo, y arriba el reloj de la Ciudad de México con la cuenta
 * regresiva a la próxima corrida automática.
 *
 * La consola cambia según la consulta:
 * - sin búsqueda (o «Ajustar consulta»): la frase para armar la consulta;
 * - recién lanzada: el barrido «Preparando» en el mismo clic, mientras el
 *   servidor confirma (LaunchingPanel);
 * - buscando: el avance por etapas (MissionProgress);
 * - con resultados: un renglón con la consulta activa, para que el globo y el
 *   expediente tengan espacio;
 * - minimizada: una pastilla.
 *
 * Atajos: «/» abre la región, Esc cierra la tarjeta abierta.
 *
 * No hace: no tiene reglas propias para lanzar; usa useSearchLauncher, igual
 * que el diseño 2.
 */
import { type CSSProperties, useEffect, useRef, useState } from 'react';

import { useConcepts } from '../../hooks/useConcepts';
import { useNow } from '../../hooks/useNow';
import { useMe } from '../../hooks/useAuth';
import { useSchedules } from '../../hooks/useDeliveries';
import { useRegionDetail } from '../../hooks/useRegions';
import { useSearchHistory } from '../../hooks/useSearches';
import { isFinished, type Search, subdivisionsOf } from '../../services/searches';
import { useExplorerStore } from '../../store/explorer';
import { type MissionSlot, useMandoStore } from '../../store/mando';
import { useQuickSearchStore } from '../../store/quickSearch';
import { latestRun, stageProgress } from '../Explore/format';
import { RegionPicker } from '../Explore/RegionPicker';
import { DateRange } from '../Explore/SearchPanel';
import { SourceSwitches } from '../Explore/SourceSwitches';
import { KeepQuickSearch, QuickSearchBar } from '../Explore/QuickSearchBar';
import { useQuickInput } from '../Explore/useQuickInput';
import { useSearchLauncher } from '../Explore/useSearchLauncher';
import { CountUp } from '../ui/CountUp';
import { CancelSearchButton } from './CancelSearchButton';
import { MissionProgress, StageRail } from './MissionProgress';
import { TrackPicker } from './TrackPicker';
import { MANDO_GLASS } from './ui';
import {
  clockLabel,
  conceptsLabel,
  countdownLabel,
  missionLabel,
  nextAutomaticRun,
  rangeConnector,
  rangeLabel,
  recentLabel,
  recentMissions,
  runLabel,
  sourcesLabel,
  trackNames,
} from './mission';
import { Icon } from '../ui/Icon';

type Launcher = ReturnType<typeof useSearchLauncher>;

// `id` del formulario de la búsqueda rápida: en la búsqueda general,
// «Iniciar barrido» lo envía (un solo botón manda, Benji 11/12/2026).
const QUICK_FORM_ID = 'mando-quick-search';

const SLOT_TITLE: Record<MissionSlot, string> = {
  concepts: 'Qué rastrear',
  region: 'Dónde',
  range: 'Cuándo',
  sources: 'Con qué fuentes',
};

// Ondas que se dejan en pantalla al lanzar varias veces seguidas.
const MAX_SHOCKS = 3;

// Ecos del radar: [ángulo desde el norte en grados, distancia al centro de 0 a
// 1]. Fijos y repartidos para que el barrido encienda uno cada tanto.
const SCOPE_BLIPS: readonly (readonly [number, number])[] = [
  [38, 0.62],
  [131, 0.38],
  [214, 0.74],
  [302, 0.5],
];

// Búsquedas recientes en la consola (además de la corrida): con más, las
// fichas ya no caben completas en un renglón.
const DOCK_RECENTS = 2;

// Color (RGB) de cada lámina del costo: los mismos tonos del expediente.
const COST_TONE = {
  queries: '0 210 255',
  free: '56 189 248',
  paid: '167 139 250',
  llm: '52 211 153',
} as const;

/** Si la tecla llegó mientras se escribe en un campo (no es un atajo). */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

/**
 * Reloj de la Ciudad de México y cuenta regresiva a la próxima corrida.
 *
 * La próxima corrida es la más cercana de los envíos programados de la
 * persona que tienen correos (ADR-0046); sin ninguno, solo se ve el reloj.
 */
function MissionClock() {
  const now = useNow();
  const username = useMe().data?.username;
  const upcoming = (useSchedules().data?.items ?? [])
    .filter((s) => s.owner === username && s.is_active && s.recipient_ids.length > 0)
    .flatMap((s) => s.upcoming)
    .sort();
  const next = nextAutomaticRun(now, upcoming);
  return (
    <div className="flex items-center gap-3 text-[11px] text-slate-400">
      {upcoming.length > 0 && (
        <span className="mando-next-run">
          Próxima corrida <span className="text-slate-200">{next.time}</span> · en{' '}
          {countdownLabel(next.seconds)}
        </span>
      )}
      <span className="mando-clock" title="Hora de la Ciudad de México">
        {clockLabel(now)}
      </span>
      <span className="font-display text-[9px] tracking-[0.2em] text-slate-500">CDMX</span>
    </div>
  );
}

interface TokenProps {
  slot: MissionSlot;
  index: string;
  value: string;
  /** Lo que se lee al pasar el mouse, si la etiqueta es corta («Fuente»). */
  detail?: string;
  empty?: boolean;
}

/** Una parte de la frase: se toca para cambiarla. */
function Token({ slot, index, value, detail, empty = false }: TokenProps) {
  const open = useMandoStore((s) => s.slot === slot);
  const toggleSlot = useMandoStore((s) => s.toggleSlot);
  return (
    <button
      type="button"
      className="mando-token"
      aria-expanded={open}
      aria-controls="mando-editor"
      aria-label={`${SLOT_TITLE[slot]}: ${detail ?? value}. Cambiar`}
      title={detail}
      data-empty={empty ? '' : undefined}
      onClick={() => {
        toggleSlot(slot);
      }}
    >
      <span aria-hidden="true" className="mando-token-index">
        {index}
      </span>
      {/* key: el valor nuevo entra con un destello. */}
      <span key={value} className="mando-token-value">
        {value}
      </span>
    </button>
  );
}

function MissionSentence({ launcher }: { launcher: Launcher }) {
  const conceptIds = useExplorerStore((s) => s.conceptIds);
  const subdivisionIds = useExplorerStore((s) => s.subdivisionIds);
  const regionId = useExplorerStore((s) => s.regionId);
  const range = useExplorerStore((s) => s.range);
  const concepts = useConcepts().data;
  const region = useRegionDetail(regionId).data;
  // «FGR · Homicidio» cuando la FGR va con subdivisiones (ADR-0038): el tema
  // general de cada subdivisión se llama como ella.
  const subdivisionNames = (concepts ?? [])
    .filter((c) => c.category_id !== null && subdivisionIds.includes(c.category_id))
    .map((c) => c.name);
  const names = trackNames(
    (concepts ?? []).filter((c) => conceptIds.includes(c.id)),
    subdivisionNames,
  );
  const connector = rangeConnector(range);
  // «Rastrear robos en todo el mundo» se lee mejor que «en Mundo» (ADR-0112).
  const regionName =
    regionId === null
      ? 'elige una región'
      : region?.level === 'world'
        ? 'todo el mundo'
        : (region?.display_name ?? '…');
  return (
    <p className="mando-sentence">
      Rastrear {/* Sin concepto no falta nada: es la búsqueda general (Benji, 11/12/2026). */}
      <Token slot="concepts" index="01" value={conceptsLabel(names)} /> en{' '}
      <Token slot="region" index="02" value={regionName} empty={regionId === null} />{' '}
      {connector && `${connector} `}
      <Token slot="range" index="03" value={rangeLabel(range)} /> vía{' '}
      <Token
        slot="sources"
        index="04"
        // Benji pidió que dijera solo «Fuente»; el detalle queda al pasar el mouse.
        value="Fuente"
        detail={
          launcher.sources.data
            ? sourcesLabel(launcher.sources.data, launcher.providers ?? [])
            : 'las fuentes de siempre'
        }
        empty={launcher.noSources}
      />
    </p>
  );
}

/** La tarjeta que sube de la consola para cambiar una parte de la consulta. */
function SlotEditor({ launcher }: { launcher: Launcher }) {
  const slot = useMandoStore((s) => s.slot);
  const setSlot = useMandoStore((s) => s.setSlot);
  const ref = useRef<HTMLDivElement>(null);

  // Al abrir la región, el cursor ya queda en el buscador.
  useEffect(() => {
    if (slot === 'region') ref.current?.querySelector<HTMLInputElement>('input')?.focus();
  }, [slot]);

  if (!slot) return null;
  // «Qué rastrear» es una ventana al centro: la FGR con sus subdivisiones y
  // los temas generales no caben en la tarjeta (Benji, 02/11/2026).
  if (slot === 'concepts') {
    return (
      <TrackPicker
        onClose={() => {
          setSlot(null);
        }}
      />
    );
  }
  return (
    <div
      key={slot}
      ref={ref}
      id="mando-editor"
      role="dialog"
      aria-label={`Ajustar la consulta: ${SLOT_TITLE[slot]}`}
      className={`${MANDO_GLASS} mando-editor space-y-3 p-4`}
    >
      <div className="flex items-center gap-2">
        <p className="mando-kicker">Ajustar · {SLOT_TITLE[slot]}</p>
        <button
          type="button"
          onClick={() => {
            setSlot(null);
          }}
          className="hud-btn hud-btn--sm ml-auto px-3 py-1 text-[11px]"
        >
          Listo
        </button>
      </div>
      {/* El desplazamiento va adentro: en el panel, las esquinas de mira
          (que salen 1 px) sacaban barras de desplazamiento. */}
      <div className="mando-editor-body" data-slot={slot}>
        {slot === 'region' && <RegionPicker />}
        {slot === 'range' && <DateRange />}
        {slot === 'sources' &&
          (launcher.sources.data ? (
            <SourceSwitches
              options={launcher.sources.data}
              chosen={launcher.providers ?? []}
              onChange={launcher.setSources}
            />
          ) : (
            <p className="text-[11px] text-slate-500">
              No se pudieron leer las fuentes; se buscará con las de por defecto.
            </p>
          ))}
      </div>
    </div>
  );
}

/** Una cifra del costo en su lámina; «—» mientras no hay consulta armada. */
function CostFigure({
  label,
  value,
  tone,
  format,
}: {
  label: string;
  value: number | undefined;
  tone: string;
  format?: (value: number) => string;
}) {
  return (
    <div className="mando-cost" style={{ '--tone': tone } as CSSProperties}>
      <dt className="mando-cost-label">{label}</dt>
      <dd className="mando-clock mando-cost-value">
        {value === undefined ? '—' : <CountUp value={value} format={format} />}
      </dd>
    </div>
  );
}

/**
 * La búsqueda general: sin concepto, se lanza lo escrito en la barra, como en
 * Google (Benji, 11/12/2026). `null` cuando hay un concepto elegido.
 */
interface GeneralMode {
  /** Si lo escrito ya se puede lanzar (texto, región y fuentes). */
  ready: boolean;
  /** Si la barra está vacía. */
  empty: boolean;
}

/** Lo que costaría la consulta, con cifras que corren al cambiar. */
function CostReadout({ launcher, general }: { launcher: Launcher; general: GeneralMode | null }) {
  const { input, estimate, noSources } = launcher;
  // La búsqueda general no se estima: las cifras de un concepto oculto que
  // quedó elegido (búsqueda rápida reabierta) no son las de lo que se lanza.
  const data = input && !general ? estimate.data : undefined;
  let note: { text: string; alarm: boolean } | null = null;
  if (general) {
    // La búsqueda rápida no se estima antes: la IA arma las frases al lanzarla.
    note = {
      text: noSources
        ? 'Enciende al menos una fuente.'
        : general.empty
          ? 'Escribe arriba lo que buscas.'
          : general.ready
            ? 'La IA arma las búsquedas con lo que escribiste.'
            : // Con texto y fuentes, lo único que falta es completar las fechas.
              'Elige las dos fechas de «Cuándo».',
      alarm: false,
    };
  } else if (!input) {
    note = {
      text: noSources ? 'Enciende al menos una fuente.' : 'Falta elegir qué y dónde.',
      alarm: false,
    };
  } else if (estimate.error) {
    note = { text: estimate.error.message, alarm: true };
  } else if (!data) {
    note = { text: 'Calculando costo…', alarm: false };
  } else if (data.over_limit) {
    note = {
      text: `Se pasaría el tope mensual (${String(data.credits_month)} de ${String(data.credits_limit)}).`,
      alarm: true,
    };
  } else if (!data.llm.configured) {
    note = { text: 'Falta la llave de la IA en el servidor.', alarm: true };
  }
  return (
    <div aria-live="polite" className="space-y-1.5">
      <dl className="mando-cost-list">
        <CostFigure label="Consultas" value={data?.queries.length} tone={COST_TONE.queries} />
        {/* De pago en violeta: el naranja no va con la consola (Benji, 27/10/2026). */}
        <CostFigure
          label="Créditos"
          value={data?.credits}
          tone={data && data.credits > 0 ? COST_TONE.paid : COST_TONE.free}
        />
        <CostFigure
          label="IA máximo"
          value={data?.llm.max_cost_usd}
          tone={COST_TONE.llm}
          format={(value) => `$${value.toFixed(3)}`}
        />
      </dl>
      {note && (
        <p className={`text-[11px] leading-snug ${note.alarm ? 'text-rose-300' : 'text-sky-200'}`}>
          {note.text}
        </p>
      )}
    </div>
  );
}

/**
 * «Iniciar barrido». En la búsqueda general envía la barra de arriba (el mismo
 * «Buscar»); con concepto lanza la consulta. En los dos casos la consola pasa
 * al barrido en el mismo clic (`startLaunch`).
 */
function LaunchButton({ launcher, general }: { launcher: Launcher; general: GeneralMode | null }) {
  const [shocks, setShocks] = useState<number[]>([]);
  const { input, start, busy, blocked } = launcher;
  const ready = general ? general.ready : Boolean(input) && !blocked;
  return (
    <div className="mando-launch-wrap" data-ready={ready && !busy ? '' : undefined}>
      <span aria-hidden="true" className="mando-launch-ring" />
      <button
        // En la búsqueda general lo lanza el formulario de la barra (onLaunch).
        type={general ? 'submit' : 'button'}
        form={general ? QUICK_FORM_ID : undefined}
        disabled={!ready || busy}
        onClick={() => {
          setShocks((current) => [...current.slice(1 - MAX_SHOCKS), Date.now()]);
          if (general || !input) return;
          const store = useMandoStore.getState();
          store.startLaunch(useExplorerStore.getState().searchId);
          start.mutate(input);
        }}
        className="hud-btn hud-btn--solid w-full px-5 py-2 text-[11px]"
      >
        {busy ? (
          'Barrido en curso…'
        ) : (
          <>
            Iniciar barrido <Icon name="chevron_right" />
          </>
        )}
      </button>
      {shocks.map((id) => (
        <span key={id} aria-hidden="true" className="mando-shock" />
      ))}
    </div>
  );
}

/** Consultas recientes y la última corrida automática, para reabrirlas sin costo. */
function RecentMissions() {
  const history = useSearchHistory();
  const restoreSearch = useExplorerStore((s) => s.restoreSearch);
  const items = history.data?.pages.flatMap((page) => page.items) ?? [];
  const run = latestRun(items);
  const recents = recentMissions(items, DOCK_RECENTS);
  if (!run && recents.length === 0) return null;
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
  };
  return (
    // Un renglón propio a todo el ancho de la consola: antes compartía lugar
    // con el costo y las fichas se cortaban (Benji, 28/10/2026: «necesito que
    // todo aparezca completo»). Si no caben, bajan a otro renglón.
    <div className="mando-recents-row">
      <span
        className="hud-kpi-label shrink-0"
        title="Abre los resultados guardados de una corrida o de una búsqueda anterior, sin volver a buscar ni gastar"
      >
        Anteriores
      </span>
      <div className="mando-recents">
        {run && (
          <button
            type="button"
            onClick={() => {
              reopen(run);
            }}
            title="Abrir la última corrida del monitor automático"
            className="mando-recent mando-recent--run"
            style={{ '--i': 0 } as CSSProperties}
          >
            <span aria-hidden="true" className="hud-dot hud-dot--live" />
            <span>{runLabel(run)}</span>
          </button>
        )}
        {recents.map((search, index) => (
          <button
            key={search.search_id}
            type="button"
            onClick={() => {
              reopen(search);
            }}
            title={`Reabrir: ${search.concepts.map((c) => c.name).join(', ')} · ${search.region_name}`}
            className="mando-recent"
            style={{ '--i': index + 1 } as CSSProperties}
          >
            <span>{recentLabel(search)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Radar grande a la izquierda de la consola (Benji, 28/10/2026: «si quieres lo
 * del radar, hazlo en grande hasta la izquierda»). Es un adorno con estado:
 * barre despacio mientras se arma la consulta y más rápido, en verde, cuando ya
 * se puede lanzar. Los ecos se encienden justo cuando pasa el haz.
 */
function MissionScope({ ready }: { ready: boolean }) {
  return (
    <div className="mando-scope" data-ready={ready ? '' : undefined} aria-hidden="true">
      <div className="mando-scope-dish">
        <span className="mando-scope-sweep" />
        {SCOPE_BLIPS.map(([degrees, reach]) => (
          <span
            key={degrees}
            className="mando-scope-blip"
            style={
              {
                left: `${String(50 + 50 * reach * Math.sin((degrees * Math.PI) / 180))}%`,
                top: `${String(50 - 50 * reach * Math.cos((degrees * Math.PI) / 180))}%`,
                '--turn': degrees / 360,
              } as CSSProperties
            }
          />
        ))}
        <span className="mando-scope-core" />
      </div>
      <p className="mando-scope-label">{ready ? 'Listo para barrer' : 'Esperando orden'}</p>
    </div>
  );
}

/**
 * El barrido mientras el servidor confirma el lanzamiento (la IA de la
 * búsqueda rápida tarda unos segundos). Antes la consola no cambiaba y parecía
 * que el clic no había agarrado (Benji, 11/12/2026: «el cliente no puede estar
 * adivinando si su búsqueda ya está en proceso»).
 */
function LaunchingPanel({ general }: { general: boolean }) {
  return (
    <section
      aria-label="Centro de mando"
      aria-busy="true"
      className={`${MANDO_GLASS} mando-dock mando-sweeping px-4 pb-3 pt-3`}
    >
      <span aria-hidden="true" className="mando-beam" />
      <span aria-hidden="true" className="mando-scanline" />
      <header className="mb-3 flex items-center gap-3">
        <span aria-hidden="true" className="hud-dot hud-dot--live" />
        <span className="mando-kicker">Barrido en curso · Preparando</span>
        <span className="ml-auto">
          <MissionClock />
        </span>
      </header>
      <div className="space-y-4">
        <p role="status" className="quick-pending text-[13.5px] font-semibold text-slate-50">
          <span aria-hidden="true" className="quick-pending__dot" />
          {general
            ? 'La IA está armando la búsqueda con lo que escribiste…'
            : 'Lanzando la consulta…'}
        </p>
        <StageRail current={0} failed={false} />
      </div>
    </section>
  );
}

function MinimizeButton() {
  return (
    <button
      type="button"
      onClick={() => {
        useMandoStore.getState().setDockMinimized(true);
      }}
      title="Minimizar la consola para ver el globo completo"
      aria-label="Minimizar la consola"
      className="hud-icon-btn size-7 text-xs"
    >
      <Icon name="expand_more" className="text-lg" />
    </button>
  );
}

interface MissionDockProps {
  /** Si Explorar está a la vista: los atajos solo valen entonces. */
  active: boolean;
}

export function MissionDock({ active }: MissionDockProps) {
  const launcher = useSearchLauncher();
  const search = launcher.running;
  const finished = search !== undefined && isFinished(search.status);
  const editing = useMandoStore((s) => s.editing);
  const minimized = useMandoStore((s) => s.dockMinimized);
  const composing = !search || (finished && editing);
  const launching = useMandoStore((s) => s.launch !== null);
  const launchFrom = useMandoStore((s) => s.launch?.fromId);
  const endLaunch = useMandoStore((s) => s.endLaunch);
  const lastQuick = useQuickSearchStore((s) => s.last);
  const draft = useQuickSearchStore((s) => s.draft);
  const quickInput = useQuickInput(draft, launcher.quickProviders);
  const conceptIds = useExplorerStore((s) => s.conceptIds);
  const visibleConcepts = useConcepts().data;
  // El concepto oculto de una búsqueda rápida reabierta no cuenta como
  // elegido: no sale en la lista y relanzarlo repetiría sus frases viejas.
  const chosenVisible = visibleConcepts
    ? conceptIds.filter((id) => visibleConcepts.some((c) => c.id === id)).length
    : conceptIds.length;
  const general: GeneralMode | null =
    chosenVisible === 0 ? { ready: quickInput !== null, empty: draft.trim() === '' } : null;
  // Al ajustar una búsqueda rápida, su texto vuelve a la barra para corregirlo.
  // Reabierta desde «Anteriores» o el historial, el texto es el nombre de su
  // concepto oculto (ADR-0113), y se relanza con las reglas de hoy (Benji,
  // 11/12/2026: «DATOS Y REDES DE SISTEMA ACOSTA» volvía a sus frases de v4).
  const hiddenText =
    search &&
    visibleConcepts &&
    search.concepts.every((c) => !visibleConcepts.some((v) => v.id === c.id))
      ? (search.concepts[0]?.name ?? '')
      : '';
  const quickText = !editing
    ? ''
    : lastQuick && lastQuick.searchId === search?.search_id
      ? lastQuick.text
      : hiddenText;

  // El lanzamiento acaba cuando llega la búsqueda nueva: desde ahí manda su avance.
  useEffect(() => {
    if (launching && search && search.search_id !== launchFrom) endLaunch();
  }, [launching, launchFrom, search, endLaunch]);
  // Si el servidor rechaza la consulta, vuelve la consola con el error a la vista.
  useEffect(() => {
    if (launcher.start.isError) endLaunch();
  }, [launcher.start.isError, endLaunch]);

  // Atajos de la consola.
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      const store = useMandoStore.getState();
      if (event.key === 'Escape' && store.slot) {
        store.setSlot(null);
        return;
      }
      if (event.key === '/' && !isTyping(event.target) && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        store.setDockMinimized(false);
        const current = launcher.running;
        if (current && isFinished(current.status)) store.setEditing(true);
        if (!current || isFinished(current.status)) store.setSlot('region');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [active, launcher.running]);

  if (minimized) {
    const percent =
      search && !finished
        ? ` · ${String(stageProgress(search.progress, search.status).percent)}%`
        : '';
    return (
      <div className="flex justify-center">
        <button
          type="button"
          onClick={() => {
            useMandoStore.getState().setDockMinimized(false);
          }}
          className="hud-btn hud-btn--sm mando-dock mando-pill bg-[#050d12]/90 px-4"
        >
          <Icon name="radar" /> Centro de mando{percent} <Icon name="expand_less" />
        </button>
      </div>
    );
  }

  if (!launching && search && !finished) {
    return (
      <section
        aria-label="Centro de mando"
        className={`${MANDO_GLASS} mando-dock mando-sweeping px-4 pb-3 pt-3`}
      >
        <span aria-hidden="true" className="mando-beam" />
        {/* Mientras busca, una franja de luz recorre la consola de lado a lado. */}
        <span aria-hidden="true" className="mando-scanline" />
        <header className="mb-3 flex items-center gap-3">
          <span aria-hidden="true" className="hud-dot hud-dot--live" />
          <span className="mando-kicker">Barrido en curso · {missionLabel(search)}</span>
          <span className="ml-auto">
            <MissionClock />
          </span>
          <CancelSearchButton search={search} />
          <MinimizeButton />
        </header>
        <MissionProgress search={search} />
      </section>
    );
  }

  if (!launching && search && !composing) {
    return (
      <section
        aria-label="Centro de mando"
        className={`${MANDO_GLASS} mando-dock mando-pill flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2`}
      >
        <span aria-hidden="true" className="mando-beam" />
        <span aria-hidden="true" className="hud-dot hud-dot--live" />
        <span className="mando-kicker">
          {search.status === 'cancelled' ? 'Consulta cancelada' : 'Consulta activa'}
        </span>
        <p className="min-w-0 flex-1 truncate text-[13px] text-slate-100">
          {missionLabel(search)} · {search.results_count} notas
        </p>
        <KeepQuickSearch searchId={search.search_id} />
        <button
          type="button"
          onClick={() => {
            useMandoStore.getState().setEditing(true);
            // El globo vuelve al Atlántico y gira mientras se arma la consulta.
            useExplorerStore.getState().showOverview();
          }}
          title="Cambiar qué, dónde, cuándo o fuentes y lanzar otra consulta"
          className="hud-btn hud-btn--sm"
        >
          Ajustar consulta
        </button>
        <button
          type="button"
          onClick={() => {
            useExplorerStore.getState().clearGlobe('atlantic');
          }}
          title="Quitar los resultados del globo y armar otra consulta (esta queda en Historial)"
          className="hud-btn hud-btn--sm"
        >
          Nueva consulta
        </button>
        <MinimizeButton />
      </section>
    );
  }

  const ready = general ? general.ready : Boolean(launcher.input) && !launcher.blocked;
  return (
    <>
      {launching && <LaunchingPanel general={general !== null} />}
      {!launching && <SlotEditor launcher={launcher} />}
      {/* Tres zonas que no se pisan: radar, la consulta y el lanzamiento. En
          una consola angosta el radar se oculta y el lanzamiento baja.
          Mientras se lanza queda montada pero oculta: la barra rápida tiene
          la petición en curso y su error, si lo hay. */}
      <section
        aria-label="Centro de mando"
        className={`${MANDO_GLASS} mando-dock mando-console`}
        data-ready={ready ? '' : undefined}
        style={launching ? { display: 'none' } : undefined}
      >
        <span aria-hidden="true" className="mando-beam" />
        <span aria-hidden="true" className="mando-console-grid-bg" />
        <header className="mando-console-head">
          <span aria-hidden="true" className="hud-dot hud-dot--live" />
          <span className="mando-kicker whitespace-nowrap">
            <span className="mando-console-brand">Centro de mando · </span>
            {editing ? 'Ajustar consulta' : 'Nueva consulta'}
          </span>
          <span className="mando-console-clock ml-auto">
            <MissionClock />
          </span>
          {editing && (
            <button
              type="button"
              onClick={() => {
                useMandoStore.getState().setEditing(false);
              }}
              title="Volver a los resultados sin buscar de nuevo"
              className="hud-btn hud-btn--sm shrink-0 px-3 py-1 text-[11px]"
            >
              Volver
            </button>
          )}
          <MinimizeButton />
        </header>
        {/* ADR-0110: o escribir lo que se busca, como en Google, sin concepto. */}
        <div className="mando-console-quick">
          <QuickSearchBar
            // Otra búsqueda rápida que ajustar: la barra arranca con su texto.
            key={quickText}
            formId={QUICK_FORM_ID}
            submitButton={false}
            providers={launcher.quickProviders}
            busy={launcher.busy}
            initialText={quickText}
            onLaunch={() => {
              useMandoStore.getState().startLaunch(useExplorerStore.getState().searchId);
            }}
            // Estable (del store): una función nueva en cada dibujo volvería a
            // cerrar el lanzamiento siguiente mientras quede el error anterior.
            onLaunchFailed={endLaunch}
          />
        </div>
        <div className="mando-console-grid">
          <MissionScope ready={ready && !launcher.busy} />
          <div className="min-w-0 self-center">
            {/* La frase se lee de un jalón, como una orden. */}
            <MissionSentence launcher={launcher} />
            {launcher.start.error && (
              <p className="mb-1 text-xs text-rose-300">{launcher.start.error.message}</p>
            )}
          </div>
          <div className="mando-console-launch">
            <CostReadout launcher={launcher} general={general} />
            <LaunchButton launcher={launcher} general={general} />
          </div>
        </div>
        {/* En celular las consultas anteriores van en una tira deslizable
            (Benji, 11/11/2026: «no veo mis búsquedas anteriores»). */}
        <div className="mando-console-foot">
          <RecentMissions />
        </div>
      </section>
    </>
  );
}
