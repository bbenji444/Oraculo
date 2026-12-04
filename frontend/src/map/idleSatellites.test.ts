/**
 * Los satélites de la pantalla inicial (idleSatellites.ts): sus órbitas, que
 * se escondan detrás de la Tierra, cuándo van, sus fundidos y que la capa no
 * pida cuadros de más.
 *
 * No hay WebGL en las pruebas: un contexto de juguete guarda el código de los
 * shaders, los uniforms y las llamadas de dibujo.
 */
import type { CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  addIdleSatellites,
  CAMERA_FADE_FAR,
  CAMERA_FADE_NEAR,
  FADE_IN_S,
  FADE_OUT_S,
  IDLE_FRAME_MS,
  IDLE_ORBITS,
  IDLE_SATELLITE_LAYER,
  idleCameraFade,
  idleFade,
  idleSatelliteMesh,
  idleSatellitesWanted,
  limbVisibility,
  MAX_SIZE_SCALE,
  MIN_SIZE_SCALE,
  orbitBasis,
  sizeScale,
  writeSatellitePosition,
} from './idleSatellites';
import { spherePoint } from './radar/shell';

const DEG = Math.PI / 180;
// La cámara de la pantalla inicial: a ~2.8 radios, mirando a la latitud 12.
const START_CAMERA_DISTANCE = 2.8;
const VIEW_LAT = 12;

function positionOf(index: number, seconds: number): [number, number, number] {
  const orbit = IDLE_ORBITS[index];
  if (!orbit) throw new Error('No hay esa órbita.');
  const out = new Float32Array(3);
  writeSatellitePosition(orbit, orbitBasis(orbit), seconds, out, 0);
  return [out[0] ?? 0, out[1] ?? 0, out[2] ?? 0];
}

function cameraOver(lng: number, lat = VIEW_LAT, distance = START_CAMERA_DISTANCE) {
  return spherePoint(lng, lat).map((v) => v * distance);
}

describe('órbitas', () => {
  it('la base de cada órbita es de largo 1 y perpendicular', () => {
    for (const orbit of IDLE_ORBITS) {
      const { node, ahead } = orbitBasis(orbit);
      expect(Math.hypot(...node)).toBeCloseTo(1, 6);
      expect(Math.hypot(...ahead)).toBeCloseTo(1, 6);
      expect(node[0] * ahead[0] + node[1] * ahead[1] + node[2] * ahead[2]).toBeCloseTo(0, 6);
    }
  });

  it('cada satélite va a su altura y sube hasta la latitud de su inclinación', () => {
    IDLE_ORBITS.forEach((orbit, index) => {
      let maxLat = 0;
      for (let seconds = 0; seconds < orbit.periodS; seconds += orbit.periodS / 360) {
        const [x, y, z] = positionOf(index, seconds);
        expect(Math.hypot(x, y, z)).toBeCloseTo(1 + orbit.altitude, 5);
        maxLat = Math.max(maxLat, Math.asin(y / Math.hypot(x, y, z)) / DEG);
      }
      const expected = Math.min(orbit.inclinationDeg, 180 - orbit.inclinationDeg);
      expect(maxLat).toBeCloseTo(expected, 0);
    });
  });

  it('cruzan el ecuador hacia el norte en su nodo', () => {
    IDLE_ORBITS.forEach((orbit, index) => {
      const atNode = positionOf(index, (-orbit.phaseDeg / 360) * orbit.periodS);
      const node = spherePoint(orbit.nodeLngDeg, 0).map((v) => v * (1 + orbit.altitude));
      atNode.forEach((v, axis) => {
        expect(v).toBeCloseTo(node[axis] ?? 0, 5);
      });
      const later = positionOf(index, (-orbit.phaseDeg / 360) * orbit.periodS + 1);
      expect(later[1]).toBeGreaterThan(0);
    });
  });

  it('se mueven despacio y dan la vuelta completa en su periodo', () => {
    IDLE_ORBITS.forEach((orbit, index) => {
      const start = positionOf(index, 0);
      const second = positionOf(index, 1);
      const lap = positionOf(index, orbit.periodS);
      const step = Math.hypot(...start.map((v, axis) => v - (second[axis] ?? 0)));
      // Menos de 3° de arco por segundo: «de manera casual».
      expect(step / (1 + orbit.altitude)).toBeLessThan(3 * DEG);
      expect(step).toBeGreaterThan(0);
      lap.forEach((v, axis) => {
        expect(v).toBeCloseTo(start[axis] ?? 0, 4);
      });
    });
  });

  it('son distintas entre sí: inclinación, velocidad y altura', () => {
    const distinct = (values: number[]) => new Set(values).size === values.length;
    expect(distinct(IDLE_ORBITS.map((orbit) => orbit.inclinationDeg))).toBe(true);
    expect(distinct(IDLE_ORBITS.map((orbit) => orbit.periodS))).toBe(true);
    expect(distinct(IDLE_ORBITS.map((orbit) => orbit.altitude))).toBe(true);
    expect(IDLE_ORBITS.length).toBeGreaterThanOrEqual(3);
    // Veinticuatro desde el 03/12/2026 (Benji: «agrega 24»); más ya sería un enjambre.
    expect(IDLE_ORBITS.length).toBeLessThanOrEqual(24);
  });

  it('gire a donde gire el globo, casi siempre hay alguno del lado que se ve', () => {
    for (const lng of [-150, -99, -30, 0, 45, 100, 160]) {
      const camera = cameraOver(lng);
      let empty = 0;
      let samples = 0;
      for (let seconds = 0; seconds < 600; seconds += 5) {
        samples += 1;
        const shown = IDLE_ORBITS.filter(
          (_, index) => limbVisibility(camera, ...positionOf(index, seconds)) > 0.5,
        ).length;
        if (shown === 0) empty += 1;
      }
      expect(empty / samples).toBeLessThan(0.1);
    }
  });
});

describe('limbVisibility', () => {
  const camera = [0, 0, 3];

  it('se ve delante de la Tierra y no detrás', () => {
    expect(limbVisibility(camera, 0, 0, 1.2)).toBe(1);
    expect(limbVisibility(camera, 0.3, 0.2, 1.1)).toBe(1);
    expect(limbVisibility(camera, 0, 0, -1.2)).toBe(0);
    expect(limbVisibility(camera, 0.4, -0.3, -1.1)).toBe(0);
  });

  it('detrás pero asomado por el borde, se ve', () => {
    expect(limbVisibility(camera, 1.25, 0, -0.2)).toBe(1);
  });

  it('al pasar detrás del limbo se desvanece en vez de cortarse', () => {
    // Un satélite a 1.2 radios que va de un lado al otro por detrás.
    const values: number[] = [];
    for (let x = 1.2; x >= 0.8; x -= 0.0025) {
      values.push(limbVisibility(camera, x, 0, -Math.sqrt(Math.max(0, 1.44 - x * x))));
    }
    expect(values[0]).toBe(1);
    expect(values.at(-1)).toBe(0);
    expect(values.some((v) => v > 0.1 && v < 0.9)).toBe(true);
    // Y nunca vuelve a aparecer al ir entrando detrás.
    for (let i = 1; i < values.length; i += 1) {
      expect(values[i] ?? 0).toBeLessThanOrEqual((values[i - 1] ?? 0) + 1e-9);
    }
  });
});

describe('idleSatellitesWanted', () => {
  it('van con el globo a la vista, sin búsqueda en curso ni nota elegida', () => {
    expect(idleSatellitesWanted({ active: true, scanning: false, focused: false })).toBe(true);
    // Al empezar una búsqueda se van (queda la animación del radar).
    expect(idleSatellitesWanted({ active: true, scanning: true, focused: false })).toBe(false);
    // Con una nota elegida o el muro de un caso abierto no estorban.
    expect(idleSatellitesWanted({ active: true, scanning: false, focused: true })).toBe(false);
    // En otra pestaña, nada.
    expect(idleSatellitesWanted({ active: false, scanning: false, focused: false })).toBe(false);
  });
});

describe('fundidos y tamaño', () => {
  it('de cerca (zoom de calles) se apagan; con el globo alejado se ven completos', () => {
    expect(idleCameraFade(1.01)).toBe(0);
    expect(idleCameraFade(CAMERA_FADE_NEAR)).toBe(0);
    expect(idleCameraFade(CAMERA_FADE_FAR)).toBe(1);
    expect(idleCameraFade(START_CAMERA_DISTANCE)).toBe(1);
    const middle = idleCameraFade((CAMERA_FADE_NEAR + CAMERA_FADE_FAR) / 2);
    expect(middle).toBeGreaterThan(0);
    expect(middle).toBeLessThan(1);
  });

  it('aparecen y se van con fundido; quietos, todo o nada', () => {
    expect(idleFade(10, 10, null, false)).toBe(0);
    expect(idleFade(10 + FADE_IN_S / 2, 10, null, false)).toBeCloseTo(0.5);
    expect(idleFade(10 + FADE_IN_S, 10, null, false)).toBe(1);
    expect(idleFade(20 + FADE_OUT_S / 2, 10, 20, false)).toBeCloseTo(0.5);
    expect(idleFade(20 + FADE_OUT_S, 10, 20, false)).toBe(0);
    expect(idleFade(10, 10, null, true)).toBe(1);
    expect(idleFade(10, 10, 10, true)).toBe(0);
  });

  it('los que pasan más cerca de la cámara se ven más grandes, con tope', () => {
    expect(sizeScale(1.5)).toBeGreaterThan(sizeScale(2.5));
    expect(sizeScale(0.1)).toBe(MAX_SIZE_SCALE);
    expect(sizeScale(50)).toBe(MIN_SIZE_SCALE);
  });

  it('la malla es un cuadro por satélite', () => {
    const mesh = idleSatelliteMesh();
    expect(mesh.indices.length).toBe(IDLE_ORBITS.length * 6);
    expect(mesh.floats.length).toBe(IDLE_ORBITS.length * 4 * 3);
  });
});

// --- La capa, con un contexto WebGL de juguete --------------------------------

const VERTEX_SHADER = 0x8b31;
const FRAGMENT_SHADER = 0x8b30;

function toyGl() {
  const sources = new Map<number, string>();
  const types = new Map<object, number>();
  const uniforms = new Map<string, unknown>();
  const drawElements = vi.fn();
  const known: Record<string, unknown> = {
    VERTEX_SHADER,
    FRAGMENT_SHADER,
    drawingBufferWidth: 800,
    drawingBufferHeight: 600,
    createShader: (type: number) => {
      const shader = {};
      types.set(shader, type);
      return shader;
    },
    shaderSource: (shader: object, source: string) => {
      sources.set(types.get(shader) ?? -1, source);
    },
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    getAttribLocation: () => -1,
    getUniformLocation: (_program: unknown, name: string) => name,
    uniform1fv: (name: string, value: Float32Array) => uniforms.set(name, Float32Array.from(value)),
    uniform3fv: (name: string, value: Float32Array) => uniforms.set(name, Float32Array.from(value)),
    createProgram: () => ({}),
    createVertexArray: () => ({}),
    createBuffer: () => ({}),
    drawElements,
  };
  const gl = new Proxy(
    {},
    { get: (_target, name: string) => (name in known ? known[name] : () => undefined) },
  ) as WebGL2RenderingContext;
  return { gl, sources, uniforms, drawElements };
}

/** Lo que MapLibre pasa a `render`: globo puro, cámara sobre (−99°, 12°) a `distance` radios. */
function frame(distance = START_CAMERA_DISTANCE, variantName = 'globe'): CustomRenderMethodInput {
  return {
    shaderData: { variantName, vertexShaderPrelude: '', define: '#define GLOBE' },
    defaultProjectionData: {
      mainMatrix: new Array<number>(16).fill(0),
      tileMercatorCoords: [0, 0, 1, 1],
      clippingPlane: [...spherePoint(-99, VIEW_LAT), -1 / distance],
      projectionTransition: 1,
      fallbackMatrix: new Array<number>(16).fill(0),
    },
  } as unknown as CustomRenderMethodInput;
}

interface ToyLayer {
  id: string;
  onAdd: (map: unknown, gl: WebGL2RenderingContext) => void;
  render: (gl: WebGL2RenderingContext, args: CustomRenderMethodInput) => void;
}

function toyMap() {
  const layers = new Map<string, ToyLayer>();
  const map = {
    addLayer: vi.fn((layer: ToyLayer) => {
      layers.set(layer.id, layer);
    }),
    getLayer: vi.fn((id: string) => layers.get(id)),
    removeLayer: vi.fn((id: string) => {
      layers.delete(id);
    }),
    triggerRepaint: vi.fn(),
    getPixelRatio: vi.fn(() => 1),
  };
  return { map, asMap: map as unknown as MapLibreMap, layers };
}

/** Pone la capa (ya entrada, sin fundido), la conecta al contexto y dibuja un cuadro. */
function drawOnce(animate: boolean, distance?: number, variant?: string) {
  const { map, asMap, layers } = toyMap();
  addIdleSatellites(asMap, { animate, fadeIn: false });
  const layer = layers.get(IDLE_SATELLITE_LAYER);
  if (!layer) throw new Error('La capa no se agregó al mapa.');
  const toy = toyGl();
  layer.onAdd(asMap, toy.gl);
  layer.render(toy.gl, frame(distance, variant));
  return { map, toy, layer };
}

/** Enteros sueltos (sin punto): GLSL no los acepta donde espera float. */
function bareIntegers(source: string): string[] {
  const code = source
    .replace(/\/\/.*$/gm, '')
    .replace(/#version \d+ es/, '')
    .replace(/#define \w+/g, '')
    .replace(/\[\d+\]/g, '');
  return code.match(/(?<![\w.])\d+(?![\w.])/g) ?? [];
}

describe('addIdleSatellites', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('pone una sola capa y un cierre tardío no quita la nueva', () => {
    const { asMap, layers } = toyMap();
    const first = addIdleSatellites(asMap);
    addIdleSatellites(asMap);
    expect(layers.has(IDLE_SATELLITE_LAYER)).toBe(true);
    first.remove();
    expect(layers.has(IDLE_SATELLITE_LAYER)).toBe(true);
  });

  it('al empezar una búsqueda se desvanecen y la capa se quita sola', () => {
    const { asMap, layers } = toyMap();
    addIdleSatellites(asMap).hide();
    vi.advanceTimersByTime(FADE_OUT_S * 1000 - 100);
    expect(layers.has(IDLE_SATELLITE_LAYER)).toBe(true);
    vi.advanceTimersByTime(400);
    expect(layers.has(IDLE_SATELLITE_LAYER)).toBe(false);
  });

  it('con «Menos movimiento» se quitan en el acto', () => {
    const { asMap, layers } = toyMap();
    addIdleSatellites(asMap, { animate: false }).hide();
    expect(layers.has(IDLE_SATELLITE_LAYER)).toBe(false);
  });

  it('se dibujan en una llamada y piden cuadro a ~30 por segundo, sin repetir', () => {
    const { toy, map, layer } = drawOnce(true);
    expect(toy.drawElements).toHaveBeenCalledTimes(1);
    expect(map.triggerRepaint).not.toHaveBeenCalled();
    // Un segundo cuadro antes de que venza el plazo no pide otro.
    layer.render(toy.gl, frame());
    vi.advanceTimersByTime(IDLE_FRAME_MS);
    expect(map.triggerRepaint).toHaveBeenCalledTimes(1);
  });

  it('quietos no piden cuadros', () => {
    const { toy, map } = drawOnce(false);
    expect(toy.drawElements).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(IDLE_FRAME_MS * 10);
    expect(map.triggerRepaint).not.toHaveBeenCalled();
  });

  it('con la cámara cerca o el mapa plano no dibujan ni piden cuadros', () => {
    for (const run of [drawOnce(true, 1.2), drawOnce(true, START_CAMERA_DISTANCE, 'mercator')]) {
      expect(run.toy.drawElements).not.toHaveBeenCalled();
      vi.advanceTimersByTime(IDLE_FRAME_MS * 10);
      expect(run.map.triggerRepaint).not.toHaveBeenCalled();
    }
  });

  it('los que quedan detrás de la Tierra van transparentes', () => {
    const { toy } = drawOnce(false);
    const alphas = toy.uniforms.get('u_alpha') as Float32Array;
    const camera = cameraOver(-99);
    IDLE_ORBITS.forEach((_, index) => {
      expect(alphas[index]).toBeCloseTo(limbVisibility(camera, ...positionOf(index, 0)), 5);
    });
  });

  it('sus shaders escriben los números como flotantes', () => {
    const { toy } = drawOnce(true);
    const vertex = toy.sources.get(VERTEX_SHADER) ?? '';
    const fragment = toy.sources.get(FRAGMENT_SHADER) ?? '';
    expect(vertex).toContain(`u_sat[${String(IDLE_ORBITS.length)}]`);
    expect(bareIntegers(vertex)).toEqual([]);
    expect(bareIntegers(fragment)).toEqual([]);
    expect(`${vertex}\n${fragment}`).not.toMatch(/\bhalf\b/);
  });
});
