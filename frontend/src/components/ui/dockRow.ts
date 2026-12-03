/**
 * La fila del menú de secciones en el celular (HudDock): cuánto deslizarla
 * para que la sección elegida quede a la vista.
 *
 * Función pura, aparte del componente para poder probarla (y porque un
 * archivo de componentes solo debe exportar componentes). No toca el DOM.
 */

// Aire que se deja entre la sección elegida y la orilla de la fila, en px.
export const ROW_EDGE_MARGIN_PX = 12;

/**
 * Cuánto desplazar la fila del celular para que la sección elegida se vea
 * completa, con `margin` de aire. Si ya se ve, no se mueve.
 *
 * @param row Ancho visible de la fila y su desplazamiento actual.
 * @param link Dónde empieza el enlace dentro de la fila y cuánto mide.
 * @param margin Aire hasta la orilla.
 * @returns El desplazamiento nuevo (`scrollLeft`).
 * @example rowScrollFor({ width: 300, scroll: 0 }, { left: 320, width: 90 }, 12) // 122
 */
export function rowScrollFor(
  row: { width: number; scroll: number },
  link: { left: number; width: number },
  margin: number,
): number {
  if (link.left - margin < row.scroll) return Math.max(0, link.left - margin);
  const right = link.left + link.width + margin;
  if (right > row.scroll + row.width) return right - row.width;
  return row.scroll;
}
