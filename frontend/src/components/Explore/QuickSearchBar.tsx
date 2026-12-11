/**
 * Búsqueda rápida «como en el buscador de Google» (ADR-0110).
 *
 * La persona escribe lo que busca y presiona Enter: la IA propone las frases
 * y se busca con las fechas y las fuentes de la consulta, sin guardar un
 * concepto. Si el texto nombra un lugar («en Jalisco»), se busca ahí y queda
 * elegido en «Dónde»; si no, en la región de la consulta (México si no eligió). Los resultados se ven como
 * los de cualquier búsqueda; `KeepQuickSearch` ofrece guardarla después.
 *
 * Lo usan la consola del Centro de mando y el panel del diseño clásico.
 *
 * Si va con Google web (ADR-0115), lo dice debajo: es lo que trae Facebook, X
 * y YouTube y cuesta 1 crédito de SearchApi por búsqueda.
 *
 * No hace: no estima el costo antes (la IA de las frases cuesta ~0.0001 USD y
 * la búsqueda usa los mismos topes que una normal).
 */
import { useEffect, useId, useState } from 'react';

import { useKeepConcept } from '../../hooks/useConcepts';
import { useStartQuickSearch } from '../../hooks/useSearches';
import { useExplorerStore } from '../../store/explorer';
import { useQuickSearchStore } from '../../store/quickSearch';
import { Icon } from '../ui/Icon';
import { useQuickInput } from './useQuickInput';

// `id` de Google web en /sources (ADR-0115).
const WEB_SOURCE = 'searchapi_web';

interface QuickSearchBarProps {
  /** Fuentes encendidas (`useSearchLauncher`); `undefined` mientras cargan. */
  providers: string[] | undefined;
  /** Si ya hay una búsqueda corriendo: no se lanza otra encima. */
  busy: boolean;
  /** Texto con que arranca: el de la búsqueda que se ajusta (cancelada o no). */
  initialText?: string;
  /**
   * `id` del formulario: el «Iniciar barrido» del Centro de mando lo envía
   * con `form=` en la búsqueda general (un solo botón manda, 11/12/2026).
   */
  formId?: string;
  /** Se lanzó: la consola pasa al barrido sin esperar al servidor. */
  onLaunch?: () => void;
  /** El servidor la rechazó: la consola vuelve a mostrar la barra con el error. */
  onLaunchFailed?: () => void;
  /**
   * Si lleva su botón «Buscar». En el Centro de mando no: ahí manda
   * «Iniciar barrido», para no confundir (Benji, 11/12/2026). Enter busca igual.
   */
  submitButton?: boolean;
}

export function QuickSearchBar({
  providers,
  busy,
  initialText = '',
  formId,
  onLaunch,
  onLaunchFailed,
  submitButton = true,
}: QuickSearchBarProps) {
  const [text, setText] = useState(initialText);
  const regionId = useExplorerStore((s) => s.regionId);
  const openSearch = useExplorerStore((s) => s.openSearch);
  const selectRegion = useExplorerStore((s) => s.selectRegion);
  const remember = useQuickSearchStore((s) => s.remember);
  const setDraft = useQuickSearchStore((s) => s.setDraft);
  const start = useStartQuickSearch(({ placeRegionId, ...started }) => {
    remember({ ...started, text: text.trim() });
    // Se buscó en el lugar que nombró el texto: el mapa y «Dónde» lo muestran.
    if (placeRegionId !== null) selectRegion(placeRegionId);
    openSearch(started.searchId);
  });
  const id = useId();
  const input = useQuickInput(text, providers);
  const disabled = busy || start.isPending || input === null;
  const withWeb = providers?.includes(WEB_SOURCE) ?? false;

  // El texto con que arranca también cuenta para «Iniciar barrido».
  useEffect(() => {
    setDraft(initialText);
  }, [initialText, setDraft]);
  // Si el servidor la rechaza, la consola vuelve a la barra, donde sale el error.
  useEffect(() => {
    if (start.isError) onLaunchFailed?.();
  }, [start.isError, onLaunchFailed]);

  return (
    <form
      id={formId}
      role="search"
      aria-label="Búsqueda rápida"
      className="quick-search"
      onSubmit={(event) => {
        event.preventDefault();
        if (!input || disabled) return;
        onLaunch?.();
        start.mutate(input);
      }}
    >
      <label htmlFor={`${id}-q`} className="sr-only">
        Busca noticias como en Google
      </label>
      <div className="flex items-center gap-2">
        <Icon name="search" className="text-lg text-sky-300/80" />
        <input
          id={`${id}-q`}
          type="search"
          value={text}
          maxLength={500}
          autoComplete="off"
          placeholder="Busca noticias como en Google: robo de autos con violencia en Jalisco"
          onChange={(event) => {
            setText(event.target.value);
            setDraft(event.target.value);
          }}
          className="hud-input min-w-0 flex-1"
        />
        {submitButton && (
          <button
            type="submit"
            disabled={disabled}
            // Distinto del «Buscar» de la consulta con conceptos.
            aria-label="Búsqueda rápida"
            className="hud-btn hud-btn--sm shrink-0"
          >
            {start.isPending ? 'Buscando…' : 'Buscar'}
          </button>
        )}
      </div>
      {start.error ? (
        <p role="alert" className="mt-1 text-xs text-rose-300">
          {start.error.message}
        </p>
      ) : start.isPending ? (
        // La IA tarda unos segundos en armar las frases antes de que arranque
        // el radar; sin esto parecía que el botón no hacía nada (Benji,
        // 10/12/2026).
        <p role="status" className="quick-pending mt-1 text-xs text-sky-200">
          <span aria-hidden="true" className="quick-pending__dot" />
          La IA está armando la búsqueda con lo que escribiste…
        </p>
      ) : busy ? (
        <p role="status" className="mt-1 text-xs text-amber-200/90">
          Hay una búsqueda en curso: espera a que termine o cancélala para lanzar otra.
        </p>
      ) : (
        <p className="quick-help mt-1 text-[11px] text-slate-500">
          Sin guardar un concepto: la IA arma las búsquedas y descarta las notas que no tratan de lo
          que escribiste. Si escribes un lugar («en Jalisco») se busca ahí; si no, en el de abajo
          {regionId === null ? ' (México)' : ''}. Las fechas son las de abajo.
          {withWeb && ' Incluye Google web (Facebook, X, YouTube y otros sitios): 1 crédito.'}
        </p>
      )}
    </form>
  );
}

/**
 * «Guardar como concepto» la búsqueda rápida que se está viendo.
 *
 * Solo aparece en la búsqueda rápida que se acaba de lanzar; ya guardada,
 * dice «Guardado».
 */
export function KeepQuickSearch({ searchId }: { searchId: string }) {
  const last = useQuickSearchStore((s) => s.last);
  const markKept = useQuickSearchStore((s) => s.markKept);
  const keep = useKeepConcept();
  if (last?.searchId !== searchId) return null;
  if (last.kept) {
    return (
      <span className="flex items-center gap-1 text-[11px] text-emerald-300">
        <Icon name="check" /> Guardado en Conceptos
      </span>
    );
  }
  return (
    <span className="flex items-center gap-2">
      <button
        type="button"
        disabled={keep.isPending}
        title={`Guardar «${last.conceptName}» en Conceptos para volver a usarla`}
        onClick={() => {
          keep.mutate(last.conceptId, { onSuccess: markKept });
        }}
        className="hud-btn hud-btn--sm"
      >
        {keep.isPending ? 'Guardando…' : 'Guardar como concepto'}
      </button>
      {keep.error && <span className="text-[11px] text-rose-300">{keep.error.message}</span>}
    </span>
  );
}
