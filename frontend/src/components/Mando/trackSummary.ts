/**
 * La frase de «¿Qué rastrear?» que dice qué va a traer la búsqueda
 * (rediseño del 09/11/2026).
 *
 * No hace: no lee el store; recibe los nombres ya elegidos.
 */

/**
 * Sin nadie ni delito elegido es la búsqueda general: se busca lo que se
 * escriba arriba, como en Google (Benji, 11/12/2026).
 */
export const GENERAL_SUMMARY =
  'Búsqueda general: escribe arriba lo que buscas, como en Google, y se busca en el lugar y las fechas de la consulta.';

/** «A», «A o B», «A, B o C». */
function either(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} o ${names.at(-1) ?? ''}`;
}

/**
 * Lo que va a traer la búsqueda, en palabras.
 *
 * @param anchors Con quién (FGR, PDI…); vacío = búsqueda general.
 * @param crimes Delitos elegidos; vacío = todos (con alguien) o ninguno.
 * @example trackSummary(['FGR'], ['Homicidio'])
 *   // 'Notas de FGR que además hablan de Homicidio.'
 */
export function trackSummary(anchors: readonly string[], crimes: readonly string[]): string {
  if (anchors.length > 0) {
    return crimes.length === 0
      ? `Todo lo de ${either(anchors)}, de cualquier delito.`
      : `Notas de ${either(anchors)} que además hablan de ${either(crimes)}.`;
  }
  if (crimes.length > 0) {
    return `Todas las notas de ${either(crimes)}, aparezca o no alguien en particular.`;
  }
  return GENERAL_SUMMARY;
}
