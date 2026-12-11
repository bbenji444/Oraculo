/**
 * Estado de la pantalla Explorar: una sola fuente de verdad (especificación §14.2).
 *
 * El globo, las migas de pan, los filtros encadenados, el panel de búsqueda y
 * la lista leen y escriben aquí: elegir una región en el mapa o en el filtro
 * es la misma acción, así nunca se desincronizan.
 *
 * Día/noche y la velocidad de las animaciones se recuerdan en el navegador
 * (si el navegador no deja guardar, simplemente no se recuerdan).
 *
 * No hace: no pide datos a la API (eso son los hooks de TanStack Query).
 */
import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';

import { type MotionPreset } from '../map/motion';
import { prefersReducedMotion } from '../map/spin';
import type { EarthMode } from '../map/style';
import type { InRegionFilter, QuickSearchInput, SearchInput } from '../services/searches';

/** Rango de fechas del panel (§14.3): hoy, 7 días, 30 días o personalizado. */
export type RangeKind = 'today' | '7' | '30' | 'custom';

export interface DateRange {
  kind: RangeKind;
  /** AAAA-MM-DD, solo en "personalizado". */
  from?: string;
  to?: string;
}

/** Pestaña de la lista: todas, dentro, fuera o sin ubicación. */
export type ListFilter = 'all' | InRegionFilter;

export interface ExplorerState {
  regionId: number | null;
  conceptIds: number[];
  /**
   * Subdivisiones elegidas para la FGR («FGR · Homicidio», ADR-0038); vacía =
   * la FGR completa.
   */
  subdivisionIds: number[];
  range: DateRange;
  searchId: string | null;
  articleId: number | null;
  /**
   * Cuántas veces se ha pedido ver una nota. Volver a elegir la misma nota no
   * cambia `articleId`, pero sí esto: así el globo vuelve a volar hacia ella.
   */
  articleRequest: number;
  listFilter: ListFilter;
  /** Interruptor "No relevantes": vale para la lista y el globo a la vez. */
  showIrrelevant: boolean;
  /**
   * «Ver las N que descartó la IA» (ADR-0117): las ajenas, que ni el
   * interruptor de no relevantes muestra. También vale para lista y globo.
   */
  showDiscarded: boolean;
  /** Panel izquierdo visible; se oculta para ver el globo completo. */
  panelOpen: boolean;
  /**
   * La búsqueda plegada a un renglón («Ocultar ‹»). Es aparte de la
   * cronología, que se pliega con su propio botón (Benji, 26/10/2026).
   */
  searchCollapsed: boolean;
  earth: EarthMode;
  motion: MotionPreset;
  spinning: boolean;
  /**
   * Hay una búsqueda en «Todo el mundo» corriendo: el globo gira más rápido
   * (`spinBoost`). No se guarda: lo prende y apaga el radar de la búsqueda.
   */
  searchSpin: boolean;
  /** Último caso al que se agregó una nota: va primero en «Agregar al caso» (9.3). */
  lastCaseId: string | null;
  /**
   * Fuentes que encendió el analista (switches, F12.2), o `null` si no ha
   * tocado ninguna: entonces valen las de por defecto del servidor.
   */
  sources: string[] | null;
  /**
   * Si `sources` lo eligió el analista moviendo un switch. Al reabrir una
   * búsqueda, `sources` toma las de esa búsqueda (para ajustarla) pero esto
   * queda en falso: la búsqueda rápida usa entonces las de por defecto de
   * `/sources`, con Google web (ADR-0115). Antes, reabrir una búsqueda vieja
   * le quitaba Google web a la rápida sin que nadie tocara nada.
   */
  sourcesChosen: boolean;
  /** Caso cuyo muro se ve en el globo (9.6); `null` = Explorar normal. */
  wallCaseId: string | null;
  /** Entidad elegida en el muro: la cámara la orbita y el panel la muestra. */
  wallNodeId: number | null;
  /** Vista alterna del muro: las notas como constelación (9.6, D7). */
  constellation: boolean;
  /** Interruptor «Mis casos»: mis casos como marcadores en el globo (9.6, D9). */
  showCases: boolean;
  /**
   * Cuántas veces se pidió volver a la vista de México («Limpiar globo»): el
   * globo vuela cada vez que cambia.
   */
  homeRequest: number;
  /**
   * A dónde vuela el globo con `homeRequest`: México («Limpiar globo») o la
   * vista del Atlántico girando (Centro de mando, «Nueva consulta» y «Ajustar
   * consulta»; Benji, 28/10/2026).
   */
  homeTarget: HomeTarget;
  /**
   * Al recargar con una búsqueda abierta, su región se conserva para que se
   * vea igual; esto queda en verdadero para que la siguiente consulta nueva
   * («Nueva consulta», «Limpiar globo») empiece en «Todo el mundo» (Benji,
   * 02/12/2026). No se guarda: solo vale para la página recién cargada.
   */
  worldOnNewQuery: boolean;
  selectRegion: (regionId: number | null) => void;
  toggleConcept: (conceptId: number) => void;
  /** Deja exactamente estos conceptos (la ventana «¿Qué rastrear?»). */
  setConcepts: (conceptIds: number[]) => void;
  toggleSubdivision: (categoryId: number) => void;
  /** Deja estas subdivisiones (vacía = «Todas»). */
  setSubdivisions: (categoryIds: number[]) => void;
  setRange: (range: DateRange) => void;
  openSearch: (searchId: string | null) => void;
  /** Reabre una búsqueda guardada con su región, conceptos y fechas (Historial). */
  restoreSearch: (search: {
    searchId: string;
    regionId: number;
    conceptIds: number[];
    dateFrom: string;
    dateTo: string;
    /** Fuentes con las que se hizo; vacía en búsquedas de antes de F12.2. */
    providers?: string[];
    /** Subdivisiones con que se buscó (ADR-0038). */
    subdivisionIds?: number[];
  }) => void;
  selectArticle: (articleId: number | null) => void;
  setListFilter: (filter: ListFilter) => void;
  setShowIrrelevant: (showIrrelevant: boolean) => void;
  setShowDiscarded: (showDiscarded: boolean) => void;
  setPanelOpen: (panelOpen: boolean) => void;
  setSearchCollapsed: (searchCollapsed: boolean) => void;
  setEarth: (earth: EarthMode) => void;
  setMotion: (motion: MotionPreset) => void;
  setSpinning: (spinning: boolean) => void;
  setSearchSpin: (searchSpin: boolean) => void;
  setLastCaseId: (caseId: string) => void;
  /** Elige las fuentes encendidas (la lista completa ya calculada). */
  setSources: (sources: string[]) => void;
  openWall: (caseId: string) => void;
  closeWall: () => void;
  selectWallNode: (nodeId: number | null) => void;
  setConstellation: (constellation: boolean) => void;
  setShowCases: (showCases: boolean) => void;
  /**
   * «Limpiar globo» (9.6, D10): quita resultados, nota elegida y muro, y vuelve a
   * la vista de México. Región, conceptos y fechas se quedan en el formulario
   * para buscar otra cosa con un clic; la búsqueda sigue en Historial. La
   * región no se queda si la búsqueda venía de antes de recargar la página
   * (`worldOnNewQuery`): entonces se suelta y el alcance vuelve a «Todo el
   * mundo» (useWorldScope).
   *
   * @param target A dónde vuela el globo (por defecto, México).
   */
  clearGlobe: (target?: HomeTarget) => void;
  /** Lleva el globo a la vista del Atlántico y lo pone a girar, sin quitar nada. */
  showOverview: () => void;
}

/** A dónde vuelve el globo: México o la vista del Atlántico que gira. */
export type HomeTarget = 'mexico' | 'atlantic';

// Días de cada rango rápido; "hoy" es el último día (la API cuenta hasta hoy).
const RANGE_DAYS: Record<Exclude<RangeKind, 'custom'>, number> = { today: 1, '7': 7, '30': 30 };

/**
 * Días que puede abarcar un rango personalizado: 5 años, espejo de
 * `MAX_WINDOW_DAYS` del servidor (backend/app/domain/queries.py; Benji,
 * 11/12/2026). Antes eran 90 y el servidor rechazaba los rangos más largos.
 */
export const MAX_RANGE_DAYS = 1827;

/**
 * Cuerpo para estimar o lanzar la búsqueda, o `null` si aún falta algo.
 *
 * Las subdivisiones solo se mandan si van con un concepto que no es tema
 * general (la FGR): solas, el servidor las rechaza.
 *
 * @param state Lo elegido en el formulario.
 * @param providers Fuentes encendidas (sin mandar: las de por defecto).
 * @param subdivisions Subdivisiones para la FGR (`subdivisionIds`).
 * @example searchInput({ regionId: 272, conceptIds: [3], range: { kind: '7' } })
 * // { region_id: 272, concept_ids: [3], days: 7 }
 */
export function searchInput(
  state: Pick<ExplorerState, 'regionId' | 'conceptIds' | 'range'>,
  providers?: string[],
  subdivisions: readonly number[] = [],
): SearchInput | null {
  if (state.regionId === null || state.conceptIds.length === 0) return null;
  // Sin ninguna fuente encendida no hay nada que estimar (F12.2).
  if (providers?.length === 0) return null;
  const base = {
    region_id: state.regionId,
    concept_ids: [...state.conceptIds].sort((a, b) => a - b),
    ...(providers ? { providers } : {}),
    ...(subdivisions.length > 0 ? { category_ids: [...subdivisions].sort((a, b) => a - b) } : {}),
  };
  if (state.range.kind !== 'custom') return { ...base, days: RANGE_DAYS[state.range.kind] };
  if (!state.range.from || !state.range.to) return null;
  return { ...base, date_from: state.range.from, date_to: state.range.to };
}

/**
 * Cuerpo de una búsqueda rápida (ADR-0110): el texto con la región, las
 * fechas y las fuentes elegidas en la consulta.
 *
 * @param text Lo que escribió el analista.
 * @param state Región y fechas de la consulta.
 * @param fallbackRegionId Región si no se eligió ninguna (México).
 * @param providers Fuentes encendidas, si ya se conocen.
 * @returns El cuerpo, o `null` si falta texto, región, fuente o fechas.
 * @example quickSearchInput('roban autos', { regionId: null, range: { kind: '7' } }, 1)
 * // { text: 'roban autos', region_id: 1, days: 7 }
 */
export function quickSearchInput(
  text: string,
  state: Pick<ExplorerState, 'regionId' | 'range'>,
  fallbackRegionId: number | null,
  providers?: string[],
): QuickSearchInput | null {
  const clean = text.trim();
  const regionId = state.regionId ?? fallbackRegionId;
  // Sin ninguna fuente encendida no hay dónde buscar, igual que en searchInput.
  if (clean === '' || regionId === null || providers?.length === 0) return null;
  const base = { text: clean, region_id: regionId, ...(providers ? { providers } : {}) };
  if (state.range.kind !== 'custom') return { ...base, days: RANGE_DAYS[state.range.kind] };
  if (!state.range.from || !state.range.to) return null;
  return { ...base, date_from: state.range.from, date_to: state.range.to };
}

// localStorage puede no existir o fallar (modo privado, almacenamiento lleno):
// entonces la preferencia vale solo mientras dura la página. También lo usa el
// estado del Centro de mando (store/mando.ts).
export const safeStorage: StateStorage = {
  getItem: (name) => {
    try {
      return window.localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem: (name, value) => {
    try {
      window.localStorage.setItem(name, value);
    } catch {
      // Sin almacenamiento disponible: no se recuerda, y no pasa nada más.
    }
  },
  removeItem: (name) => {
    try {
      window.localStorage.removeItem(name);
    } catch {
      // Igual que arriba.
    }
  },
};

export const useExplorerStore = create<ExplorerState>()(
  persist(
    (set) => ({
      regionId: null,
      conceptIds: [],
      subdivisionIds: [],
      range: { kind: '7' },
      searchId: null,
      articleId: null,
      articleRequest: 0,
      listFilter: 'all',
      showIrrelevant: false,
      showDiscarded: false,
      panelOpen: true,
      searchCollapsed: false,
      // De día de entrada, como el localizador (Benji, 02/12/2026: «que por
      // defecto esté el color de día»). «Ver de noche» la cambia y se recuerda.
      earth: 'day',
      // Siempre lenta (Benji, 11/11/2026: «siempre va a ser animación lenta»);
      // "Menos movimiento" del sistema la apaga.
      motion: prefersReducedMotion() ? 'off' : 'slow',
      spinning: !prefersReducedMotion(),
      searchSpin: false,
      lastCaseId: null,
      sources: null,
      sourcesChosen: false,
      wallCaseId: null,
      wallNodeId: null,
      constellation: false,
      showCases: false,
      homeRequest: 0,
      homeTarget: 'mexico',
      worldOnNewQuery: false,
      selectRegion: (regionId) => {
        // Elegir una región detiene el giro: la cámara vuela hacia ella.
        set(regionId === null ? { regionId } : { regionId, spinning: false });
      },
      toggleConcept: (conceptId) => {
        set((state) => ({
          conceptIds: state.conceptIds.includes(conceptId)
            ? state.conceptIds.filter((id) => id !== conceptId)
            : [...state.conceptIds, conceptId],
        }));
      },
      setConcepts: (conceptIds) => {
        set({ conceptIds });
      },
      toggleSubdivision: (categoryId) => {
        set((state) => ({
          subdivisionIds: state.subdivisionIds.includes(categoryId)
            ? state.subdivisionIds.filter((id) => id !== categoryId)
            : [...state.subdivisionIds, categoryId],
        }));
      },
      setSubdivisions: (subdivisionIds) => {
        set({ subdivisionIds });
      },
      setRange: (range) => {
        set({ range });
      },
      openSearch: (searchId) => {
        // Otra búsqueda: se olvidan la nota elegida y los filtros de la lista.
        // Si es una búsqueda lanzada, su región ya la eligió el analista.
        set({
          ...(searchId !== null && { worldOnNewQuery: false }),
          searchId,
          articleId: null,
          listFilter: 'all',
          showIrrelevant: false,
          showDiscarded: false,
        });
      },
      restoreSearch: ({
        searchId,
        regionId,
        conceptIds,
        dateFrom,
        dateTo,
        providers,
        subdivisionIds = [],
      }) => {
        set({
          searchId,
          regionId,
          conceptIds,
          subdivisionIds,
          range: { kind: 'custom', from: dateFrom, to: dateTo },
          // Editar una búsqueda reabierta parte de sus fuentes (si las guardó).
          // `sourcesChosen` no se toca: si el analista ya eligió (por ejemplo,
          // apagó Google web), reabrir del historial no borra su decisión, y
          // la búsqueda rápida usa lo que muestran los switches.
          ...(providers && providers.length > 0 ? { sources: providers } : {}),
          articleId: null,
          listFilter: 'all',
          showIrrelevant: false,
          showDiscarded: false,
          spinning: false,
          // Se reabrió a propósito: su región es la que se quiere ajustar.
          worldOnNewQuery: false,
        });
      },
      selectArticle: (articleId) => {
        set((state) =>
          articleId === null
            ? { articleId }
            : { articleId, articleRequest: state.articleRequest + 1, spinning: false },
        );
      },
      setListFilter: (listFilter) => {
        set({ listFilter });
      },
      setShowIrrelevant: (showIrrelevant) => {
        set({ showIrrelevant });
      },
      setShowDiscarded: (showDiscarded) => {
        set({ showDiscarded });
      },
      setPanelOpen: (panelOpen) => {
        set({ panelOpen });
      },
      setSearchCollapsed: (searchCollapsed) => {
        set({ searchCollapsed });
      },
      setEarth: (earth) => {
        set({ earth });
      },
      setMotion: (motion) => {
        set(motion === 'off' ? { motion, spinning: false } : { motion });
      },
      setSpinning: (spinning) => {
        set({ spinning });
      },
      setSearchSpin: (searchSpin) => {
        set({ searchSpin });
      },
      setLastCaseId: (lastCaseId) => {
        set({ lastCaseId });
      },
      setSources: (sources) => {
        set({ sources, sourcesChosen: true });
      },
      openWall: (wallCaseId) => {
        // El muro ocupa el globo: se quita la nota elegida y se detiene el giro.
        set({
          wallCaseId,
          wallNodeId: null,
          constellation: false,
          articleId: null,
          spinning: false,
        });
      },
      closeWall: () => {
        set({ wallCaseId: null, wallNodeId: null, constellation: false });
      },
      selectWallNode: (wallNodeId) => {
        set({ wallNodeId });
      },
      setConstellation: (constellation) => {
        set({ constellation, wallNodeId: null });
      },
      setShowCases: (showCases) => {
        set({ showCases });
      },
      clearGlobe: (target = 'mexico') => {
        set((state) => ({
          searchId: null,
          articleId: null,
          listFilter: 'all',
          showIrrelevant: false,
          showDiscarded: false,
          wallCaseId: null,
          wallNodeId: null,
          constellation: false,
          panelOpen: true,
          // Otra búsqueda empieza con el formulario a la vista.
          searchCollapsed: false,
          homeRequest: state.homeRequest + 1,
          homeTarget: target,
          // Primera consulta nueva tras recargar: alcance «Todo el mundo».
          ...(state.worldOnNewQuery && { regionId: null, worldOnNewQuery: false }),
        }));
      },
      showOverview: () => {
        set((state) => ({ homeRequest: state.homeRequest + 1, homeTarget: 'atlantic' }));
      },
    }),
    {
      name: 'monitor-noticias:explorar',
      storage: createJSONStorage(() => safeStorage),
      // 1 (02/12/2026): la Tierra pasó a estar de día de entrada; quien la
      // tenía guardada de noche la ve de día una vez (luego elige con «Ver de
      // noche», igual que en el localizador). Lo demás se conserva.
      version: 1,
      migrate: (persisted, version) => ({
        ...(persisted as object),
        ...(version < 1 && { earth: 'day' as const }),
      }),
      // Preferencias de la persona y la consulta abierta. El último caso usado
      // también: H9.1 agrega varias notas seguidas al mismo caso.
      // Lo guardado antes (la velocidad que se elegía, ADR-0017) ya no manda:
      // la animación es siempre lenta. Con una búsqueda abierta el globo no
      // gira: solo en una consulta nueva o tras 5 minutos sin tocar nada
      // (useIdleSpin, Benji, 11/11/2026).
      // La región guardada tampoco manda: al cargar o recargar, el alcance
      // queda en «Todo el mundo» (Benji, 02/12/2026: «al actualizar la
      // pestaña debe ponerse en automático todo el mundo»). Aquí solo se
      // suelta; la región «Mundo» la elige useWorldScope en cuanto se conoce
      // su id. Con una búsqueda abierta se conserva, porque el globo encuadra
      // con ella la zona buscada; la siguiente consulta nueva ya empieza en el
      // mundo (`worldOnNewQuery`).
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<ExplorerState>;
        const restoring = Boolean(saved.searchId);
        return {
          ...current,
          ...saved,
          regionId: restoring ? (saved.regionId ?? null) : null,
          worldOnNewQuery: restoring,
          motion: current.motion,
          spinning: current.spinning && !restoring,
        };
      },
      partialize: (state) => ({
        earth: state.earth,
        lastCaseId: state.lastCaseId,
        // Las fuentes que prefiere el analista se recuerdan entre visitas.
        // Lo guardado antes del 18/11/2026 no trae `sourcesChosen`: queda en
        // falso y la búsqueda rápida usa las de por defecto, con Google web.
        sources: state.sources,
        sourcesChosen: state.sourcesChosen,
        // La búsqueda abierta y su consulta también (Benji, 10/11/2026): si sale
        // a otro módulo de Oráculo mientras corre, al volver la ve en la etapa
        // en que va. La búsqueda sigue en el servidor aunque se cierre la página.
        // Al entrar otra persona se borran (useAuth → switchPerson).
        searchId: state.searchId,
        regionId: state.regionId,
        conceptIds: state.conceptIds,
        subdivisionIds: state.subdivisionIds,
        range: state.range,
      }),
    },
  ),
);
