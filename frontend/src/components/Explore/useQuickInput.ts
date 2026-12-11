/**
 * Lo que mandaría la búsqueda rápida (ADR-0110) con un texto: lo usan la barra
 * y el «Iniciar barrido» del Centro de mando en la búsqueda general.
 *
 * No hace: no lanza nada; solo arma el cuerpo con la región, las fechas y las
 * fuentes de la consulta.
 */
import { useRegionsByLevel } from '../../hooks/useRegions';
import { quickSearchInput, useExplorerStore } from '../../store/explorer';

// El país del catálogo (INEGI + Natural Earth): región si no se eligió ninguna.
const MEXICO_CODE = 'MEX';

/**
 * Cuerpo de `POST /searches/quick` para este texto.
 *
 * @param text Lo escrito en la barra.
 * @param providers Fuentes de la búsqueda rápida (`undefined` mientras cargan).
 * @returns El cuerpo, o `null` si falta texto, región, fuente o fechas.
 */
export function useQuickInput(text: string, providers: string[] | undefined) {
  const regionId = useExplorerStore((s) => s.regionId);
  const range = useExplorerStore((s) => s.range);
  const mexico = useRegionsByLevel('country').data?.find((r) => r.code === MEXICO_CODE);
  return quickSearchInput(text, { regionId, range }, mexico?.id ?? null, providers);
}
