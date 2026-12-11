/**
 * Switches de fuentes del panel de búsqueda (F12.2, ADR-0027): el analista
 * enciende o apaga Google News, el índice local, SearchApi y, desde F12.3,
 * BrowserWork. Cada switch dice si la fuente tarda más (BrowserWork abre un
 * navegador real); las que no están configuradas en el servidor, o que ya no
 * tienen saldo (`credits_remaining` en 0, ADR-0115), se ven como no
 * disponibles.
 *
 * No hace: no dice si una fuente es gratis o de pago ni cuánto le queda: los
 * costos solo los ve un superusuario en la bitácora (Benji, 11/12/2026).
 */
import type { SourceOption } from '../../services/sources';

/**
 * Texto chico bajo el nombre de la fuente.
 *
 * @param option La fuente como la manda `/sources`.
 * @returns «Disponible», «Tarda más», «No disponible por ahora» o «No configurada».
 */
function sourceNote(option: SourceOption): string {
  if (!option.configured) return 'No configurada';
  // Sin saldo el servidor ya la apaga (default_on); aquí solo se dice que no está.
  if (option.paid && option.credits_remaining === 0) return 'No disponible por ahora';
  // BrowserWork abre un Chrome real: tarda minutos y puede pedir captcha (ADR-0028).
  return option.slow ? 'Tarda más' : 'Disponible';
}

interface SourceSwitchesProps {
  options: readonly SourceOption[];
  /** Las encendidas (ya resueltas con `chosenSources`). */
  chosen: readonly string[];
  /** Recibe la lista completa de encendidas después del cambio. */
  onChange: (chosen: string[]) => void;
}

export function SourceSwitches({ options, chosen, onChange }: SourceSwitchesProps) {
  const toggle = (id: string) => {
    onChange(chosen.includes(id) ? chosen.filter((c) => c !== id) : [...chosen, id]);
  };
  return (
    <fieldset className="space-y-1.5">
      <legend className="hud-label">Fuentes</legend>
      {options.map((option) => {
        const on = option.configured && chosen.includes(option.id);
        return (
          <button
            key={option.id}
            type="button"
            role="switch"
            aria-checked={on}
            disabled={!option.configured}
            title={option.configured ? undefined : 'No está configurada en el servidor'}
            onClick={() => {
              toggle(option.id);
            }}
            className="hud-row w-full justify-between gap-2 py-2 pr-2.5 pl-3 text-left text-xs focus-visible:outline-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="min-w-0">
              <span className="block truncate text-slate-100">{option.label}</span>
              <span className="text-[11px] text-slate-400">{sourceNote(option)}</span>
            </span>
            {/* Solo la imagen del interruptor: el botón entero ya es el switch. */}
            <span aria-hidden="true" data-on={on} className="hud-switch" />
          </button>
        );
      })}
    </fieldset>
  );
}
