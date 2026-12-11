/**
 * Expediente de una consulta que terminó sin ninguna noticia (Benji,
 * 11/12/2026): en vez de un globo vacío, dice qué se buscó, dónde y cuándo,
 * y ofrece ajustar la consulta.
 *
 * El monitor ya no rellena con notas de otro tema: si nadie publicó sobre lo
 * que se pidió («Datos y Redes de Sistema Acosta», una empresa de la CDMX),
 * lo dice así.
 *
 * Lo usa MandoPanels en lugar del expediente cuando la búsqueda trajo 0
 * notas. No hace: no relanza nada por su cuenta (gastaría créditos).
 */
import type { Search } from '../../services/searches';
import { useExplorerStore } from '../../store/explorer';
import { useMandoStore } from '../../store/mando';
import { Icon } from '../ui/Icon';
import { noNewsMessage } from './mission';
import { MANDO_GLASS } from './ui';

export function NoNewsCard({ search }: { search: Search }) {
  return (
    <aside
      aria-label="Expediente de la consulta"
      className={`${MANDO_GLASS} pointer-events-auto absolute right-3 top-3 w-[calc(100%-1.5rem)] space-y-3 p-4 sm:right-4 sm:top-4 sm:w-[30rem]`}
    >
      <p className="mando-kicker">Expediente · Sin noticias</p>
      <p role="status" className="text-[13.5px] font-semibold leading-snug text-slate-50">
        {noNewsMessage(search)}
      </p>
      <p className="text-[12px] leading-snug text-slate-300">
        Se buscó en las fuentes de la consulta y no se muestran notas de otros temas para rellenar.
        Prueba con más fechas (hasta 5 años) o en todo el mundo.
      </p>
      <button
        type="button"
        onClick={() => {
          useMandoStore.getState().setEditing(true);
          useExplorerStore.getState().showOverview();
        }}
        className="hud-btn hud-btn--sm"
      >
        <Icon name="tune" /> Ajustar consulta
      </button>
    </aside>
  );
}
