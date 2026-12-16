/**
 * Las notas de una búsqueda sobre el globo (especificación §14.2 "Resultados en
 * el mapa"; ADR-0017):
 *
 * - mapa de calor al alejarse;
 * - grupos de puntos (clusters) con su número;
 * - cada nota como un punto con brillo, del color de su concepto, que aparece
 *   en cascada y late al elegirla;
 * - las ubicadas solo por estado o país se dibujan con un **anillo punteado**
 *   en el centro de la región, para no hacer creer que pasaron ahí exactamente.
 *
 * Funciones puras (sin mapa ni DOM): datos GeoJSON y estilos de las capas.
 */
import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';

import type { Article } from '../services/searches';

export const NEWS_SOURCE = 'news';
// Imagen del anillo punteado (se crea al cargar el mapa).
export const DASHED_RING_IMAGE = 'news-ring-dashed';
// Color por defecto de una nota sin concepto relevante.
export const NEWS_DEFAULT_COLOR = '#38BDF8';
// Grupos: se juntan puntos a menos de 42 px y se separan desde el zoom 9.
export const CLUSTER_RADIUS_PX = 42;
export const CLUSTER_MAX_ZOOM = 9;
// El mapa de calor se ve de lejos y se apaga al acercarse, donde ya se
// distinguen los puntos.
export const HEAT_MAX_ZOOM = 6;

/** Propiedades de cada punto (lo que leen las capas y el clic). */
export interface NewsPointProps {
  id: number;
  color: string;
  coarse: boolean;
  inRegion: 'true' | 'false' | 'none';
}

export interface NewsFeatureCollection {
  type: 'FeatureCollection';
  features: {
    type: 'Feature';
    id: number;
    geometry: { type: 'Point'; coordinates: [number, number] };
    properties: NewsPointProps;
  }[];
}

/**
 * Puntos GeoJSON de las notas con ubicación (las demás van a "Sin ubicación").
 *
 * @param articles Notas de la búsqueda.
 * @param colors Color de cada concepto.
 */
export function newsFeatures(
  articles: readonly Article[],
  colors: ReadonlyMap<number, string>,
): NewsFeatureCollection {
  const features: NewsFeatureCollection['features'] = [];
  for (const article of articles) {
    const location = article.primary_location;
    const lon = location?.lon ?? null;
    const lat = location?.lat ?? null;
    if (location === null || lon === null || lat === null) continue;
    const firstRelevant = article.concepts.find((c) => c.is_relevant);
    features.push({
      type: 'Feature',
      id: article.article_id,
      geometry: { type: 'Point', coordinates: [lon, lat] },
      properties: {
        id: article.article_id,
        // El color de su categoría (el delito), como en la lista y la
        // cronología; sin categoría, el de su concepto (28/10/2026).
        color:
          article.category?.color ??
          (firstRelevant === undefined ? undefined : colors.get(firstRelevant.concept_id)) ??
          NEWS_DEFAULT_COLOR,
        coarse: location.precision === 'country' || location.precision === 'state',
        inRegion: article.in_region === null ? 'none' : article.in_region ? 'true' : 'false',
      },
    });
  }
  return { type: 'FeatureCollection', features };
}

const UNCLUSTERED: ExpressionSpecification = ['!', ['has', 'point_count']];
const PRECISE: ExpressionSpecification = ['all', UNCLUSTERED, ['!', ['get', 'coarse']]];
const COARSE: ExpressionSpecification = ['all', UNCLUSTERED, ['get', 'coarse']];
// Aparición en cascada: el punto se enciende cuando su estado "shown" es true.
const SHOWN: ExpressionSpecification = ['boolean', ['feature-state', 'shown'], false];
const HOVER: ExpressionSpecification = ['boolean', ['feature-state', 'hover'], false];

/** Filtro de la capa de latido: solo la nota elegida. */
export function selectedFilter(articleId: number | null): ExpressionSpecification {
  return ['all', UNCLUSTERED, ['==', ['get', 'id'], articleId ?? -1]];
}

/** Capas de las notas, de abajo arriba. */
export function newsLayers(): LayerSpecification[] {
  return [
    {
      id: 'news-heat',
      type: 'heatmap',
      source: NEWS_SOURCE,
      maxzoom: HEAT_MAX_ZOOM,
      paint: {
        'heatmap-weight': ['coalesce', ['get', 'point_count'], 1],
        'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 0, 0.6, HEAT_MAX_ZOOM, 1.4],
        'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 0, 14, HEAT_MAX_ZOOM, 36],
        'heatmap-opacity': ['interpolate', ['linear'], ['zoom'], 3, 0.75, HEAT_MAX_ZOOM, 0],
        // Del azul frío al ámbar: se lee sobre la Tierra de noche.
        'heatmap-color': [
          'interpolate',
          ['linear'],
          ['heatmap-density'],
          0,
          'rgba(14,165,233,0)',
          0.3,
          'rgba(56,189,248,0.55)',
          0.6,
          'rgba(250,204,21,0.75)',
          1,
          'rgba(251,113,133,0.9)',
        ],
      },
    },
    {
      id: 'news-cluster',
      type: 'circle',
      source: NEWS_SOURCE,
      filter: ['has', 'point_count'],
      paint: {
        'circle-color': 'rgba(56,189,248,0.25)',
        'circle-stroke-color': 'rgba(186,230,253,0.9)',
        'circle-stroke-width': 1.5,
        'circle-radius': ['step', ['get', 'point_count'], 14, 5, 18, 20, 24],
        'circle-blur': 0.15,
      },
    },
    {
      id: 'news-cluster-count',
      type: 'symbol',
      source: NEWS_SOURCE,
      filter: ['has', 'point_count'],
      layout: {
        'text-field': ['get', 'point_count_abbreviated'],
        'text-font': ['Noto Sans Medium'],
        'text-size': 12,
      },
      paint: { 'text-color': '#E0F2FE' },
    },
    {
      // Halo de luz alrededor de cada punto preciso.
      id: 'news-glow',
      type: 'circle',
      source: NEWS_SOURCE,
      filter: PRECISE,
      paint: {
        'circle-color': ['get', 'color'],
        'circle-radius': ['case', HOVER, 18, 13],
        'circle-blur': 1,
        'circle-opacity': ['case', SHOWN, 0.55, 0],
        'circle-opacity-transition': { duration: 450 },
        'circle-radius-transition': { duration: 150 },
      },
    },
    {
      id: 'news-point',
      type: 'circle',
      source: NEWS_SOURCE,
      filter: PRECISE,
      paint: {
        'circle-color': ['get', 'color'],
        'circle-radius': ['case', HOVER, 6.5, 5],
        'circle-stroke-color': '#F8FAFC',
        'circle-stroke-width': 1.2,
        'circle-opacity': ['case', SHOWN, 1, 0],
        'circle-stroke-opacity': ['case', SHOWN, 0.9, 0],
        'circle-opacity-transition': { duration: 450 },
        'circle-radius-transition': { duration: 150 },
      },
    },
    {
      // Ubicadas solo por estado o país: anillo punteado (§14.2).
      id: 'news-coarse',
      type: 'symbol',
      source: NEWS_SOURCE,
      filter: COARSE,
      layout: {
        'icon-image': DASHED_RING_IMAGE,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
      paint: {
        'icon-opacity': ['case', SHOWN, 0.95, 0],
        'icon-opacity-transition': { duration: 450 },
      },
    },
    {
      // Latido de la nota elegida (radio y opacidad se animan cuadro a cuadro).
      id: 'news-pulse',
      type: 'circle',
      source: NEWS_SOURCE,
      filter: selectedFilter(null),
      paint: {
        'circle-color': 'rgba(0,0,0,0)',
        'circle-stroke-color': '#F8FAFC',
        'circle-stroke-width': 2,
        'circle-radius': 8,
        'circle-stroke-opacity': 1,
      },
    },
  ];
}

// El latido crece de 8 a 30 px y se desvanece.
export const PULSE_MIN_RADIUS = 8;
export const PULSE_MAX_RADIUS = 30;

/** Radio y opacidad del latido en una fase (0 a 1). */
export function pulseStyle(phase: number): { radius: number; opacity: number } {
  return {
    radius: PULSE_MIN_RADIUS + (PULSE_MAX_RADIUS - PULSE_MIN_RADIUS) * phase,
    opacity: 1 - phase,
  };
}

/**
 * Dice si un punto está del lado visible del globo (para ocultar su ficha).
 *
 * @param center Centro de la vista.
 * @param point Punto.
 * @param margin Grados antes del borde en que ya se oculta.
 */
export function isOnVisibleSide(
  center: { lng: number; lat: number },
  point: { lng: number; lat: number },
  margin = 8,
): boolean {
  const toRad = Math.PI / 180;
  const cos =
    Math.sin(center.lat * toRad) * Math.sin(point.lat * toRad) +
    Math.cos(center.lat * toRad) *
      Math.cos(point.lat * toRad) *
      Math.cos((point.lng - center.lng) * toRad);
  return Math.acos(Math.min(1, Math.max(-1, cos))) / toRad < 90 - margin;
}

/**
 * Píxeles RGBA de un anillo punteado (para `map.addImage`).
 *
 * @param size Lado de la imagen en píxeles.
 * @param dashes Cuántos trazos tiene el anillo.
 */
export function dashedRingPixels(size = 44, dashes = 12): Uint8Array {
  const pixels = new Uint8Array(size * size * 4);
  const center = (size - 1) / 2;
  const outer = size / 2 - 2;
  const inner = outer - 3;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - center;
      const dy = y - center;
      const distance = Math.hypot(dx, dy);
      if (distance < inner || distance > outer) continue;
      const angle = (Math.atan2(dy, dx) + Math.PI) / (2 * Math.PI);
      // Mitad de cada trazo encendida, mitad apagada.
      if (Math.floor(angle * dashes * 2) % 2 === 1) continue;
      const offset = (y * size + x) * 4;
      pixels.set([226, 232, 240, 235], offset);
    }
  }
  return pixels;
}

// Ficha de una nota: arriba a la derecha del punto, unida por una línea guía.
export const CALLOUT_GAP_X = 46;
export const CALLOUT_RISE_Y = 36;
// Distancia mínima de la ficha a los bordes del mapa.
export const CALLOUT_MARGIN = 12;
// La línea llega al borde de la ficha, no a su esquina.
const CALLOUT_LINE_INSET = 16;

/**
 * Hasta dónde se puede arrastrar la ficha y qué tan alta puede ser.
 *
 * En el Centro de mando el encabezado ya no es una franja: solo el logo y el
 * botón de la cuenta flotan arriba. La ficha arrastrada se quedaba debajo de
 * donde estaba la franja y, si era larga, se cortaba abajo sin dejar ver
 * «Agregar al caso» (Benji, 16/12/2026: «ya no me está dejando subirlo más»).
 *
 * @param viewport Alto del mapa y lo que tapa el encabezado (`top`).
 * @param overHeader Si la ficha puede subir hasta la orilla (Centro de mando).
 * @returns `minTop`: lo más arriba que llega; `maxHeight`: su alto máximo (con
 *   más contenido, se desplaza por dentro).
 * @example calloutLimits({ height: 870, top: 100 }, true) // { minTop: 12, maxHeight: 846 }
 */
export function calloutLimits(
  viewport: { height: number; top?: number },
  overHeader: boolean,
): { minTop: number; maxHeight: number } {
  const minTop = (overHeader ? 0 : (viewport.top ?? 0)) + CALLOUT_MARGIN;
  return { minTop, maxHeight: Math.max(0, viewport.height - minTop - CALLOUT_MARGIN) };
}

export interface CalloutPlacement {
  left: number;
  top: number;
  lineX: number;
  lineY: number;
}

/**
 * Dónde dibujar la ficha para que nunca se salga del mapa.
 *
 * Prefiere arriba a la derecha del punto; si no cabe arriba, la baja; si no
 * cabe a la derecha, la pasa a la izquierda. Si no cabe a ningún lado (celular),
 * va encima del punto, centrada, y la línea baja recta hasta él.
 *
 * @param point Punto de la nota en pantalla.
 * @param card Ancho y alto de la ficha.
 * @param viewport Ancho y alto del mapa, y `top`: lo que tapa el encabezado
 *   arriba (el mapa se dibuja también detrás de él). La ficha nunca sube ahí:
 *   chocaba con Casos, Conceptos, Historial… (Benji, 27/10/2026).
 */
export function calloutPlacement(
  point: { x: number; y: number },
  card: { width: number; height: number },
  viewport: { width: number; height: number; top?: number },
): CalloutPlacement {
  const minTop = (viewport.top ?? 0) + CALLOUT_MARGIN;
  const preferredTop = point.y - CALLOUT_RISE_Y - card.height;
  const maxTop = Math.max(minTop, viewport.height - card.height - CALLOUT_MARGIN);
  const top = Math.min(maxTop, Math.max(minTop, preferredTop));
  const fitsRight = point.x + CALLOUT_GAP_X + card.width <= viewport.width - CALLOUT_MARGIN;
  const fitsLeft = point.x - CALLOUT_GAP_X - card.width >= CALLOUT_MARGIN;
  if (!fitsRight && !fitsLeft) {
    const maxLeft = Math.max(CALLOUT_MARGIN, viewport.width - card.width - CALLOUT_MARGIN);
    const left = Math.min(maxLeft, Math.max(CALLOUT_MARGIN, point.x - card.width / 2));
    const lineX = Math.min(
      left + card.width - CALLOUT_LINE_INSET,
      Math.max(left + CALLOUT_LINE_INSET, point.x),
    );
    return { left, top, lineX, lineY: top + card.height };
  }
  const left = fitsRight ? point.x + CALLOUT_GAP_X : point.x - CALLOUT_GAP_X - card.width;
  const lineY = Math.min(
    top + card.height - CALLOUT_LINE_INSET,
    Math.max(top + CALLOUT_LINE_INSET, point.y - CALLOUT_RISE_Y),
  );
  return { left, top, lineX: fitsRight ? left : left + card.width, lineY };
}

/**
 * Pasa los puntos de noticias del estilo anterior al nuevo al cambiar de día a
 * noche (`map.setStyle(..., { diff: true, transformStyle })`).
 *
 * El estilo nuevo trae el mapa de calles con otra variante de colores, pero no
 * sabe de las noticias: el globo las agrega después de cargar. Sin esto, el
 * cambio las borraría junto con el filtro del punto elegido.
 *
 * @param previous Estilo actual (serializado por MapLibre), si hay.
 * @param next Estilo nuevo de `buildMapStyle`.
 * @returns El estilo nuevo con la fuente y las capas de noticias al final.
 */
export function keepNewsLayers(
  previous: StyleSpecification | undefined,
  next: StyleSpecification,
): StyleSpecification {
  const news = previous?.sources[NEWS_SOURCE];
  if (!previous || !news) return next;
  return {
    ...next,
    sources: { ...next.sources, [NEWS_SOURCE]: news },
    layers: [
      ...next.layers,
      ...previous.layers.filter((layer) => 'source' in layer && layer.source === NEWS_SOURCE),
    ],
  };
}

// Máximo de notas en la lista de un grupo: más ya no se leen; se pide acercar.
export const STACK_LIMIT = 50;

/**
 * Notas distintas entre las figuras bajo un clic (sin contar grupos).
 *
 * Cuando varias notas comparten el mismo punto (todas las ubicadas solo por
 * estado caen en su centro), se dibujan encimadas y el clic las alcanza todas.
 *
 * @param features Figuras de `queryRenderedFeatures` o de `getClusterLeaves`.
 * @returns Ids de nota en el orden recibido, sin repetir.
 */
export function stackedIds(
  features: readonly { properties?: Record<string, unknown> | null }[],
): number[] {
  const ids: number[] = [];
  for (const feature of features) {
    const props = feature.properties ?? {};
    if (props.cluster) continue;
    const id = Number(props.id);
    if (Number.isFinite(id) && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

// Decimales al comparar lugares: 5 son ~1 m, de sobra para decir «el mismo punto».
const SAME_PLACE_DECIMALS = 5;

/**
 * Si todas las notas de un grupo caen en el mismo punto. Por más que se
 * acerque el mapa no se separan (todas las ubicadas solo por municipio caen en
 * su centro): al tocarlas se acerca y además se abre su lista (Benji,
 * 11/12/2026).
 *
 * @param features Hojas del grupo (`getClusterLeaves`).
 * @returns `true` si hay al menos una y todas comparten coordenadas.
 */
export function samePlace(features: readonly { geometry?: unknown }[]): boolean {
  const places = new Set(
    features.map((f) => {
      const point = pointCoordinates(f.geometry);
      return point ? point.map((v) => v.toFixed(SAME_PLACE_DECIMALS)).join(',') : '?';
    }),
  );
  return places.size === 1 && !places.has('?');
}

/**
 * Coordenadas de una figura del mapa si es un punto (una nota o un grupo).
 *
 * Revisa la forma del dato en lugar de confiar en el tipo de GeoJSON: otra
 * librería puede traer otra versión de esos tipos (pasó con deck.gl, ADR-0102).
 *
 * @param geometry Geometría de la figura (`feature.geometry`).
 * @returns `[lng, lat]`, o `null` si no es un punto.
 */
export function pointCoordinates(geometry: unknown): [number, number] | null {
  if (typeof geometry !== 'object' || geometry === null) return null;
  const { type, coordinates } = geometry as { type?: unknown; coordinates?: unknown };
  if (type !== 'Point' || !Array.isArray(coordinates)) return null;
  const [lng, lat] = coordinates as unknown[];
  return typeof lng === 'number' && typeof lat === 'number' ? [lng, lat] : null;
}

/**
 * Si la nota tiene un punto en el mapa al que se pueda volar. Las que la IA
 * no supo ubicar no lo tienen: su ficha se muestra sin vuelo.
 *
 * @example hasMapPoint(notaSinUbicacion) // false
 */
export function hasMapPoint(article: Pick<Article, 'primary_location'>): boolean {
  const location = article.primary_location;
  return (location?.lon ?? null) !== null && (location?.lat ?? null) !== null;
}
