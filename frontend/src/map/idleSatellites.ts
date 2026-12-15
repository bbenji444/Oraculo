/**
 * Satélites que dan vueltas al globo de Explorar en la vista general.
 *
 * Vienen del localizador (`localizador/frontend/src/map/idleSatellites.ts`,
 * Benji, 03/12/2026: «unos satélites normales volando alrededor de la Tierra
 * de manera casual… color negro»). Benji pidió traerlos al monitor el
 * 04/12/2026 («lo de los satélites… ponlas también en el monitor»). El
 * archivo es el mismo salvo quién decide si van ({@link IdleScene}): aquí lo
 * decide `components/Explore/ExploreGlobe.tsx`.
 *
 * - **Qué se ve:** veinticuatro satélites pequeños de silueta clásica (cuerpo y dos
 *   paneles solares), en grafito casi negro con un filo gris tenue para que
 *   se distingan sobre el espacio y sobre la Tierra. Sin órbitas dibujadas,
 *   sin antenas ni brillos.
 * - **Cómo vuelan:** cada uno en su órbita circular alrededor de toda la
 *   Tierra (inclinación, nodo, altura y velocidad distintas). Las órbitas van
 *   pegadas al planeta (coordenadas del globo): siguen al globo cuando gira
 *   con «Girar» o cuando lo arrastran. Pasan por delante y se esconden detrás
 *   del limbo con un desvanecido corto ({@link limbVisibility}); los más
 *   cercanos a la cámara se ven un poco más grandes.
 * - **Cuándo:** quien la usa decide si van ({@link idleSatellitesWanted}).
 *   Aparecen y se van con un fundido ({@link idleFade}); al acercar la cámara
 *   (zoom de calles) se apagan solos ({@link idleCameraFade}).
 * - **«Menos movimiento»:** quietos en su sitio, sin fundidos ni cuadros de
 *   más.
 *
 * Se dibuja con una capa propia de MapLibre (`CustomLayerInterface`, WebGL 2,
 * como las del radar en `map/radar/`): una sola llamada de dibujo con una
 * malla fija de un cuadro por satélite; por cuadro solo se calculan en JS sus
 * posiciones sobre búferes ya reservados (no se crean objetos). Mientras se
 * mueven piden cuadro a ~30 por segundo como mucho; si la cámara está cerca
 * o ya se apagaron, no piden ninguno. Con la pestaña oculta el navegador no
 * da cuadros: no hay trabajo. La capa no capta clics (es parte del lienzo).
 *
 * No hace: no sabe de búsquedas ni de notas (eso lo decide `ExploreGlobe`);
 * no dibuja nada durante la búsqueda (esa animación es la del radar, en
 * `components/Mando/ScanOverlay.tsx`).
 */
import type {
  CustomLayerInterface,
  CustomRenderMethodInput,
  Map as MapLibreMap,
} from 'maplibre-gl';

import {
  type Attribute,
  bindAttributes,
  buildProgram,
  createMesh,
  deleteMesh,
  glslFloat,
  type GpuMesh,
  type Mesh,
  type UniformLookup,
  uniformLookup,
  upload,
} from './radar/gl';
import { isResting } from '../store/rest';
import { cameraDistance, spherePoint } from './radar/shell';

/** Id de la capa en el mapa (hay una sola a la vez). */
export const IDLE_SATELLITE_LAYER = 'idle-satellites';

/** Una órbita circular alrededor de la Tierra, fija al planeta. */
export interface IdleOrbit {
  /** Inclinación respecto al ecuador, en grados (más de 90: va hacia el oeste). */
  inclinationDeg: number;
  /** Longitud donde cruza el ecuador hacia el norte (nodo ascendente), en grados. */
  nodeLngDeg: number;
  /** Altura sobre el terreno, como tanto del radio de la Tierra. */
  altitude: number;
  /** Segundos por vuelta. */
  periodS: number;
  /** Dónde va al empezar, en grados desde el nodo. */
  phaseDeg: number;
}

/**
 * Las veinticuatro órbitas (eran seis; Benji, 03/12/2026: «ponle un poco
 * más» y luego «agrega 24, quiero que se vean varios desde la perspectiva del
 * zoom inicial»). Las doce últimas van más bajas (0.07 a 0.15 radios) para
 * que, con el globo llenando la pantalla, pasen por encima del disco y no
 * fuera de cuadro. Inclinaciones de 8° a 124° y nodos repartidos para que se
 * crucen en ángulos distintos y no parezcan un dibujo; alturas de 0.16 a 0.34
 * radios (más altas que las reales, ~0.06, para que asomen por el limbo y se
 * vean sobre las estrellas). Vueltas de 3 a 4.7 minutos: con el globo a la
 * escala de la pantalla inicial avanzan unas decenas de pixeles por segundo,
 * «de manera casual». Las fases están repartidas para que casi siempre haya
 * ocho o más a la vista. Elegidas a ojo con capturas (03/12/2026).
 */
export const IDLE_ORBITS: readonly IdleOrbit[] = [
  { inclinationDeg: 52, nodeLngDeg: -60, altitude: 0.2, periodS: 200, phaseDeg: 40 },
  { inclinationDeg: 98, nodeLngDeg: -110, altitude: 0.26, periodS: 250, phaseDeg: 200 },
  { inclinationDeg: 28, nodeLngDeg: 10, altitude: 0.16, periodS: 180, phaseDeg: 300 },
  { inclinationDeg: 70, nodeLngDeg: 120, altitude: 0.34, periodS: 280, phaseDeg: 110 },
  { inclinationDeg: 18, nodeLngDeg: -170, altitude: 0.22, periodS: 220, phaseDeg: 160 },
  { inclinationDeg: 104, nodeLngDeg: 60, altitude: 0.3, periodS: 265, phaseDeg: 20 },
  { inclinationDeg: 40, nodeLngDeg: 150, altitude: 0.18, periodS: 190, phaseDeg: 250 },
  { inclinationDeg: 86, nodeLngDeg: -20, altitude: 0.24, periodS: 235, phaseDeg: 330 },
  { inclinationDeg: 12, nodeLngDeg: 90, altitude: 0.28, periodS: 270, phaseDeg: 80 },
  { inclinationDeg: 62, nodeLngDeg: -140, altitude: 0.32, periodS: 210, phaseDeg: 140 },
  { inclinationDeg: 118, nodeLngDeg: -80, altitude: 0.19, periodS: 245, phaseDeg: 290 },
  { inclinationDeg: 34, nodeLngDeg: -100, altitude: 0.29, periodS: 285, phaseDeg: 10 },
  { inclinationDeg: 46, nodeLngDeg: -90, altitude: 0.07, periodS: 195, phaseDeg: 60 },
  { inclinationDeg: 76, nodeLngDeg: -50, altitude: 0.08, periodS: 205, phaseDeg: 230 },
  { inclinationDeg: 22, nodeLngDeg: -130, altitude: 0.09, periodS: 215, phaseDeg: 120 },
  { inclinationDeg: 94, nodeLngDeg: -70, altitude: 0.1, periodS: 225, phaseDeg: 310 },
  { inclinationDeg: 58, nodeLngDeg: 30, altitude: 0.11, periodS: 230, phaseDeg: 20 },
  { inclinationDeg: 8, nodeLngDeg: -40, altitude: 0.12, periodS: 240, phaseDeg: 180 },
  { inclinationDeg: 110, nodeLngDeg: -120, altitude: 0.13, periodS: 255, phaseDeg: 270 },
  { inclinationDeg: 66, nodeLngDeg: 170, altitude: 0.14, periodS: 260, phaseDeg: 90 },
  { inclinationDeg: 30, nodeLngDeg: 70, altitude: 0.15, periodS: 275, phaseDeg: 340 },
  { inclinationDeg: 82, nodeLngDeg: 140, altitude: 0.075, periodS: 290, phaseDeg: 150 },
  { inclinationDeg: 124, nodeLngDeg: -160, altitude: 0.095, periodS: 300, phaseDeg: 250 },
  { inclinationDeg: 50, nodeLngDeg: 100, altitude: 0.125, periodS: 310, phaseDeg: 0 },
];

/** Segundos que tardan en aparecer al llegar a la pantalla inicial. */
export const FADE_IN_S = 1.6;
/** Segundos que tardan en irse (al empezar una búsqueda): un poco antes de que la esfera del radar termine de aparecer (1.4 s). */
export const FADE_OUT_S = 0.8;

/**
 * Distancia de la cámara (en radios terrestres, del centro de la Tierra) a la
 * que ya no se ven y a la que se ven completos. La pantalla inicial deja la
 * cámara a ~2.2–3.7 radios (medido el 03/12/2026: 2.2 a 900 px sin panel,
 * 2.3 a 1534 px); al acercarse a un país baja de 1.35, y en zoom de calles
 * queda casi pegada (~1.01).
 */
export const CAMERA_FADE_NEAR = 1.35;
export const CAMERA_FADE_FAR = 1.75;

/**
 * Ancho del desvanecido al pasar detrás del limbo, en radios terrestres: lo
 * que mide un satélite en pantalla a la escala inicial (~0.02 radios), para
 * que se esconda como si se metiera detrás del borde y no de golpe.
 */
export const LIMB_SOFTNESS = 0.02;

/**
 * Medio ancho del satélite en pixeles de CSS a la distancia de referencia:
 * más chicos que los del radar del localizador (17 px), para que se lean como objetos
 * lejanos; con menos se confundían con un guion gris (capturas a 900 px).
 */
export const SATELLITE_HALF_PX = 14;
/**
 * Distancia (radios) cámara–satélite con la que se dibuja de
 * {@link SATELLITE_HALF_PX}; más cerca se ve más grande y más lejos más chico,
 * entre {@link MIN_SIZE_SCALE} y {@link MAX_SIZE_SCALE}.
 */
export const SIZE_REFERENCE_DEPTH = 2;
export const MIN_SIZE_SCALE = 0.7;
export const MAX_SIZE_SCALE = 1.35;

/**
 * Cada cuántos milisegundos piden cuadro como mucho (~30 por segundo): se
 * mueven unas decenas de pixeles por segundo y a 30 cuadros ya se ven
 * suaves; con el globo girando el mapa ya dibuja cada cuadro de todos modos.
 */
export const IDLE_FRAME_MS = 33;

// Paso para saber hacia dónde vuela en pantalla (los paneles van de través).
const HEADING_STEP_S = 2;
// MapLibre manda `projectionTransition` en 1 con el globo puro.
const GLOBE_ONLY_TRANSITION = 0.999;
const GLOBE_VARIANT = 'globe';
// La capa se quita un poco después de apagarse, para no cortar el último cuadro.
const REMOVE_MARGIN_MS = 120;
const MS_PER_SECOND = 1000;

const DEG = Math.PI / 180;
const TAU = 2 * Math.PI;
const COUNT = IDLE_ORBITS.length;

/** Tres números: un punto o una dirección en el espacio del globo. */
export type Vec3 = [number, number, number];

/**
 * Base del plano de una órbita: `node` apunta al nodo ascendente y `ahead` a
 * 90° más adelante sobre la órbita. Ambas de largo 1 y perpendiculares.
 */
export interface OrbitBasis {
  node: Vec3;
  ahead: Vec3;
}

/**
 * La base del plano de una órbita, con la convención del globo de MapLibre
 * (`spherePoint`: `y` al norte, longitud 0 hacia `+z`).
 *
 * @param orbit La órbita.
 * @returns Las dos direcciones que generan su plano.
 *
 * @example orbitBasis({ inclinationDeg: 90, nodeLngDeg: 0, … }).ahead // [0, 1, 0] (polo norte)
 */
export function orbitBasis(orbit: IdleOrbit): OrbitBasis {
  const node = spherePoint(orbit.nodeLngDeg, 0);
  const east = spherePoint(orbit.nodeLngDeg + 90, 0);
  const tilt = orbit.inclinationDeg * DEG;
  const ahead: Vec3 = [
    Math.cos(tilt) * east[0],
    Math.cos(tilt) * east[1] + Math.sin(tilt),
    Math.cos(tilt) * east[2],
  ];
  return { node, ahead };
}

/**
 * Escribe dónde va un satélite a los `seconds` (sobre un búfer, sin crear
 * objetos: se llama en cada cuadro).
 *
 * @param orbit La órbita.
 * @param basis Su base ({@link orbitBasis}).
 * @param seconds Segundos desde que aparecieron.
 * @param out Búfer de destino.
 * @param offset Desde qué posición del búfer escribe `x, y, z`.
 */
export function writeSatellitePosition(
  orbit: IdleOrbit,
  basis: OrbitBasis,
  seconds: number,
  out: Float32Array,
  offset: number,
): void {
  const theta = orbit.phaseDeg * DEG + (TAU * seconds) / orbit.periodS;
  const radius = 1 + orbit.altitude;
  const c = Math.cos(theta) * radius;
  const s = Math.sin(theta) * radius;
  out[offset] = c * basis.node[0] + s * basis.ahead[0];
  out[offset + 1] = c * basis.node[1] + s * basis.ahead[1];
  out[offset + 2] = c * basis.node[2] + s * basis.ahead[2];
}

function smoothstep01(value: number): number {
  const k = Math.min(1, Math.max(0, value));
  return k * k * (3 - 2 * k);
}

/**
 * Cuánto se ve un punto desde la cámara con la Tierra en medio: 1 si el rayo
 * de la cámara al punto no la toca, 0 si la atraviesa, y un desvanecido de
 * {@link LIMB_SOFTNESS} al rozar el limbo.
 *
 * @param camera Posición de la cámara (radios terrestres, centro en 0).
 * @param px Punto: x.
 * @param py Punto: y.
 * @param pz Punto: z.
 * @returns De 0 (escondido detrás) a 1 (a la vista).
 *
 * @example limbVisibility([0, 0, 3], 0, 0, -1.2) // 0: justo detrás de la Tierra
 */
export function limbVisibility(
  camera: readonly number[],
  px: number,
  py: number,
  pz: number,
): number {
  const cx = camera[0] ?? 0;
  const cy = camera[1] ?? 0;
  const cz = camera[2] ?? 0;
  const dx = px - cx;
  const dy = py - cy;
  const dz = pz - cz;
  const length2 = dx * dx + dy * dy + dz * dz;
  if (length2 === 0) return 1;
  // El punto del segmento cámara → satélite más cercano al centro de la Tierra.
  const t = -(cx * dx + cy * dy + cz * dz) / length2;
  if (t >= 1 || t <= 0) return 1;
  const qx = cx + dx * t;
  const qy = cy + dy * t;
  const qz = cz + dz * t;
  const gap = Math.sqrt(qx * qx + qy * qy + qz * qz);
  return smoothstep01((gap - (1 - LIMB_SOFTNESS)) / (2 * LIMB_SOFTNESS));
}

/**
 * Cuánto se ven según la distancia de la cámara: apagados de cerca.
 *
 * @param distance Distancia de la cámara al centro de la Tierra, en radios.
 * @returns De 0 (a {@link CAMERA_FADE_NEAR} o menos) a 1 (a {@link CAMERA_FADE_FAR} o más).
 */
export function idleCameraFade(distance: number): number {
  return smoothstep01((distance - CAMERA_FADE_NEAR) / (CAMERA_FADE_FAR - CAMERA_FADE_NEAR));
}

/**
 * Fundido de entrada y de salida.
 *
 * @param now Segundo actual (`performance.now() / 1000`).
 * @param shownAt Segundo en que se pidió mostrarlos.
 * @param hiddenAt Segundo en que se pidió quitarlos, o `null`.
 * @param still Sin animación («Menos movimiento»): todo o nada, sin fundido.
 * @returns De 0 (no se ven) a 1.
 *
 * @example idleFade(10.8, 10, null, false) // a media entrada
 */
export function idleFade(
  now: number,
  shownAt: number,
  hiddenAt: number | null,
  still: boolean,
): number {
  if (still) return hiddenAt === null ? 1 : 0;
  const fadeIn = smoothstep01((now - shownAt) / FADE_IN_S);
  if (hiddenAt === null) return fadeIn;
  return fadeIn * (1 - smoothstep01((now - hiddenAt) / FADE_OUT_S));
}

/**
 * Tamaño en pantalla según qué tan cerca de la cámara pasa (perspectiva).
 *
 * @param depth Distancia cámara–satélite, en radios terrestres.
 * @returns El factor sobre {@link SATELLITE_HALF_PX}.
 */
export function sizeScale(depth: number): number {
  if (!(depth > 0)) return MAX_SIZE_SCALE;
  return Math.min(MAX_SIZE_SCALE, Math.max(MIN_SIZE_SCALE, SIZE_REFERENCE_DEPTH / depth));
}

/** Lo que necesita `ExploreGlobe` para decidir si van los satélites. */
export interface IdleScene {
  /** Si la pestaña Explorar está a la vista. */
  active: boolean;
  /** Si hay una búsqueda en curso (su animación es la del radar). */
  scanning: boolean;
  /** Si hay una nota elegida o el muro de un caso abierto. */
  focused: boolean;
}

/**
 * Si van los satélites: con Explorar a la vista, sin búsqueda en curso y sin
 * nota elegida ni muro de un caso. En el monitor casi siempre hay notas en el
 * globo (la última búsqueda), así que no esperan a que no haya resultados
 * como en el localizador: solo se apartan de lo que se está leyendo. Que la
 * cámara esté lejos (la vista general) lo decide la capa sola
 * ({@link idleCameraFade}).
 *
 * @example idleSatellitesWanted({ active: true, scanning: false, focused: false }) // true
 */
export function idleSatellitesWanted(scene: IdleScene): boolean {
  return scene.active && !scene.scanning && !scene.focused;
}

// Por vértice: esquina del cuadro (−1 a 1) e índice del satélite.
const STRIDE = 3;
const ATTRIBUTES: readonly Attribute[] = [
  ['a_corner', 2, 0],
  ['a_index', 1, 2],
];

/** La malla fija: un cuadro (dos triángulos) por satélite. */
export function idleSatelliteMesh(count: number = COUNT): Mesh {
  const floats: number[] = [];
  const indices: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const start = index * 4;
    floats.push(-1, -1, index, 1, -1, index, 1, 1, index, -1, 1, index);
    indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
  }
  return { floats: new Float32Array(floats), indices: new Uint32Array(indices) };
}

// --- Cómo se ve (a ojo con capturas, 03/12/2026) -----------------------------
// Dibujo en unidades del cuadro (−1 a 1): cuerpo al centro, brazo y dos alas
// de paneles con 4 × 2 celdas.
const BODY_HALF = [0.16, 0.26] as const;
const WING_FROM = 0.3;
const WING_TO = 0.98;
const WING_HALF_HEIGHT = 0.22;
const STRUT_HALF = 0.035;
const WING_CELLS = [4, 2] as const;
// Colores: grafito casi negro (cuerpo), negro azulado (paneles), rejilla un
// poco más clara y el filo gris tenue que los separa del fondo.
const BODY_RGB = [0.1, 0.105, 0.12] as const;
const PANEL_RGB = [0.045, 0.055, 0.08] as const;
const CELL_RGB = [0.17, 0.19, 0.24] as const;
const RIM_RGB = [0.5, 0.53, 0.58] as const;
// Cuánto pesa el filo y la luz suave en la cara de arriba del cuerpo.
const RIM_ALPHA = 0.75;
const BODY_SHEEN = 0.35;
// Ancho del filo, en pixeles de pantalla.
const RIM_PX = 1;
// Debajo de esto (pixeles) no hay dirección en pantalla.
const MIN_SCREEN_LENGTH = 1e-3;

function rgb(color: readonly [number, number, number]): string {
  return `vec3(${color.map(glslFloat).join(', ')})`;
}

const VERTEX = `
in vec2 a_corner;
in float a_index;
uniform vec3 u_sat[${String(COUNT)}];
uniform vec3 u_next[${String(COUNT)}];
uniform float u_alpha[${String(COUNT)}];
uniform float u_size[${String(COUNT)}];
uniform vec2 u_viewport;
out vec2 v_uv;
out float v_alpha;
out float v_size;
// Sin recorte por profundidad: lo de atrás ya lo esconde u_alpha (limbo).
vec4 project(vec3 p) {
  vec4 clip = u_projection_matrix * vec4(p, 1.0);
  clip.z = 0.0;
  return clip;
}
vec2 toScreen(vec4 clip) {
  return clip.xy / clip.w * u_viewport;
}
void main() {
  int i = int(a_index + 0.5);
  vec4 clip = project(u_sat[i]);
  vec2 along = toScreen(project(u_next[i])) - toScreen(clip);
  float size = length(along);
  vec2 heading = size > ${glslFloat(MIN_SCREEN_LENGTH)} ? along / size : vec2(0.0, 1.0);
  // Las alas van de través al rumbo: se lee hacia dónde vuela.
  vec2 across = vec2(-heading.y, heading.x);
  vec2 px = (across * a_corner.x + heading * a_corner.y) * u_size[i];
  clip.xy += px * 2.0 / u_viewport * clip.w;
  gl_Position = clip;
  v_uv = a_corner;
  v_alpha = u_alpha[i];
  v_size = u_size[i];
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_uv;
in float v_alpha;
in float v_size;
out vec4 fragColor;
// 1 dentro de la caja de medio tamaño halfSize (crecida en grow), orilla de un pixel.
float box(vec2 p, vec2 halfSize, float grow) {
  vec2 edge = fwidth(p);
  vec2 d = abs(p) - halfSize - grow;
  vec2 k = 1.0 - smoothstep(-edge, edge, d);
  return k.x * k.y;
}
float gridLine(float value, float count) {
  float d = abs(fract(value * count) - 0.5);
  float edge = fwidth(value * count);
  return smoothstep(0.5 - 1.5 * edge, 0.5, d);
}
void main() {
  if (v_alpha <= 0.0) discard;
  vec2 p = v_uv;
  // Un pixel de pantalla en unidades del cuadro.
  float rim = ${glslFloat(RIM_PX)} / max(v_size, 1.0);
  vec2 bodyHalf = vec2(${glslFloat(BODY_HALF[0])}, ${glslFloat(BODY_HALF[1])});
  vec2 wingCenter = vec2(${glslFloat((WING_FROM + WING_TO) / 2)}, 0.0);
  vec2 wingHalf = vec2(${glslFloat((WING_TO - WING_FROM) / 2)}, ${glslFloat(WING_HALF_HEIGHT)});
  vec2 wingP = vec2(abs(p.x), p.y) - wingCenter;
  vec2 strutHalf = vec2(${glslFloat(WING_FROM)}, ${glslFloat(STRUT_HALF)});
  float outer = max(max(box(p, bodyHalf, rim), box(wingP, wingHalf, rim)), box(p, strutHalf, rim));
  if (outer <= 0.0) discard;
  float body = box(p, bodyHalf, 0.0);
  float wing = box(wingP, wingHalf, 0.0);
  float strut = box(p, strutHalf, 0.0);
  float inner = max(max(box(p, bodyHalf, -rim), box(wingP, wingHalf, -rim)), strut);
  float cells = max(
    gridLine((abs(p.x) - ${glslFloat(WING_FROM)}) / ${glslFloat(WING_TO - WING_FROM)}, ${glslFloat(WING_CELLS[0])}),
    gridLine(p.y / ${glslFloat(2 * WING_HALF_HEIGHT)} + 0.5, ${glslFloat(WING_CELLS[1])}));
  vec3 panel = mix(${rgb(PANEL_RGB)}, ${rgb(CELL_RGB)}, cells * wing);
  // Luz suave en la cara de arriba del cuerpo: se lee el volumen.
  vec3 hull = ${rgb(BODY_RGB)} * (1.0 + ${glslFloat(BODY_SHEEN)} * (p.y / bodyHalf.y));
  vec3 fill = body > 0.5 ? hull : panel;
  float edge = clamp(outer - inner, 0.0, 1.0) * ${glslFloat(RIM_ALPHA)};
  vec3 color = mix(fill, ${rgb(RIM_RGB)}, edge);
  float a = outer * v_alpha;
  // Premultiplicado (así mezcla MapLibre).
  fragColor = vec4(color * a, a);
}`;

/** La capa de los satélites de la pantalla inicial. */
class IdleSatelliteLayer implements CustomLayerInterface {
  readonly id = IDLE_SATELLITE_LAYER;
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;
  private map: MapLibreMap | null = null;
  private program: WebGLProgram | null = null;
  private uniform: UniformLookup = () => null;
  private mesh: GpuMesh | null = null;
  private failed = false;
  private repaintTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly bases = IDLE_ORBITS.map((orbit) => orbitBasis(orbit));
  // Búferes reservados una vez: en cada cuadro solo se sobrescriben.
  private readonly positions = new Float32Array(COUNT * 3);
  private readonly ahead = new Float32Array(COUNT * 3);
  private readonly alphas = new Float32Array(COUNT);
  private readonly sizes = new Float32Array(COUNT);
  private readonly camera: Vec3 = [0, 0, 0];
  private readonly start = performance.now() / MS_PER_SECOND;
  /** Segundo en que se pidió mostrarlos (para el fundido de entrada). */
  private readonly shownAt: number;
  /** Segundo en que se pidió quitarlos (`null`: siguen). */
  private hiddenAt: number | null = null;
  /** Si se mueven (falso con «Menos movimiento»). */
  readonly animate: boolean;

  constructor(animate: boolean, fadeIn: boolean) {
    this.animate = animate;
    this.shownAt = fadeIn ? this.start : this.start - FADE_IN_S;
  }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
    this.map = map;
    this.mesh = createMesh(gl);
    upload(gl, this.mesh, idleSatelliteMesh());
  }

  /** Empieza a irse (quien llama pide el cuadro). */
  beginHide(now: number): void {
    this.hiddenAt ??= now;
  }

  private ensureProgram(gl: WebGL2RenderingContext, args: CustomRenderMethodInput): WebGLProgram {
    if (this.program) return this.program;
    const program = buildProgram(gl, args, VERTEX, FRAGMENT);
    bindAttributes(gl, program, [this.mesh], ATTRIBUTES, STRIDE);
    this.program = program;
    this.uniform = uniformLookup(gl, program);
    return program;
  }

  /** Pide el siguiente cuadro, a ~30 por segundo como mucho. */
  private scheduleRepaint(): void {
    if (this.repaintTimer !== null) return;
    this.repaintTimer = setTimeout(() => {
      this.repaintTimer = null;
      this.map?.triggerRepaint();
    }, IDLE_FRAME_MS);
  }

  render(gl: WebGL2RenderingContext, args: CustomRenderMethodInput): void {
    if (!this.map || !this.mesh || this.failed) return;
    const projection = args.defaultProjectionData;
    if (
      args.shaderData.variantName !== GLOBE_VARIANT ||
      projection.projectionTransition < GLOBE_ONLY_TRANSITION
    ) {
      return;
    }
    const now = performance.now() / MS_PER_SECOND;
    const distance = cameraDistance(projection.clippingPlane);
    const fade = idleFade(now, this.shownAt, this.hiddenAt, !this.animate);
    const strength = fade * idleCameraFade(distance);
    if (strength === 0) {
      // En el primer cuadro del fundido de entrada todavía no se ven: se
      // sigue pidiendo cuadro. Apagados por la cámara cerca o ya idos: ni
      // dibujo ni cuadros (al alejar la cámara, el mapa vuelve a dibujar).
      if (this.animate && this.hiddenAt === null && fade < 1 && !isResting()) {
        this.scheduleRepaint();
      }
      return;
    }
    let program: WebGLProgram;
    try {
      program = this.ensureProgram(gl, args);
    } catch {
      // La tarjeta de video no pudo con los shaders: la pantalla sigue sin satélites.
      this.failed = true;
      return;
    }
    // El plano de recorte es [dirección a la cámara, −1/distancia] (como en
    // shell.ts; VERIFICAR al actualizar maplibre-gl).
    const plane = projection.clippingPlane;
    this.camera[0] = plane[0] * distance;
    this.camera[1] = plane[1] * distance;
    this.camera[2] = plane[2] * distance;
    const seconds = this.animate ? now - this.start : 0;
    const pixelRatio = this.map.getPixelRatio();
    for (let i = 0; i < COUNT; i += 1) {
      const orbit = IDLE_ORBITS[i];
      const basis = this.bases[i];
      if (!orbit || !basis) continue;
      const at = i * 3;
      writeSatellitePosition(orbit, basis, seconds, this.positions, at);
      writeSatellitePosition(orbit, basis, seconds + HEADING_STEP_S, this.ahead, at);
      const x = this.positions[at] ?? 0;
      const y = this.positions[at + 1] ?? 0;
      const z = this.positions[at + 2] ?? 0;
      const depth = Math.hypot(x - this.camera[0], y - this.camera[1], z - this.camera[2]);
      this.alphas[i] = strength * limbVisibility(this.camera, x, y, z);
      this.sizes[i] = SATELLITE_HALF_PX * pixelRatio * sizeScale(depth);
    }
    const uniform = this.uniform;
    gl.useProgram(program);
    // Solo la matriz: el resto del preludio de proyección no se usa (y así no
    // se copia la matriz a un arreglo nuevo en cada cuadro).
    gl.uniformMatrix4fv(uniform('u_projection_matrix'), false, projection.mainMatrix);
    gl.uniform3fv(uniform('u_sat'), this.positions);
    gl.uniform3fv(uniform('u_next'), this.ahead);
    gl.uniform1fv(uniform('u_alpha'), this.alphas);
    gl.uniform1fv(uniform('u_size'), this.sizes);
    gl.uniform2f(uniform('u_viewport'), gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.bindVertexArray(this.mesh.vao);
    gl.drawElements(gl.TRIANGLES, this.mesh.count, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null);
    // Mientras se mueven (o siguen en fundido) se pide el siguiente cuadro;
    // quietos o en reposo (store/rest.ts), nunca: al despertar, el globo
    // vuelve a pedir cuadro.
    if (this.animate && !isResting()) this.scheduleRepaint();
  }

  onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext): void {
    if (this.repaintTimer !== null) clearTimeout(this.repaintTimer);
    this.repaintTimer = null;
    if (this.mesh) deleteMesh(gl, this.mesh);
    if (this.program) gl.deleteProgram(this.program);
    this.mesh = null;
    this.program = null;
    this.uniform = () => null;
    this.map = null;
  }
}

/** Cómo quitar los satélites de la pantalla inicial. */
export interface IdleSatellites {
  /** Se van con un fundido y la capa se quita sola. */
  hide(): void;
  /** Los quita en el acto. */
  remove(): void;
}

export interface IdleSatelliteOptions {
  /** Si se mueven (falso con «Menos movimiento»). Por omisión, sí. */
  animate?: boolean;
  /** Si aparecen con fundido (falso al volver a ponerlos tras cambiar día/noche). Por omisión, sí. */
  fadeIn?: boolean;
}

// La capa puesta en cada mapa: un cierre tardío no debe quitar una nueva con el mismo id.
const current = new WeakMap<MapLibreMap, IdleSatelliteLayer>();

function detach(map: MapLibreMap, layer: IdleSatelliteLayer): void {
  if (current.get(map) !== layer) return;
  current.delete(map);
  try {
    if (map.getLayer(IDLE_SATELLITE_LAYER)) map.removeLayer(IDLE_SATELLITE_LAYER);
  } catch {
    // El mapa ya se quitó o cambió de estilo: no queda capa que quitar.
  }
}

/**
 * Pone los satélites de la pantalla inicial y devuelve cómo quitarlos. Si
 * quedaban otros (a medio irse), se quitan antes.
 *
 * @param map Mapa ya cargado.
 * @param options Animación y fundido de entrada.
 * @returns Cómo quitarlos con fundido o en el acto.
 * @throws {Error} Si el estilo del mapa todavía no carga (lo lanza MapLibre).
 *
 * @example
 *   const idle = addIdleSatellites(map, { animate: true });
 *   idle.hide(); // al empezar una búsqueda
 */
export function addIdleSatellites(
  map: MapLibreMap,
  options: IdleSatelliteOptions = {},
): IdleSatellites {
  const { animate = true, fadeIn = true } = options;
  current.delete(map);
  if (map.getLayer(IDLE_SATELLITE_LAYER)) map.removeLayer(IDLE_SATELLITE_LAYER);
  const layer = new IdleSatelliteLayer(animate, fadeIn && animate);
  map.addLayer(layer);
  current.set(map, layer);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    if (timer !== null) clearTimeout(timer);
    detach(map, layer);
  };
  return {
    hide() {
      if (removed || timer !== null) return;
      if (!animate) {
        remove();
        return;
      }
      layer.beginHide(performance.now() / MS_PER_SECOND);
      map.triggerRepaint();
      // Se quita fuera del cuadro (nunca dentro de `render`).
      timer = setTimeout(remove, FADE_OUT_S * MS_PER_SECOND + REMOVE_MARGIN_MS);
    },
    remove,
  };
}
