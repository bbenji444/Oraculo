/**
 * Construye el estilo de MapLibre del globo: mapa base de Protomaps (en
 * español; variante oscura de noche y clara de día) y las capas de INEGI encima.
 *
 * Es una función pura (no toca el DOM ni la red) para poder probarla.
 *
 * Mapa base en dos archivos (ADR-0004, geodata/README.md):
 * - `basemap_world` (mundo hasta zoom 6) se dibuja por debajo de BASEMAP_SWITCH_ZOOM;
 * - `basemap_mexico` (México hasta zoom 14) se dibuja desde ese zoom.
 * Así no se duplican calles ni etiquetas donde los dos archivos se traslapan.
 * Fuera de México, al acercarse, solo quedan los contornos de países: el
 * detalle interno existe solo para México en esta versión (especificación H4).
 */
import { layers as basemapLayers, namedFlavor } from '@protomaps/basemaps';
import type {
  ExpressionSpecification,
  LayerSpecification,
  SourceSpecification,
  StyleSpecification,
} from 'maplibre-gl';

/** Zoom a partir del cual se usa el mapa base detallado de México. */
export const BASEMAP_SWITCH_ZOOM = 7;
// Los polígonos del mapa mundial siguen 2 niveles más debajo del de México.
// MapLibre filtra las capas por el zoom de cada tesela: con la cámara
// inclinada, las teselas lejanas son de un zoom menor y, justo en el cambio,
// quedaba un hueco sin ninguno de los dos mapas (visto el 17/10/2026). Las
// etiquetas no se traslapan para no duplicarse.
export const WORLD_POLYGON_OVERLAP_ZOOMS = 2;

/** Atribución obligatoria (ADR-0008). */
export const ATTRIBUTION_INEGI = '© INEGI · Natural Earth';
/** Crédito de las texturas de la Tierra (ADR-0017). */
export const ATTRIBUTION_NASA = 'Imágenes: NASA Earth Observatory · NASA SVS';

/** Cara de la Tierra: de noche con luces (por defecto) o de día. */
export type EarthMode = 'night' | 'day';

/** Id de la capa de textura de cada cara. */
export const EARTH_LAYER: Record<EarthMode, string> = { night: 'earth-night', day: 'earth-day' };

// La textura de la NASA cubre el globo hasta el zoom 5 y se desvanece hasta el
// 7, donde ya manda el mapa de calles (su resolución, ~2 km/píxel, no da más).
export const EARTH_FADE_START_ZOOM = 5;
export const EARTH_FADE_END_ZOOM = 7;
// Las etiquetas del mapa base aparecen desde aquí: en la vista de globo no
// ensucian la Tierra (como en las imágenes de referencia de Benji).
export const LABELS_MIN_ZOOM = 3.5;
// Fuerza del halo atmosférico de MapLibre (`atmosphere-blend`, 0 a 1): con 1
// el borde del globo se veía demasiado azul (Benji, 26/10/2026) y con 0.6 le
// faltaba un poco; pidió «solo un poquito» más azul, como la Tierra de noche
// de su imagen de referencia (10/11/2026: 0.75) y otra vez «un poquitín más
// azul» con el diseño de Oráculo (17/11/2026).
export const ATMOSPHERE_STRENGTH = 0.85;
export const ATTRIBUTION_OSM =
  '© <a href="https://openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">colaboradores de OpenStreetMap</a> · <a href="https://protomaps.com" target="_blank" rel="noopener noreferrer">Protomaps</a>';

export type RegionLevel = 'country' | 'state' | 'municipality' | 'locality';

/** Fuente de teselas de cada nivel; el nombre de capa interna es el mismo. */
export const SOURCE_BY_LEVEL: Record<RegionLevel, string> = {
  country: 'countries',
  state: 'states',
  municipality: 'municipalities',
  locality: 'localities',
};

/**
 * Capas sobre las que reacciona el cursor, de la más específica a la más
 * general. Las localidades no: sus puntos ya no se ven (solo la elegida) y un
 * clic en uno invisible elegía una localidad sin querer. Se eligen en el
 * buscador de regiones.
 */
export const INTERACTIVE_LAYERS = ['municipalities-fill', 'states-fill', 'countries-fill'];

// Países, estados y municipios en un dorado muy tenue, el mismo del
// localizador (Benji, 02/12/2026: «homologa el color dorado clarito de los
// estados y localidades»). Antes: gris, azul y violeta. Los rellenos (al
// pasar el ratón y al elegir) y los contornos también van con la opacidad del
// localizador, más baja que antes, para que resalten poquito sobre la Tierra.
const REGION_GOLD = '#e3c779';

const COLORS = {
  country: REGION_GOLD,
  state: REGION_GOLD,
  municipality: REGION_GOLD,
  locality: '#fbbf24',
  outline: '#0f172a',
};

/** Expresión: verdadero si la figura está bajo el cursor o seleccionada. */
function stateOn(name: 'hover' | 'selected'): ExpressionSpecification {
  return ['boolean', ['feature-state', name], false];
}

function fillOpacity(hover: number, selected: number): ExpressionSpecification {
  return ['case', stateOn('selected'), selected, stateOn('hover'), hover, 0];
}

function regionLayers(): LayerSpecification[] {
  return [
    {
      id: 'countries-fill',
      type: 'fill',
      source: 'countries',
      'source-layer': 'countries',
      paint: { 'fill-color': COLORS.country, 'fill-opacity': fillOpacity(0.03, 0.05) },
    },
    {
      id: 'countries-line',
      type: 'line',
      source: 'countries',
      'source-layer': 'countries',
      paint: {
        'line-color': COLORS.country,
        // Tenues sobre la textura de la NASA en la vista de globo; más marcadas al
        // acercarse, cuando ya se ve el mapa de calles.
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 1, 0.12, 5, 0.28],
        'line-width': ['interpolate', ['linear'], ['zoom'], 0, 0.4, 6, 1.2],
      },
    },
    {
      id: 'states-fill',
      type: 'fill',
      source: 'states',
      'source-layer': 'states',
      minzoom: 2,
      paint: { 'fill-color': COLORS.state, 'fill-opacity': fillOpacity(0.035, 0.06) },
    },
    {
      id: 'states-line',
      type: 'line',
      source: 'states',
      'source-layer': 'states',
      minzoom: 2,
      paint: {
        'line-color': COLORS.state,
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 2, 0.22, 8, 0.4],
        // El zoom debe ir en el nivel superior de la expresión (regla de
        // MapLibre); la selección se decide dentro de cada parada.
        'line-width': [
          'interpolate',
          ['linear'],
          ['zoom'],
          2,
          ['case', stateOn('selected'), 2.5, 0.6],
          10,
          ['case', stateOn('selected'), 4, 2],
        ],
      },
    },
    {
      id: 'municipalities-fill',
      type: 'fill',
      source: 'municipalities',
      'source-layer': 'municipalities',
      minzoom: 5,
      paint: { 'fill-color': COLORS.municipality, 'fill-opacity': fillOpacity(0.04, 0.07) },
    },
    {
      id: 'municipalities-line',
      type: 'line',
      source: 'municipalities',
      'source-layer': 'municipalities',
      minzoom: 5,
      paint: {
        'line-color': COLORS.municipality,
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 5, 0.12, 9, 0.3],
        'line-width': [
          'interpolate',
          ['linear'],
          ['zoom'],
          5,
          ['case', stateOn('selected'), 2, 0.3],
          14,
          ['case', stateOn('selected'), 3.5, 1.4],
        ],
      },
    },
    {
      id: 'localities-point',
      type: 'circle',
      source: 'localities',
      'source-layer': 'localities',
      minzoom: 10,
      paint: {
        'circle-color': COLORS.locality,
        'circle-radius': [
          'interpolate',
          ['linear'],
          ['zoom'],
          10,
          ['case', stateOn('selected'), 6, stateOn('hover'), 5, 2],
          14,
          ['case', stateOn('selected'), 8, stateOn('hover'), 7, 4.5],
        ],
        'circle-stroke-color': COLORS.outline,
        'circle-stroke-width': 1,
        // Solo la localidad elegida: los puntos amarillos de todas «se
        // confunden con puntos de noticias» (Benji, 16/12/2026).
        'circle-opacity': ['case', stateOn('selected'), 0.9, 0],
        'circle-stroke-opacity': ['case', stateOn('selected'), 0.9, 0],
      },
    },
  ];
}

/** Variante de colores del mapa de calles de Protomaps. */
export type BasemapFlavor = 'light' | 'dark';

/**
 * Variante del mapa de calles que acompaña a cada cara de la Tierra.
 *
 * Al acercarse, la textura de la NASA se funde con el mapa de calles: con la
 * Tierra de día, un mapa oscuro hacía parecer que era de noche (lo notó Benji
 * el 20/10/2026).
 *
 * @param earth Cara de la Tierra visible.
 * @returns `light` de día y `dark` de noche.
 */
export function basemapFlavor(earth: EarthMode): BasemapFlavor {
  return earth === 'day' ? 'light' : 'dark';
}

/** Copia las capas del mapa base apuntando a una fuente y un rango de zoom. */
function basemapFor(
  source: 'basemap_world' | 'basemap_mexico',
  range: { minzoom?: number; maxzoom?: number },
  flavor: BasemapFlavor,
): LayerSpecification[] {
  const all = basemapLayers(source, namedFlavor(flavor), { lang: 'es' });
  return all
    .filter((layer) => layer.type !== 'background')
    .map((layer) => ({
      ...layer,
      id: `${source}-${layer.id}`,
      minzoom: Math.max(layer.minzoom ?? 0, range.minzoom ?? 0),
      maxzoom: Math.min(layer.maxzoom ?? 24, range.maxzoom ?? 24),
    }));
}

// Color del globo mientras llegan las fotos de la NASA: un océano oscuro. El
// fondo del mapa base es el color de la tierra (#cccccc en el claro) y al
// abrir el sistema se veía un disco casi blanco (27/10/2026).
export const LOADING_OCEAN = '#06142a';

/**
 * El fondo del mapa base, pero oscuro como un océano a distancia de globo.
 *
 * A distancia de globo la foto de la NASA tapa el fondo, así que solo se ve
 * mientras carga. Desde EARTH_FADE_START_ZOOM vuelve poco a poco a su color,
 * que de cerca hace de tierra entre las calles.
 *
 * @param layer La capa de fondo del mapa base.
 * @returns La misma capa, con el color que cambia según el zoom.
 */
export function loadingBackground(layer: LayerSpecification): LayerSpecification {
  if (layer.type !== 'background') return { ...layer, id: 'background' };
  const color = layer.paint?.['background-color'];
  if (typeof color !== 'string') return { ...layer, id: 'background' };
  return {
    ...layer,
    id: 'background',
    paint: {
      ...layer.paint,
      'background-color': [
        'interpolate',
        ['linear'],
        ['zoom'],
        EARTH_FADE_START_ZOOM,
        LOADING_OCEAN,
        EARTH_FADE_END_ZOOM,
        color,
      ],
    },
  };
}

function pmtilesSource(origin: string, file: string, attribution: string): SourceSpecification {
  return { type: 'vector', url: `pmtiles://${origin}/tiles/${file}`, attribution };
}

function earthSource(origin: string, mode: EarthMode): SourceSpecification {
  return {
    type: 'raster',
    url: `pmtiles://${origin}/tiles/earth_${mode}.pmtiles`,
    tileSize: 256,
    attribution: ATTRIBUTION_NASA,
  };
}

/**
 * Ajustes de color de cada cara de la Tierra (medidos a ojo en el globo,
 * 26/10/2026). De noche la saturación bajó de 0.25 a 0.08: la foto de la NASA
 * ya trae un tono azul violeta y con 0.25 el mundo se veía «muy azul o muy
 * morado» (Benji). Se deja un poco porque también le gusta.
 */
const EARTH_LOOK: Record<EarthMode, Record<string, number>> = {
  day: { 'raster-saturation': 0.18, 'raster-contrast': 0.12, 'raster-brightness-min': 0.02 },
  night: { 'raster-saturation': 0.08, 'raster-contrast': 0.22, 'raster-brightness-max': 1 },
};

function earthLayer(mode: EarthMode, visible: boolean): LayerSpecification {
  return {
    id: EARTH_LAYER[mode],
    type: 'raster',
    source: `earth_${mode}`,
    maxzoom: EARTH_FADE_END_ZOOM,
    layout: { visibility: visible ? 'visible' : 'none' },
    paint: {
      'raster-opacity': [
        'interpolate',
        ['linear'],
        ['zoom'],
        EARTH_FADE_START_ZOOM,
        1,
        EARTH_FADE_END_ZOOM,
        0,
      ],
      // Interpolación suave entre píxeles: sin escalones al acercarse.
      'raster-resampling': 'linear',
      // Más vida a las imágenes de la NASA (26/10/2026): de día, un poco más
      // de color y contraste; de noche, las luces de las ciudades resaltan.
      // La iluminación sigue pareja: el día y la noche los elige el analista.
      ...EARTH_LOOK[mode],
      // Sin parpadeo al llegar teselas nuevas mientras gira.
      'raster-fade-duration': 0,
    },
  };
}

/**
 * Arma el estilo completo del globo.
 *
 * Orden de abajo arriba: polígonos del mapa base mundial, la textura de la
 * NASA (que los tapa en la vista de globo y se desvanece al acercarse), el
 * detalle de México, las capas de INEGI y, al final, las etiquetas.
 *
 * @param origin Dirección absoluta de la carpeta de la página, sin diagonal
 *   final (`pageBase()`: `http://localhost:8080` o, detrás del gateway de
 *   Oráculo, `https://oraculo/m/noticias`); las teselas, fuentes y sprite se
 *   piden al mismo sitio, nunca a terceros (ADR-0119).
 * @param earth Cara de la Tierra visible; también decide si el mapa de calles
 *   es claro (día) u oscuro (noche).
 * @returns El estilo listo para `new maplibregl.Map({ style })`.
 */
export function buildMapStyle(origin: string, earth: EarthMode = 'night'): StyleSpecification {
  const assets = `${origin}/tiles/basemap-assets`;
  const flavor = basemapFlavor(earth);
  const background = basemapLayers('basemap_world', namedFlavor(flavor), { lang: 'es' }).find(
    (layer) => layer.type === 'background',
  ) as LayerSpecification | undefined;
  const world = basemapFor('basemap_world', { maxzoom: BASEMAP_SWITCH_ZOOM }, flavor);
  const worldPolygons = basemapFor(
    'basemap_world',
    { maxzoom: BASEMAP_SWITCH_ZOOM + WORLD_POLYGON_OVERLAP_ZOOMS },
    flavor,
  );
  const mexico = basemapFor('basemap_mexico', { minzoom: BASEMAP_SWITCH_ZOOM }, flavor);
  return {
    version: 8,
    projection: { type: 'globe' },
    // Halo atmosférico alrededor del globo, que se desvanece al acercarse. Al
    // 85 %: completo se veía demasiado azul (ver ATMOSPHERE_STRENGTH).
    sky: {
      'atmosphere-blend': [
        'interpolate',
        ['linear'],
        ['zoom'],
        0,
        ATMOSPHERE_STRENGTH,
        5,
        ATMOSPHERE_STRENGTH,
        7,
        0,
      ],
    },
    glyphs: `${assets}/fonts/{fontstack}/{range}.pbf`,
    sprite: `${assets}/sprites/v4/${flavor}`,
    sources: {
      basemap_world: pmtilesSource(origin, 'basemap_world.pmtiles', ATTRIBUTION_OSM),
      basemap_mexico: pmtilesSource(origin, 'basemap_mexico.pmtiles', ATTRIBUTION_OSM),
      earth_night: earthSource(origin, 'night'),
      earth_day: earthSource(origin, 'day'),
      countries: pmtilesSource(origin, 'countries.pmtiles', ATTRIBUTION_INEGI),
      states: pmtilesSource(origin, 'states.pmtiles', ATTRIBUTION_INEGI),
      municipalities: pmtilesSource(origin, 'municipalities.pmtiles', ATTRIBUTION_INEGI),
      localities: pmtilesSource(origin, 'localities.pmtiles', ATTRIBUTION_INEGI),
    },
    layers: [
      ...(background ? [loadingBackground(background)] : []),
      // Debajo de la foto de la NASA, que es opaca hasta EARTH_FADE_START_ZOOM:
      // antes de ese zoom estos polígonos no se ven y dibujarlos le costaba a
      // la tarjeta en cada cuadro del giro (26/10/2026). Entran justo cuando
      // la foto empieza a desvanecerse.
      ...worldPolygons
        .filter((layer) => layer.type !== 'symbol')
        .map((layer) => ({
          ...layer,
          minzoom: Math.max(layer.minzoom ?? 0, EARTH_FADE_START_ZOOM),
        })),
      earthLayer('day', earth === 'day'),
      earthLayer('night', earth === 'night'),
      ...mexico.filter((layer) => layer.type !== 'symbol'),
      ...regionLayers(),
      ...world
        .filter((layer) => layer.type === 'symbol')
        .map((layer) => ({ ...layer, minzoom: Math.max(layer.minzoom ?? 0, LABELS_MIN_ZOOM) })),
      ...mexico.filter((layer) => layer.type === 'symbol'),
    ],
  };
}

/** Propiedades que trae cada figura de las teselas de INEGI (geodata/README.md). */
export interface RegionFeatureProps {
  code?: unknown;
  name?: unknown;
  display_prefix?: unknown;
  level?: unknown;
}

/**
 * Texto del tooltip de una figura: "Alcaldía Iztapalapa", "Jalisco".
 *
 * Igual que `display_name` de la API: municipios y localidades con su
 * prefijo; países y estados solo con su nombre.
 *
 * @param props Propiedades de la figura.
 * @returns El texto, o `null` si la figura no trae nombre.
 */
export function featureLabel(props: RegionFeatureProps): string | null {
  if (typeof props.name !== 'string' || props.name === '') return null;
  const withPrefix = props.level === 'municipality' || props.level === 'locality';
  return withPrefix && typeof props.display_prefix === 'string'
    ? `${props.display_prefix} ${props.name}`
    : props.name;
}

/**
 * Zoom máximo al volar a una región, para no acercarse de más a un estado.
 * Países hasta 6 (el último zoom del mapa base del mundo): con 4, los chicos
 * como Países Bajos o El Salvador quedaban lejos.
 */
export const FLY_MAX_ZOOM: Record<RegionLevel, number> = {
  country: 6,
  // Más cerca desde el 26/10/2026 (Benji: acercarse al lugar de los hechos).
  state: 8,
  municipality: 12.5,
  locality: 15,
};
