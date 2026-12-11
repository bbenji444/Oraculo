/**
 * Marca y razón de una nota que no es relevante del todo (ADR-0117): «Por
 * confirmar», «Cercana», «Descartada» o «Sin revisar», y en letra chica por
 * qué («Por qué no: habla de otro hacker»). También el botón «Ver las N
 * descartadas» (`DiscardedToggle`). Sin decir cómo se juzgó (Benji,
 * 11/12/2026: eso solo va en la bitácora).
 *
 * Benji pidió que «No relevantes» no fuera basura y que se entienda por qué
 * cada nota quedó fuera; la razón de la IA ya llegaba de la API, pero no se
 * veía en ningún lado.
 *
 * No hace: no decide la banda (eso es `relevance.ts`) ni aparece en las
 * relevantes.
 */
import { useExplorerStore } from '../../store/explorer';
import { discardedToggleLabel, hiddenAllMessage, type StandingNote } from './relevance';

// Ayuda del botón: por qué existen y por qué conviene revisarlas.
const DISCARDED_HINT =
  'Parece que no son de lo que se buscó, pero muchas veces solo se leyó el título y ' +
  'puede ser un error: se ven con la marca «Descartada» y su razón.';

interface DiscardedToggleProps {
  /** Cuántas se descartaron (`discardedCount`); con 0 no hay botón. */
  count: number;
  className?: string;
}

/**
 * Botón discreto «Ver las N descartadas» / «Ocultar…»: muestra en la
 * lista, la cronología y el globo las notas ajenas, que ni «Incluir las no
 * relevantes» suma (revisión del 18/11/2026: entre ellas caían las notas
 * correctas de «hacker Eternal»).
 *
 * @param props Cuántas son y clases extra.
 * @returns El botón, o nada si no hay descartadas.
 */
export function DiscardedToggle({ count, className = '' }: DiscardedToggleProps) {
  const open = useExplorerStore((s) => s.showDiscarded);
  const setOpen = useExplorerStore((s) => s.setShowDiscarded);
  const label = discardedToggleLabel(count, open);
  if (label === null) return null;
  return (
    <button
      type="button"
      aria-pressed={open}
      title={DISCARDED_HINT}
      onClick={() => {
        setOpen(!open);
      }}
      className={`discarded-toggle ${className}`}
    >
      {label}
    </button>
  );
}

interface StandingBadgeProps {
  note: StandingNote;
  /**
   * Ayuda al pasar el mouse; por defecto, qué quiere decir la marca. La
   * cronología pone ahí la razón de la IA, que no cabe en su renglón.
   */
  title?: string;
}

/** La marca corta, con su explicación al pasar el mouse. */
export function StandingBadge({ note, title }: StandingBadgeProps) {
  return (
    <span className="standing-badge" data-standing={note.standing} title={title ?? note.hint}>
      {note.badge}
    </span>
  );
}

interface StandingReasonProps {
  note: StandingNote;
  /** Un renglón cortado con «…» (la lista compacta); si no, hasta dos renglones. */
  truncate?: boolean;
  className?: string;
}

/** La razón de la IA en letra chica, o nada si no dio razón. */
export function StandingReason({ note, truncate = false, className = '' }: StandingReasonProps) {
  if (!note.reason) return null;
  return (
    <span
      className={`standing-reason ${truncate ? 'block truncate' : 'line-clamp-2'} ${className}`}
      title={note.reason}
    >
      {note.reason}
    </span>
  );
}

interface HiddenAllNoticeProps {
  /** Todas las notas de la búsqueda. */
  articles: Parameters<typeof hiddenAllMessage>[0];
}

/**
 * Aviso grande cuando la búsqueda trajo notas pero no quedó ninguna a la
 * vista, con un botón para verlas todas (cercanas y descartadas, cada una con
 * su marca y su razón). Sin él, el expediente se veía vacío y
 * parecía que la búsqueda no funcionó (Benji, 10/12/2026).
 *
 * @param props Las notas de la búsqueda.
 * @returns El aviso, o nada si alguna nota se ve.
 */
export function HiddenAllNotice({ articles }: HiddenAllNoticeProps) {
  const showIrrelevant = useExplorerStore((s) => s.showIrrelevant);
  const showDiscarded = useExplorerStore((s) => s.showDiscarded);
  const message = hiddenAllMessage(articles, showIrrelevant, showDiscarded);
  if (message === null) return null;
  return (
    <div role="status" className="hidden-all-notice">
      <p>{message}</p>
      <p className="hidden-all-notice__hint">
        Muchas veces solo se leyó el título y puede ser un error. Revísalas: cada una dice por qué
        quedó fuera.
      </p>
      <button
        type="button"
        onClick={() => {
          const store = useExplorerStore.getState();
          store.setShowIrrelevant(true);
          store.setShowDiscarded(true);
        }}
        className="hud-btn hud-btn--sm"
      >
        Ver todas las notas
      </button>
    </div>
  );
}
