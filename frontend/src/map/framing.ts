/**
 * Encuadre de la cámara según el tamaño real de la pantalla (§14.2).
 *
 * Al volar a una región o a una nota, el globo deja libre lo que tapan los
 * paneles: en escritorio, el panel izquierdo (si está abierto) y los botones de
 * las esquinas; en celular, el botón flotante de arriba. Antes los márgenes eran
 * fijos y pensados para escritorio: en un celular de 375 px sumaban más que la
 * pantalla y MapLibre se negaba a volar ("Map cannot fit within canvas").
 *
 * Funciones puras: el componente del mapa solo las aplica.
 * No hace: no toca el mapa ni el DOM.
 */

export interface ScreenSize {
  width: number;
  height: number;
}

export interface FlyPadding {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

// Por debajo de este ancho el panel ocupa toda la pantalla (Tailwind `md`, igual
// que ExplorePage): se oculta al elegir una nota, así que no se descuenta.
export const NARROW_MAX_WIDTH = 767;
// Panel izquierdo abierto: 24 rem (384 px) + 16 px de margen + aire.
export const PANEL_CLEARANCE_PX = 430;
// Botones de acercar y alejar (arriba a la derecha) y controles de abajo.
export const DESKTOP_EDGE_PX = { top: 80, bottom: 100, side: 80 };
// En celular: el botón flotante "Búsqueda y noticias" arriba y aire a los lados.
export const NARROW_EDGE_PX = { top: 72, bottom: 48, side: 24 };
// Centro de mando: el encabezado y la consola ya quedan fuera del espacio libre
// (margen de la cámara), así que solo falta un poco de aire para que la orilla
// del país no toque nada. Con 80/100 px de más, Argentina se veía lejos (Benji,
// 28/10/2026: «se tiene que hacer el acercamiento a la zona»).
export const MANDO_EDGE_PX = { top: 28, bottom: 28, side: 56 };
// Lo mínimo que debe quedar para dibujar la región; si los márgenes dejan
// menos, se reducen en proporción (MapLibre no vuela si no cabe).
export const MIN_FRAME_PX = 160;
// Nota elegida en escritorio: el punto queda a la izquierda y abajo del centro
// para que su ficha quepa a la derecha.
export const DESKTOP_ARTICLE_OFFSET: [number, number] = [-120, 70];
// En celular la ficha no cabe a un lado: el punto baja y la ficha va encima.
export const NARROW_ARTICLE_DROP = 0.22;
// Encuadre del globo según los paneles (Benji, 27/10/2026): con un panel a un
// lado, el centro de la cámara se corre a la parte libre; sin paneles, el
// globo se centra y crece un poco. Solo se agranda en la vista de globo: de
// cerca (una ciudad) solo se recentra.
export const GLOBE_FRAME_MAX_ZOOM = 3;
export const GLOBE_EXPAND_ZOOM = 0.18;
// Duración del corrimiento, en milisegundos: lo que tarda el panel en irse.
export const GLOBE_FRAME_MS = 900;
// Diseño «Centro de mando»: el tamaño del globo en la vista general sale del
// espacio libre entre el encabezado y la consola (`overviewZoom`). Hasta el
// 02/12/2026 cabía entero en el lado corto (zoom de 1.1 a 2.4); Benji pidió
// «al igual que el localizador, un zoom mucho mayor al abrir el monitor».
// Mide lo mismo que el globo del localizador (su map/globeView.ts): 2.6 veces
// el alto libre, así que se sale por arriba y por abajo.
export const GLOBE_FILL_SHARE = 2.6;
// En pantalla ancha, el lado que se mide no pasa de vez y media el ancho
// libre (igual que en el localizador).
export const GLOBE_WIDTH_ALLOWANCE = 1.5;
// De pie (el celular), el globo mide 1.2 veces el ancho libre: más cerca que
// antes (1 vez), pero se siguen viendo su curva de arriba y casi toda la de
// los lados, así que se ve redondo. Con la regla de pantalla ancha mediría
// casi cuatro anchos y sería un muro de Tierra sin orillas.
export const GLOBE_PORTRAIT_WIDTH_SHARE = 1.2;
// Entre estas proporciones (ancho entre alto libres) se pasa poco a poco de
// la regla del celular de pie a la de pantalla ancha, para que el globo no
// brinque de tamaño al estirar la ventana.
export const GLOBE_PORTRAIT_ASPECT = 1;
export const GLOBE_LANDSCAPE_ASPECT = 1.5;
// Topes del zoom de la vista general. El de arriba (3.4) queda debajo de
// LABELS_MIN_ZOOM (3.5, map/style.ts), para que los nombres del mapa base no
// ensucien el globo, y lejos de MAX_SPIN_ZOOM (4, map/spin.ts): ahí el giro va
// al 60 % de grados por segundo, pero con el globo más grande la superficie
// cruza la pantalla un poco más rápido que antes, así que no se ve frenado.
export const OVERVIEW_MIN_ZOOM = 1.1;
export const OVERVIEW_MAX_ZOOM = 3.4;
// Zoom al volar a una nota, según qué tan preciso es su lugar: siempre el
// mismo para la misma precisión (antes era "el mayor entre el actual y este" y,
// ya de cerca, elegir otra nota no acercaba nada). Benji pidió el 26/10/2026
// acercarse «casi casi al lugar de los hechos»: localidad o colonia a 14.5
// (se ven las calles), municipio a 11.5 (la ciudad y sus alrededores: el
// centro del municipio suele caer en el campo y a 12.5 no se veía nada),
// estado a 7 y país a 5.
export const ARTICLE_ZOOM: Record<'country' | 'state' | 'municipality' | 'locality', number> = {
  country: 5,
  state: 7,
  municipality: 11.5,
  locality: 14.5,
};
// Ancho preferido de la ficha de una nota.
export const CALLOUT_WIDTH = 330;
// Margen de la ficha a cada lado en pantallas más angostas que ella.
const CALLOUT_SIDE_MARGIN = 12;

/** Si la pantalla es angosta (celular): el panel la cubre completa. */
export function isNarrow(screen: ScreenSize): boolean {
  return screen.width <= NARROW_MAX_WIDTH;
}

/** Reduce dos márgenes opuestos en proporción para que quede `MIN_FRAME_PX`. */
function fit(a: number, b: number, total: number): [number, number] {
  const room = total - MIN_FRAME_PX;
  if (a + b <= room) return [a, b];
  const scale = Math.max(0, room) / (a + b);
  return [Math.floor(a * scale), Math.floor(b * scale)];
}

/**
 * Márgenes para `cameraForBounds` al volar a una región.
 *
 * @param screen Ancho y alto del mapa en píxeles.
 * @param panelOpen Si el panel izquierdo está abierto.
 * @param mando Si se ve el Centro de mando: márgenes cortos (`MANDO_EDGE_PX`).
 * @returns Márgenes que siempre dejan al menos `MIN_FRAME_PX` libres en cada eje.
 *
 * @example
 *   flyPadding({ width: 1366, height: 650 }, true) // left 430, right 80
 *   flyPadding({ width: 375, height: 812 }, true)  // left 24, right 24
 */
export function flyPadding(screen: ScreenSize, panelOpen: boolean, mando = false): FlyPadding {
  const narrow = isNarrow(screen);
  const desktop = mando ? MANDO_EDGE_PX : DESKTOP_EDGE_PX;
  const edge = narrow ? NARROW_EDGE_PX : desktop;
  const leftWanted = !narrow && panelOpen ? PANEL_CLEARANCE_PX : edge.side;
  const [left, right] = fit(leftWanted, edge.side, screen.width);
  const [top, bottom] = fit(edge.top, edge.bottom, screen.height);
  return { top, bottom, left, right };
}

/**
 * Si al volar a una región hay que dejarle lugar a la columna de búsqueda.
 *
 * Solo en el diseño de columna (ADR-0036) y cuando la columna no está ya
 * descontada del margen de la cámara. En el Centro de mando no hay columna:
 * antes se seguía apartando porque `panelOpen` empieza en `true`, y el vuelo a
 * un país quedaba corrido al oeste y más lejos (Benji, 28/10/2026).
 *
 * @param options.mando Si se ve el Centro de mando (ADR-0037).
 * @param options.reservedPx Margen de los lados que la cámara ya reserva.
 * @param options.panelOpen Si la columna de búsqueda está abierta.
 * @returns `true` si `flyPadding` debe apartar la columna.
 */
export function columnInTheWay(options: {
  mando: boolean;
  reservedPx: number;
  panelOpen: boolean;
}): boolean {
  return !options.mando && options.reservedPx === 0 && options.panelOpen;
}

/**
 * Desplazamiento del punto de una nota respecto al centro, para que su ficha
 * quepa: a un lado en escritorio, encima en celular.
 *
 * @param screen Ancho y alto del mapa en píxeles.
 * @returns `[x, y]` en píxeles para `flyTo({ offset })`.
 */
export function articleOffset(screen: ScreenSize): [number, number] {
  if (!isNarrow(screen)) return DESKTOP_ARTICLE_OFFSET;
  return [0, Math.round(screen.height * NARROW_ARTICLE_DROP)];
}

// El mapa de calles detallado solo cubre este rectángulo (el mismo MEXICO_BBOX de
// backend/app/geodata/mapa_base.py). Fuera, el del mundo llega a zoom 6 y sus
// etiquetas se ven hasta 7 (BASEMAP_SWITCH_ZOOM): más cerca el mapa queda vacío.
export const MEXICO_DETAIL_BBOX: Bbox = [-118.6, 14.3, -86.5, 32.9];
export const WORLD_DETAIL_MAX_ZOOM = 6.5;

/**
 * Zoom al volar a una nota.
 *
 * @param precision Precisión de su lugar; `unknown` se trata como estado.
 * @param lng Longitud de la nota.
 * @param lat Latitud de la nota.
 * @returns Zoom de destino, el mismo esté donde esté la cámara; fuera de México,
 *   nunca más cerca de lo que alcanza el mapa del mundo.
 */
export function articleZoom(precision: string, lng: number, lat: number): number {
  const zoom =
    precision in ARTICLE_ZOOM
      ? ARTICLE_ZOOM[precision as keyof typeof ARTICLE_ZOOM]
      : ARTICLE_ZOOM.state;
  const [west, south, east, north] = MEXICO_DETAIL_BBOX;
  const inMexico = lng >= west && lng <= east && lat >= south && lat <= north;
  return inMexico ? zoom : Math.min(zoom, WORLD_DETAIL_MAX_ZOOM);
}

/** Ancho de la ficha: el preferido, o lo que quepa en pantallas más angostas. */
export function calloutWidth(screen: ScreenSize): number {
  return Math.min(CALLOUT_WIDTH, Math.max(0, screen.width - 2 * CALLOUT_SIDE_MARGIN));
}

export type Bbox = [west: number, south: number, east: number, north: number];

export interface GlobeCamera {
  /** Punto que queda en el centro de la pantalla (no el de la región). */
  center: [lng: number, lat: number];
  zoom: number;
}

// Tamaño del mundo en píxeles a zoom 0 (teselas de 512 px en MapLibre).
const TILE_SIZE = 512;
// Puntos por borde del rectángulo: los bordes de latitud se curvan en el globo
// y con las esquinas solas se cortaría la región.
const EDGE_SAMPLES = 16;
// Zoom mínimo al encuadrar: el globo completo se ve a 1.2 en una laptop.
export const MIN_FRAME_ZOOM = 1.2;
// Vueltas de ajuste: al alejarse, la cámara se corre un poco y la región se ve
// de otro ángulo. Con 8 vueltas y 2 % de aire Canadá y Rusia ya caben (pruebas).
const FRAME_ITERATIONS = 8;
const FRAME_SHRINK_MARGIN = 0.98;
const DEGREES = Math.PI / 180;

/** Vista ortográfica de un punto desde `center`, en una esfera de radio 1. */
function orthographic(lng: number, lat: number, center: [number, number]): [number, number] {
  const [lng0, lat0] = center;
  const dLng = (lng - lng0) * DEGREES;
  const phi = lat * DEGREES;
  const phi0 = lat0 * DEGREES;
  const x = Math.cos(phi) * Math.sin(dLng);
  const y = Math.cos(phi0) * Math.sin(phi) - Math.sin(phi0) * Math.cos(phi) * Math.cos(dLng);
  const facing =
    Math.sin(phi0) * Math.sin(phi) + Math.cos(phi0) * Math.cos(phi) * Math.cos(dLng) >= 0;
  if (facing) return [x, y];
  // Del otro lado del globo: se cuenta en el borde visible, en su dirección.
  const length = Math.hypot(x, y) || 1;
  return [x / length, y / length];
}

/** Inversa de `orthographic`: el punto del globo que se ve en (x, y). */
function fromOrthographic(x: number, y: number, center: [number, number]): [number, number] {
  const rho = Math.hypot(x, y);
  if (rho < 1e-12) return center;
  const c = Math.asin(Math.min(1, rho));
  const phi0 = center[1] * DEGREES;
  const lat = Math.asin(Math.cos(c) * Math.sin(phi0) + (y * Math.sin(c) * Math.cos(phi0)) / rho);
  const lng =
    center[0] * DEGREES +
    Math.atan2(
      x * Math.sin(c),
      rho * Math.cos(phi0) * Math.cos(c) - y * Math.sin(phi0) * Math.sin(c),
    );
  return [normalizeLng(lng / DEGREES), lat / DEGREES];
}

function normalizeLng(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

/** Puntos de los cuatro bordes del rectángulo (el este puede pasar de 180). */
function edgePoints([west, south, east, north]: Bbox): [number, number][] {
  const eastUnwrapped = east < west ? east + 360 : east;
  const points: [number, number][] = [];
  for (let i = 0; i <= EDGE_SAMPLES; i += 1) {
    const t = i / EDGE_SAMPLES;
    const lng = west + (eastUnwrapped - west) * t;
    const lat = south + (north - south) * t;
    points.push([lng, south], [lng, north], [west, lat], [eastUnwrapped, lat]);
  }
  return points;
}

/** Extensión de los puntos vistos desde `center`: mínimo y máximo en x y en y. */
function extent(points: [number, number][], center: [number, number]) {
  const projected = points.map(([lng, lat]) => orthographic(lng, lat, center));
  const xs = projected.map(([x]) => x);
  const ys = projected.map(([, y]) => y);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };
}

/**
 * Puntos del globo a `distance` grados del centro, en `count` direcciones
 * parejas (la primera hacia el norte, luego en el sentido del reloj).
 *
 * Sirve para encontrar el borde del globo en pantalla: con la cámara inclinada
 * y en perspectiva ya no está a 90° del centro, así que se proyectan varios
 * anillos y se queda el más lejano de cada dirección.
 *
 * @param center Centro de la cámara `[lng, lat]`.
 * @param distance Distancia en grados sobre la esfera (0 a 180).
 * @param count Cuántos puntos.
 * @returns Los puntos `[lng, lat]`.
 */
export function ringAround(
  center: [number, number],
  distance: number,
  count: number,
): [number, number][] {
  const phi1 = center[1] * DEGREES;
  const delta = distance * DEGREES;
  return Array.from({ length: count }, (_, i) => {
    const theta = (2 * Math.PI * i) / count;
    const phi2 = Math.asin(
      Math.sin(phi1) * Math.cos(delta) + Math.cos(phi1) * Math.sin(delta) * Math.cos(theta),
    );
    const lambda = Math.atan2(
      Math.sin(theta) * Math.sin(delta) * Math.cos(phi1),
      Math.cos(delta) - Math.sin(phi1) * Math.sin(phi2),
    );
    return [normalizeLng(center[0] + lambda / DEGREES), phi2 / DEGREES];
  });
}

/** Dónde se ve el globo en pantalla: centro y radio de su silueta, en píxeles. */
export interface GlobeOutline {
  x: number;
  y: number;
  radius: number;
}

// Búsqueda del borde: 16 direcciones y anillos de 60° a 90° del centro cada 2°
// (con la cámara inclinada el borde visible queda antes de los 90°). Son ~250
// proyecciones por cuadro: medido, no se nota.
const LIMB_DIRECTIONS = 16;
const LIMB_FROM_DEG = 60;
const LIMB_TO_DEG = 90;
const LIMB_STEP_DEG = 2;

/**
 * Dónde se ve el globo en pantalla: centro y radio de su silueta.
 *
 * MapLibre no lo expone. Se proyectan anillos de puntos cada vez más lejos del
 * centro y, en cada dirección, se queda el más lejano (ese es el borde). Lo
 * usan la aureola del globo (ExploreGlobe) y los letreros de la esfera de
 * «Todo el mundo» (ScanOverlay, ADR-0116).
 *
 * @param project Convierte `[lng, lat]` en píxeles (`map.project`).
 * @param center Centro de la cámara `[lng, lat]` (`map.getCenter()`).
 * @returns Centro y radio de la silueta en pantalla.
 *
 * @example globeOutline((p) => map.project(p), [-35, 20]) // { x: 640, y: 380, radius: 330 }
 */
export function globeOutline(
  project: (lngLat: [number, number]) => { x: number; y: number },
  center: [number, number],
): GlobeOutline {
  const origin = project(center);
  const edge = Array.from({ length: LIMB_DIRECTIONS }, () => ({ d: 0, x: origin.x, y: origin.y }));
  for (let distance = LIMB_FROM_DEG; distance <= LIMB_TO_DEG; distance += LIMB_STEP_DEG) {
    ringAround(center, distance, LIMB_DIRECTIONS).forEach((point, i) => {
      const p = project(point);
      const d = Math.hypot(p.x - origin.x, p.y - origin.y);
      const best = edge[i];
      if (best && Number.isFinite(d) && d > best.d) edge[i] = { d, x: p.x, y: p.y };
    });
  }
  const x = edge.reduce((sum, p) => sum + p.x, 0) / edge.length;
  const y = edge.reduce((sum, p) => sum + p.y, 0) / edge.length;
  const radius = edge.reduce((sum, p) => sum + Math.hypot(p.x - x, p.y - y), 0) / edge.length;
  return { x, y, radius };
}

/**
 * Cuánto se ven la aureola y el brillo del Sol alrededor del globo: completos
 * con el globo entero en pantalla y se apagan al acercarse (ya no hay borde).
 *
 * @param zoom Zoom de MapLibre.
 * @returns De 0 (no se ven) a 1.
 */
export function auraOpacity(zoom: number): number {
  if (zoom <= AURA_FULL_ZOOM) return 1;
  if (zoom >= AURA_GONE_ZOOM) return 0;
  return (AURA_GONE_ZOOM - zoom) / (AURA_GONE_ZOOM - AURA_FULL_ZOOM);
}
// La aureola se ve completa hasta zoom 3 (el globo cabe) y se apaga en 4.5.
export const AURA_FULL_ZOOM = 3;
export const AURA_GONE_ZOOM = 4.5;

function radiusAt(zoom: number, lat: number): number {
  return (TILE_SIZE * 2 ** zoom) / (2 * Math.PI * Math.cos(lat * DEGREES));
}

/** Radio máximo para que una extensión (en radios) quepa en `room` píxeles. */
function radiusToFit(room: number, reach: number): number {
  return reach > 1e-9 ? Math.max(1, room) / reach : Number.POSITIVE_INFINITY;
}

/**
 * Cámara que encuadra un rectángulo en el globo, dentro del espacio libre.
 *
 * `cameraForBounds` de MapLibre encuadra como si el mapa fuera plano
 * (Mercator), donde los polos se estiran sin fin: Canadá (hasta 83° N)
 * quedaba centrado en el Ártico y alejado. Aquí se mide la región como se ve
 * en la esfera desde el punto que quedará al centro de la pantalla. En el
 * globo de MapLibre el radio en píxeles es `512·2^zoom / (2π·cos(latitud del
 * centro))` (medido en Explorar el 20/10/2026). La vista real tiene perspectiva
 * y los bordes se ven más chicos que en la ortográfica, así que siempre cabe.
 *
 * El espacio libre no está centrado (el panel tapa la izquierda): en lugar de
 * desplazar la imagen, se mueve la cámara para que la región quede al centro de
 * ese espacio. Desplazar la imagen hacía ver la región desde otro ángulo y
 * Canadá o Rusia se salían unos 30 px.
 *
 * @param bbox Rectángulo [oeste, sur, este, norte]; si el este es menor que el
 *   oeste, cruza el meridiano 180. Un punto (oeste = este) se acerca al zoom máximo.
 * @param screen Ancho y alto del mapa en píxeles.
 * @param padding Márgenes que tapan los paneles (`flyPadding`).
 * @param maxZoom Zoom máximo para el nivel de la región.
 * @returns Centro de la pantalla y zoom para `flyTo`.
 *
 * @example
 *   globeCamera([-105.7, 18.9, -101.5, 22.75], { width: 1920, height: 879 }, padding, 7)
 *   // zoom ≈ 6.9, como cameraForBounds en una región chica
 */
export function globeCamera(
  bbox: Bbox,
  screen: ScreenSize,
  padding: FlyPadding,
  maxZoom: number,
): GlobeCamera {
  const [west, south, east, north] = bbox;
  const eastUnwrapped = east < west ? east + 360 : east;
  const points = edgePoints(bbox);
  // Centro del espacio libre, en píxeles desde el centro de la pantalla.
  const freeX = (padding.left - padding.right) / 2;
  const freeY = (padding.top - padding.bottom) / 2;
  const halfWidth = screen.width / 2;
  const halfHeight = screen.height / 2;
  // 1. Centro de la región tal como se ve (los bordes de latitud alta se
  //    curvan hacia el polo, así que no es el centro del rectángulo).
  let region: [number, number] = [normalizeLng((west + eastUnwrapped) / 2), (south + north) / 2];
  const first = extent(points, region);
  region = fromOrthographic((first.minX + first.maxX) / 2, (first.minY + first.maxY) / 2, region);
  // 2. Radio para que quepa en el espacio libre, vista desde su centro.
  const box = extent(points, region);
  const clampRadius = (value: number, lat: number) =>
    Math.min(radiusAt(maxZoom, lat), Math.max(radiusAt(MIN_FRAME_ZOOM, lat), value));
  let radius = clampRadius(
    Math.min(
      radiusToFit((screen.width - padding.left - padding.right) / 2, Math.max(-box.minX, box.maxX)),
      radiusToFit(
        (screen.height - padding.top - padding.bottom) / 2,
        Math.max(-box.minY, box.maxY),
      ),
    ),
    region[1],
  );
  // 3. La cámara se corre para que la región quede en el centro del espacio
  //    libre. Vista desde ahí, la región se ve de otro ángulo y puede crecer
  //    un poco: si algún borde se sale, solo se aleja (nunca va y viene).
  let center = fromOrthographic(-freeX / radius, freeY / radius, region);
  for (let i = 0; i < FRAME_ITERATIONS; i += 1) {
    const seen = extent(points, center);
    const wanted = Math.min(
      radiusToFit(halfWidth - padding.right, seen.maxX),
      radiusToFit(halfWidth - padding.left, -seen.minX),
      radiusToFit(halfHeight - padding.top, seen.maxY),
      radiusToFit(halfHeight - padding.bottom, -seen.minY),
    );
    if (wanted >= radius) break;
    radius = clampRadius(wanted * FRAME_SHRINK_MARGIN, center[1]);
    center = fromOrthographic(-freeX / radius, freeY / radius, region);
  }
  const zoom = Math.log2((radius * 2 * Math.PI * Math.cos(center[1] * DEGREES)) / TILE_SIZE);
  return { center, zoom: Math.min(maxZoom, Math.max(MIN_FRAME_ZOOM, zoom)) };
}

// La cúpula del barrido se ve con la cámara inclinada 60°: la mitad de la zona
// más cercana (el sur) se agranda, pero la lejana se aplana más: inclinada,
// México ocupa ~57 % del ancho y la mitad del alto libre (medido en el globo,
// 1280×720, 16/12/2026). Este poco de aire es para la altura de la cúpula.
export const DOME_TILT_ZOOM_OUT = 0.2;

/**
 * Cámara del barrido: encuadra la zona buscada en el espacio que dejan libre
 * el encabezado, la consola y los paneles, ya con el alejamiento para la
 * inclinación.
 *
 * Antes se usaba `cameraForBounds` de MapLibre con márgenes propios, pero
 * MapLibre les suma los del mapa (encabezado y consola): con la consola del
 * barrido no quedaba alto libre, el zoom salía mínimo y el mundo se alejaba
 * hasta verse diminuto (Benji, 16/12/2026: «el mundo se aleja y se ve
 * horrible… se debería acercar y enfocar en el área»).
 *
 * @param bbox Zona buscada [oeste, sur, este, norte].
 * @param screen Ancho y alto del mapa en píxeles.
 * @param insets Lo que tapan el encabezado, la consola y los paneles.
 * @param maxZoom Zoom máximo (zonas chicas, como un municipio).
 * @returns Centro (para usar con `insets` como `padding`) y zoom.
 * @example domeCamera(MEXICO, { width: 1920, height: 870 }, { top: 100, bottom: 265, left: 0, right: 0 }, 7)
 *   // zoom ≈ 3.6: México llena el espacio libre
 */
export function domeCamera(
  bbox: Bbox,
  screen: ScreenSize,
  insets: FlyPadding,
  maxZoom: number,
): GlobeCamera {
  const free = {
    width: Math.max(0, screen.width - insets.left - insets.right),
    height: Math.max(0, screen.height - insets.top - insets.bottom),
  };
  const camera = globeCamera(bbox, free, flyPadding(free, false, true), maxZoom);
  return {
    center: camera.center,
    zoom: Math.max(MIN_FRAME_ZOOM, camera.zoom - DOME_TILT_ZOOM_OUT),
  };
}

/**
 * Zoom del globo al abrir o cerrar los paneles de los lados.
 *
 * Al quedar libre (sin paneles), la vista de globo se acerca
 * `GLOBE_EXPAND_ZOOM`; al volver un panel, se aleja lo mismo. `expanded`
 * recuerda si ya se acercó, para que abrir y cerrar varias veces no acumule.
 *
 * @param zoom Zoom actual.
 * @param open Si queda algún panel a un lado.
 * @param expanded Si el globo está acercado por no tener paneles.
 * @example frameZoom(1.8, false, false) // { zoom: 1.98, expanded: true }
 */
export function frameZoom(
  zoom: number,
  open: boolean,
  expanded: boolean,
): { zoom: number; expanded: boolean } {
  if (zoom >= GLOBE_FRAME_MAX_ZOOM) return { zoom, expanded: false };
  if (!open && !expanded) return { zoom: zoom + GLOBE_EXPAND_ZOOM, expanded: true };
  if (open && expanded) return { zoom: zoom - GLOBE_EXPAND_ZOOM, expanded: false };
  return { zoom, expanded };
}

/**
 * Diámetro del globo en la vista general del Centro de mando, en píxeles.
 *
 * En pantalla ancha, `GLOBE_FILL_SHARE` veces el alto libre (o vez y media el
 * ancho, si es más angosto), como el localizador. De pie, `GLOBE_PORTRAIT_
 * WIDTH_SHARE` veces el ancho, para que en el celular se vea redondo. Entre
 * una proporción y otra, los dos tamaños se mezclan parejo.
 *
 * @param free Ancho y alto libres (sin encabezado, consola ni paneles).
 * @returns El diámetro; 0 si no hay espacio.
 * @example overviewDiameter({ width: 1280, height: 500 }) // 1300
 * @example overviewDiameter({ width: 375, height: 712 }) // 450
 */
export function overviewDiameter(free: ScreenSize): number {
  if (free.width <= 0 || free.height <= 0) return 0;
  const aspect = free.width / free.height;
  const t = Math.min(
    1,
    Math.max(
      0,
      (aspect - GLOBE_PORTRAIT_ASPECT) / (GLOBE_LANDSCAPE_ASPECT - GLOBE_PORTRAIT_ASPECT),
    ),
  );
  // El tamaño de pie y el de pantalla ancha, y en medio una mezcla pareja.
  const portrait = free.width * GLOBE_PORTRAIT_WIDTH_SHARE;
  const landscape = Math.min(free.height, free.width * GLOBE_WIDTH_ALLOWANCE) * GLOBE_FILL_SHARE;
  return portrait + (landscape - portrait) * t;
}

/**
 * Zoom de la vista general del Centro de mando: el globo mide
 * `overviewDiameter` del espacio libre.
 *
 * Se calcula con el tamaño de la pantalla y no con el zoom de ahora, así
 * sirve igual para la entrada desde el espacio, para reencuadrar al abrir el
 * expediente y para volver de una ciudad a la vista general. MapLibre agranda
 * el globo por 1 / cos(lat) lejos del ecuador; por eso se pide la latitud.
 *
 * @param free Ancho y alto libres (sin encabezado, consola ni paneles).
 * @param lat Latitud del centro de la cámara.
 * @returns Zoom entre `OVERVIEW_MIN_ZOOM` y `OVERVIEW_MAX_ZOOM`.
 * @example overviewZoom({ width: 1280, height: 500 }, 20) // ≈ 2.9
 */
export function overviewZoom(free: ScreenSize, lat: number): number {
  const radius = overviewDiameter(free) / 2;
  const zoom = Math.log2((radius * 2 * Math.PI * Math.cos(lat * DEGREES)) / TILE_SIZE);
  if (!Number.isFinite(zoom)) return OVERVIEW_MIN_ZOOM;
  return Math.min(OVERVIEW_MAX_ZOOM, Math.max(OVERVIEW_MIN_ZOOM, zoom));
}

// Desde este zoom ya se ve un país de cerca (el mismo MAX_SPIN_ZOOM de
// map/spin.ts): si la persona llegó aquí con la rueda, abrir el expediente o
// cambiar la consola no la regresa a la vista general.
export const OVERVIEW_CLOSE_ZOOM = 4;

/**
 * Zoom al reencuadrar la vista general cuando cambia el espacio libre.
 *
 * Antes lo cuidaba `fitZoom` con su tope de 3; con el globo del tamaño del
 * localizador la vista general ya llega a 3.4, así que el tope sube a
 * `OVERVIEW_CLOSE_ZOOM`.
 *
 * @param current Zoom de la cámara ahora.
 * @param target Zoom de la vista general en el espacio nuevo (`overviewZoom`).
 * @returns `target`, salvo que la persona esté de cerca: entonces `current`.
 * @example overviewRefitZoom(3.1, 3.3) // 3.3
 * @example overviewRefitZoom(9, 3.3) // 9
 */
export function overviewRefitZoom(current: number, target: number): number {
  return current >= OVERVIEW_CLOSE_ZOOM ? current : target;
}

// Vista general del Centro de mando: de la consola de abajo solo se reserva
// esta parte de su alto. El globo crece y su orilla pasa por detrás del vidrio
// de la consola (Benji: «aunque tape un poquito el panel de abajo, que tenga
// un zoom mayor para dar más presencia», 27/10/2026). Al volar a una región o
// a una nota se usa el margen completo, para que nada quede tapado.
export const GLOBE_DOCK_OVERLAP = 0.35;

/**
 * Márgenes de la cámara en la vista general: los mismos, salvo el de abajo,
 * que se reduce a `GLOBE_DOCK_OVERLAP` del alto de la consola.
 *
 * @example overviewPadding({ left: 0, right: 0, top: 72, bottom: 200 }) // bottom 70
 */
export function overviewPadding<T extends { bottom: number }>(insets: T): T {
  return { ...insets, bottom: Math.round(insets.bottom * GLOBE_DOCK_OVERLAP) };
}
