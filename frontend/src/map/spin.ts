/**
 * Rotación automática del globo (especificación §14.2: "rotación lenta
 * automática centrada en México; se detiene al interactuar").
 *
 * Funciones puras, para probarlas sin mapa: cuántos grados avanza el globo
 * en cada paso según el zoom. El componente del mapa encadena los pasos con
 * `easeTo`. No toca el mapa ni el DOM.
 */

// Una vuelta completa cada 30 s. Eran 90 s; Benji pidió el giro «mucho más
// rápido» (04/12/2026): 3 veces más (12° por segundo a zoom de globo), con
// la misma rampa de arranque y el mismo frenado al acercarse.
export const SECONDS_PER_REVOLUTION = 30;
// Cada paso es una animación de 1 s; al terminar empieza la siguiente. Así
// se usa mientras el giro toma velocidad (la rampa), que cambia segundo a
// segundo.
export const SPIN_STEP_MS = 1000;
// Ya a velocidad constante, pasos de 8 s. Cada fin de paso hace que MapLibre
// recalcule etiquetas y teselas; con pasos de 1 s eso pasaba cada segundo y el
// giro se sentía a tirones (Benji, 07/11/2026: «no está girando tan fluido»).
// La velocidad por segundo es la misma; tocar el globo lo detiene igual.
// Con el giro más rápido (04/12/2026) el paso baja a 4 s: cada `easeTo` debe
// avanzar menos de media vuelta (180°), o MapLibre tomaría el camino corto y
// el globo giraría al revés. El peor caso (movimiento «Rápida» ×1.6 y
// búsqueda en el mundo ×2) avanza 12 × 4 × 1.6 × 2 ≈ 154° por paso.
export const SPIN_CRUISE_STEP_MS = 4000;
// Desde este zoom ya se ve un país de cerca: girar estorbaría.
export const MAX_SPIN_ZOOM = 4;
// Entre este zoom y el máximo, el giro se frena poco a poco en vez de
// detenerse de golpe.
export const SLOW_SPIN_ZOOM = 3;

/**
 * Mientras busca en «Todo el mundo», el globo gira este número de veces más
 * rápido (Benji, 19/11/2026: «que esté girando mientras hacemos la
 * búsqueda»). Era ×3 con la vuelta de 90 s; con la de 30 s (04/12/2026)
 * basta ×2: una vuelta en 15 s, y en 25 s con «movimiento lento» (×0.6), así
 * una búsqueda normal alcanza a encender los pings de todo el planeta.
 */
export const SEARCH_SPIN_BOOST = 2;

const DEGREES_PER_REVOLUTION = 360;
const MS_PER_SECOND = 1000;

/**
 * Grados de longitud que avanza el globo en un paso.
 *
 * @param zoom Zoom actual del mapa.
 * @param stepMs Duración del paso en milisegundos.
 * @returns Grados a desplazar hacia el oeste (0 si no debe girar).
 * @example spinDegrees(1.8) // 12
 */
export function spinDegrees(zoom: number, stepMs: number = SPIN_STEP_MS): number {
  if (zoom >= MAX_SPIN_ZOOM) return 0;
  const degrees = (DEGREES_PER_REVOLUTION / SECONDS_PER_REVOLUTION) * (stepMs / MS_PER_SECOND);
  if (zoom <= SLOW_SPIN_ZOOM) return degrees;
  return (degrees * (MAX_SPIN_ZOOM - zoom)) / (MAX_SPIN_ZOOM - SLOW_SPIN_ZOOM);
}

/**
 * Duración del siguiente paso del giro.
 *
 * @param elapsedMs Tiempo desde que arrancó el giro.
 * @param rampMs Duración de la rampa de arranque.
 * @returns Pasos cortos durante la rampa; largos ya a velocidad constante.
 * @example spinStepMs(500, 2000) // 1000
 * @example spinStepMs(5000, 2000) // 4000
 */
export function spinStepMs(elapsedMs: number, rampMs: number): number {
  return elapsedMs < rampMs ? SPIN_STEP_MS : SPIN_CRUISE_STEP_MS;
}

/**
 * Dice si la persona pidió a su sistema reducir animaciones (accesibilidad).
 * En ese caso el globo empieza quieto; el botón permite girarlo igual.
 *
 * @returns `true` si el sistema prefiere menos movimiento.
 */
export function prefersReducedMotion(): boolean {
  // globalThis es window en el navegador; así también funciona en las pruebas.
  const scope = globalThis as { matchMedia?: (query: string) => { matches: boolean } };
  if (typeof scope.matchMedia !== 'function') return false;
  return scope.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// Inclinación del eje de la Tierra respecto a su órbita (oblicuidad de la
// eclíptica, ~23.44°). Dibujar el globo con su polo norte inclinado lo hace
// verse como un globo terráqueo de escritorio.
export const EARTH_AXIAL_TILT_DEGREES = 23.44;
// Inclinación que se dibuja: más ligera que la real. Benji la vio a 23.44°
// (16/10/2026) y pidió un poco menos; 15° conserva el efecto sin marear.
export const GLOBE_TILT_DEGREES = 15;
// Rumbo de la cámara en la vista de globo: negativo para que el polo norte
// se incline hacia la derecha, como en los globos de escritorio. El giro
// cambia la longitud, así que la Tierra rota alrededor de ese eje inclinado.
export const GLOBE_BEARING = -GLOBE_TILT_DEGREES;
// Al acercarse a una región el mapa se endereza: así se lee con el norte arriba.
export const REGION_BEARING = 0;

/**
 * Cuánto se acelera el giro.
 *
 * @param searching Si hay una búsqueda en «Todo el mundo» corriendo.
 * @returns {@link SEARCH_SPIN_BOOST} mientras busca; 1 si no.
 * @example spinBoost(true) // 2
 */
export function spinBoost(searching: boolean): number {
  return searching ? SEARCH_SPIN_BOOST : 1;
}
