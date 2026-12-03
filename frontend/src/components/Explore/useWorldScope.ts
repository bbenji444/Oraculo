/**
 * Alcance por defecto de la búsqueda: «Todo el mundo» (Benji, 02/12/2026:
 * «al actualizar la pestaña en el monitor, debe de ponerse en automático
 * todo el mundo»).
 *
 * Al cargar o recargar, el store suelta la región guardada (su `merge`);
 * este hook elige entonces la región «Mundo» (ADR-0112) en cuanto llega su
 * id. Lo mismo tras «Nueva consulta» cuando la búsqueda venía de antes de
 * recargar, y al entrar otra persona. Antes el selector de región elegía
 * México solo, y únicamente cuando estaba a la vista.
 *
 * Vive en Explorar, que siempre está montado: en el Centro de mando el
 * selector de región solo existe con su ventana abierta.
 *
 * No hace: no mueve el globo (eso lo hace ExploreGlobe al ver la región
 * «Mundo») ni toca una región ya elegida.
 */
import { useEffect } from 'react';

import { useRegionsByLevel } from '../../hooks/useRegions';
import { useExplorerStore } from '../../store/explorer';

/** Sin región elegida, deja elegido «Todo el mundo». */
export function useWorldScope(): void {
  const regionId = useExplorerStore((s) => s.regionId);
  const worldId = useRegionsByLevel('world').data?.[0]?.id ?? null;
  useEffect(() => {
    if (regionId === null && worldId !== null) {
      useExplorerStore.getState().selectRegion(worldId);
    }
  }, [regionId, worldId]);
}
