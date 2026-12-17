/**
 * Motor del muro (Fases 9.1 y 9.6, ADR-0102): MapLibre puro, sin dependencias nuevas.
 *
 * - **Arcos de luz:** una capa propia (`CustomLayerInterface`, modo 3D) que
 *   dibuja cada arco como una cinta en pantalla, levantada sobre el globo con
 *   las piezas del preludio de MapLibre (`projectToSphere` y
 *   `globeComputeClippingZ`, que recorta lo que queda detrás del horizonte) y
 *   con la altura en las unidades de cada proyección (`projectArc`). El brillo
 *   es un halo aditivo en el shader y un pulso de luz recorre cada arco. Los
 *   sugeridos van punteados.
 * - **Nodos:** dos capas de círculo de MapLibre: halo difuso que late y núcleo
 *   con borde del color del estatus legal.
 *
 * API del preludio verificada en `maplibre-gl@6.14.0` instalado
 * (`CustomRenderMethodInput.shaderData` y `defaultProjectionData`).
 *
 * En la 9.6 pasó del laboratorio al producto: dibuja cualquier `WallCase`
 * (`wall.ts`), se actualiza sin recrear capas (realce del nodo elegido,
 * constelación) y deja de pedir cuadros cuando nadie mueve el globo
 * (ADR-0102, punto 5.4: calor y batería).
 *
 * No hace: no mueve la cámara (`orbit.ts` en Explorar, `labScript.ts` en el
 * laboratorio).
 */
import {
  type CustomLayerInterface,
  type CustomRenderMethodInput,
  type Map as MapLibreMap,
  MercatorCoordinate,
} from 'maplibre-gl';

import { arcPath, metersInMercatorUnits } from './geometry';
import {
  addNodeLabels,
  MURO_SOURCE,
  type MuroEngine,
  removeNodeSource,
  setNodeData,
} from './labels';
import type { WallCase } from './types';
import { isResting, useRestStore } from '../../store/rest';

const ARCS_LAYER = 'muro-arcs';
const HALO_LAYER = 'muro-node-halo';
// Capa de los núcleos: la que se consulta al hacer clic en un nodo.
export const WALL_NODE_LAYER = 'muro-node-core';
const CORE_LAYER = WALL_NODE_LAYER;
// Puntos por arco: 48 bastan para que CDMX–Cancún se vea curvo y no se corte
// en el horizonte (la documentación de MapLibre pide subdividir).
const ARC_SAMPLES = 48;
// Ancho de la cinta en píxeles CSS con confianza 1: el núcleo ocupa el centro y
// el resto es halo. Bajó de 14 a 10 en la 9.6 (ADR-0102, punto 5.3: los arcos
// eran más de la mitad del costo de GPU del muro).
const RIBBON_WIDTH_PX = 10;
// Sin movimiento del globo durante este tiempo, el muro deja de animarse.
export const IDLE_AFTER_MS = 4000;
// El halo de los nodos late a 30 cuadros por segundo: suficiente y barato.
const PULSE_FRAME_MS = 1000 / 30;
const ARC_CONFIRMED_COLOR: [number, number, number] = [0.49, 0.83, 0.99];
const ARC_SUGGESTED_COLOR: [number, number, number] = [0.8, 0.84, 0.9];

// Proyección de los arcos. MapLibre cambia de variante según el zoom
// (`shaderData.variantName`): "globe" hasta ~12 y "mercator" de ahí en
// adelante, y entre ~11 y 12 mezcla el globo con el plano. La altura va en
// metros sobre la esfera, pero en el plano (la variante "mercator" y la matriz
// de respaldo de la mezcla) va en unidades Mercator, como dicen los tipos de
// `CustomRenderMethodInput`. `projectTileWithElevation` usa el mismo número
// para las dos, así que a zoom 14 los arcos salían disparados hacia arriba y
// entre 11 y 12 se veían rectos. Por eso la mezcla se hace aquí, con las piezas
// del preludio (`projectToSphere`, `globeComputeClippingZ`) y la misma
// regla que `interpolateProjection` de maplibre-gl 6.14. Cada vértice trae
// las dos alturas: en metros (`a_elev`) y en unidades Mercator
// (`a_elev_flat`, de `metersInMercatorUnits`).

// Umbral `z_globeness_threshold` de `interpolateProjection`: por debajo de esa
// mezcla el plano no recorta nada detrás del horizonte.
const Z_GLOBENESS_THRESHOLD = 0.2;
const VERTEX = `
in vec2 a_pos;
in vec2 a_prev;
in vec2 a_next;
in vec3 a_elev;
in vec3 a_elev_flat;
in vec2 a_side_t;
in vec4 a_color;
in vec2 a_meta;
uniform vec2 u_viewport;
uniform float u_width;
out float v_side;
out float v_t;
out vec4 v_color;
out vec2 v_meta;
vec4 projectArc(vec2 mercator, float meters, float flatElevation) {
#ifdef GLOBE
  vec3 elevated = projectToSphere(mercator) * (1.0 + meters / GLOBE_RADIUS);
  vec4 globePosition = u_projection_matrix * vec4(elevated, 1.0);
  globePosition.z = globeComputeClippingZ(elevated) * globePosition.w;
  if (u_projection_transition > 0.999) return globePosition;
  vec4 flatPosition = u_projection_fallback_matrix * vec4(mercator, flatElevation, 1.0);
  vec4 result = globePosition;
  result.xyw = mix(flatPosition.xyw, globePosition.xyw, u_projection_transition);
  float globeness = (u_projection_transition - ${Z_GLOBENESS_THRESHOLD.toFixed(1)}) / ${(1 - Z_GLOBENESS_THRESHOLD).toFixed(1)};
  result.z = mix(0.0, globePosition.z, clamp(globeness, 0.0, 1.0));
  return result;
#else
  return u_projection_matrix * vec4(mercator, flatElevation, 1.0);
#endif
}
void main() {
  vec4 cur = projectArc(a_pos, a_elev.x, a_elev_flat.x);
  vec4 prev = projectArc(a_prev, a_elev.y, a_elev_flat.y);
  vec4 next = projectArc(a_next, a_elev.z, a_elev_flat.z);
  vec2 sp = prev.xy / prev.w * u_viewport;
  vec2 sn = next.xy / next.w * u_viewport;
  vec2 dir = normalize(sn - sp + vec2(1e-6, 0.0));
  vec2 normal = vec2(-dir.y, dir.x);
  // Grosor según la confianza (plan §9.5): de 45 % a 100 % del ancho.
  cur.xy += normal * a_side_t.x * u_width * (0.45 + 0.55 * a_color.a) / u_viewport * cur.w;
  gl_Position = cur;
  v_side = a_side_t.x;
  v_t = a_side_t.y;
  v_color = a_color;
  v_meta = a_meta;
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in float v_side;
in float v_t;
in vec4 v_color;
in vec2 v_meta;
uniform float u_time;
out vec4 fragColor;
void main() {
  float d = abs(v_side);
  float core = 1.0 - smoothstep(0.0, 0.2, d);
  float halo = exp(-d * d * 6.0) * 0.4;
  float travel = fract(u_time * 0.22 + v_meta.x);
  float pulse = exp(-pow((v_t - travel) * 16.0, 2.0));
  float dash = v_meta.y > 0.5 ? 1.0 : step(0.45, fract(v_t * 22.0));
  float a = (core * (0.45 + 0.55 * v_color.a) + halo * v_color.a + pulse * (core + halo)) * dash;
  fragColor = vec4(v_color.rgb * a, a);
}`;

interface ArcBuffers {
  vao: WebGLVertexArrayObject;
  buffers: WebGLBuffer[];
  indexCount: number;
}

/** Geometría de cintas: 2 vértices por punto del arco (un lado y el otro). */
export function arcRibbons(wall: WallCase, samples = ARC_SAMPLES) {
  const byId = new Map(wall.nodes.map((node) => [node.id, node]));
  const floats: number[] = [];
  const indices: number[] = [];
  let vertex = 0;
  wall.links.forEach((link, linkIndex) => {
    const a = byId.get(link.from);
    const b = byId.get(link.to);
    if (!a || !b) return;
    const path = arcPath([a.lng, a.lat], [b.lng, b.lat], samples).map(([lng, lat, h]) => {
      const m = MercatorCoordinate.fromLngLat([lng, lat]);
      return [m.x, m.y, h, metersInMercatorUnits(lat, h)] as const;
    });
    const color = link.confirmed ? ARC_CONFIRMED_COLOR : ARC_SUGGESTED_COLOR;
    // Fase del pulso distinta por arco: no laten todos al mismo tiempo.
    const phase = (linkIndex * 0.618) % 1;
    path.forEach((point, i) => {
      const prev = path[Math.max(0, i - 1)] ?? point;
      const next = path[Math.min(path.length - 1, i + 1)] ?? point;
      for (const side of [-1, 1]) {
        floats.push(
          point[0],
          point[1],
          prev[0],
          prev[1],
          next[0],
          next[1],
          point[2],
          prev[2],
          next[2],
          point[3],
          prev[3],
          next[3],
          side,
          i / (path.length - 1),
          ...color,
          link.confidence,
          phase,
          link.confirmed ? 1 : 0,
        );
      }
      if (i < path.length - 1) {
        const base = vertex + i * 2;
        indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }
    });
    vertex += path.length * 2;
  });
  return { floats: new Float32Array(floats), indices: new Uint32Array(indices) };
}

// Atributos por vértice en el arreglo intercalado (nombre, componentes).
const ATTRIBUTES: [string, number][] = [
  ['a_pos', 2],
  ['a_prev', 2],
  ['a_next', 2],
  ['a_elev', 3],
  ['a_elev_flat', 3],
  ['a_side_t', 2],
  ['a_color', 4],
  ['a_meta', 2],
];
const STRIDE_FLOATS = ATTRIBUTES.reduce((sum, [, size]) => sum + size, 0);

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('WebGL no pudo crear el shader de arcos.');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(`Shader de arcos: ${gl.getShaderInfoLog(shader) ?? 'error'}`);
  }
  return shader;
}

/** Capa propia de arcos de luz (opción A del ADR-0102). */
class ArcGlowLayer implements CustomLayerInterface {
  readonly id = ARCS_LAYER;
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;
  private map: MapLibreMap | null = null;
  private program: WebGLProgram | null = null;
  private programKey = '';
  private geometry: ArcBuffers | null = null;
  private wall: WallCase;
  // Los datos cambiaron: se vuelven a subir a la GPU en el siguiente cuadro.
  private dirty = false;
  /** Hasta cuándo se anima (el motor lo extiende con cada movimiento). */
  activeUntil = 0;

  constructor(wall: WallCase) {
    this.wall = wall;
  }

  setCase(wall: WallCase): void {
    this.wall = wall;
    this.dirty = true;
    this.map?.triggerRepaint();
  }

  private upload(gl: WebGL2RenderingContext, geometry: ArcBuffers): void {
    const { floats, indices } = arcRibbons(this.wall);
    gl.bindBuffer(gl.ARRAY_BUFFER, geometry.buffers[0] ?? null);
    gl.bufferData(gl.ARRAY_BUFFER, floats, gl.STATIC_DRAW);
    gl.bindVertexArray(geometry.vao);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, geometry.buffers[1] ?? null);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    geometry.indexCount = indices.length;
  }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
    this.map = map;
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    const ibo = gl.createBuffer();
    this.geometry = { vao, buffers: [vbo, ibo], indexCount: 0 };
    this.upload(gl, this.geometry);
  }

  private ensureProgram(gl: WebGL2RenderingContext, args: CustomRenderMethodInput): WebGLProgram {
    const { shaderData } = args;
    if (this.program && this.programKey === shaderData.variantName) return this.program;
    const vertex = `#version 300 es\n${shaderData.vertexShaderPrelude}\n${shaderData.define}\n${VERTEX}`;
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, vertex));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`Programa de arcos: ${gl.getProgramInfoLog(program) ?? 'error'}`);
    }
    // Los atributos se enlazan una vez por programa en el VAO.
    if (this.geometry) {
      gl.bindVertexArray(this.geometry.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.geometry.buffers[0] ?? null);
      let offset = 0;
      for (const [name, size] of ATTRIBUTES) {
        const location = gl.getAttribLocation(program, name);
        if (location >= 0) {
          gl.enableVertexAttribArray(location);
          gl.vertexAttribPointer(location, size, gl.FLOAT, false, STRIDE_FLOATS * 4, offset * 4);
        }
        offset += size;
      }
      gl.bindVertexArray(null);
    }
    this.program = program;
    this.programKey = shaderData.variantName;
    return program;
  }

  render(gl: WebGL2RenderingContext, args: CustomRenderMethodInput): void {
    const geometry = this.geometry;
    if (!geometry || !this.map) return;
    if (this.dirty) {
      this.upload(gl, geometry);
      this.dirty = false;
    }
    if (geometry.indexCount === 0) return;
    const program = this.ensureProgram(gl, args);
    const projection = args.defaultProjectionData;
    const uniform = (name: string) => gl.getUniformLocation(program, name);
    gl.useProgram(program);
    // La matriz puede venir en doble precisión; WebGL pide Float32.
    gl.uniformMatrix4fv(
      uniform('u_projection_matrix'),
      false,
      new Float32Array(projection.mainMatrix),
    );
    gl.uniform4f(uniform('u_projection_tile_mercator_coords'), ...projection.tileMercatorCoords);
    gl.uniform4f(uniform('u_projection_clipping_plane'), ...projection.clippingPlane);
    gl.uniform1f(uniform('u_projection_transition'), projection.projectionTransition);
    gl.uniformMatrix4fv(
      uniform('u_projection_fallback_matrix'),
      false,
      new Float32Array(projection.fallbackMatrix),
    );
    const canvas = this.map.getCanvas();
    gl.uniform2f(uniform('u_viewport'), canvas.width, canvas.height);
    gl.uniform1f(uniform('u_width'), RIBBON_WIDTH_PX * this.map.getPixelRatio());
    gl.uniform1f(uniform('u_time'), performance.now() / 1000);
    gl.enable(gl.BLEND);
    // Mezcla aditiva: el brillo suma luz sobre el mapa oscuro.
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.bindVertexArray(geometry.vao);
    gl.drawElements(gl.TRIANGLES, geometry.indexCount, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null);
    // El pulso de luz recorre los arcos mientras alguien usa el globo; quieto,
    // se deja de pedir cuadros (ADR-0102, punto 5.4).
    if (performance.now() < this.activeUntil) this.map.triggerRepaint();
  }

  onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext): void {
    if (this.geometry) {
      gl.deleteVertexArray(this.geometry.vao);
      for (const buffer of this.geometry.buffers) gl.deleteBuffer(buffer);
    }
    if (this.program) gl.deleteProgram(this.program);
    this.geometry = null;
    this.program = null;
    this.map = null;
  }
}

// Radio del halo de los nodos: base y latido (px).
const HALO_BASE_PX = 14;
const HALO_PULSE_PX = 5;
// El nodo elegido late más grande (plan §9.5: "el seleccionado late más fuerte").
const SELECTED_EXTRA_PX = 9;

/**
 * Dibuja un muro sobre el globo.
 *
 * @param map Mapa ya cargado.
 * @param wall Nodos y arcos a dibujar.
 * @returns Cómo actualizarlo o quitarlo.
 */
export function addWall(map: MapLibreMap, wall: WallCase): MuroEngine {
  addNodeLabels(map, wall);
  const arcs = new ArcGlowLayer(wall);
  map.addLayer(arcs);
  map.addLayer({
    id: HALO_LAYER,
    type: 'circle',
    source: MURO_SOURCE,
    paint: {
      'circle-radius': HALO_BASE_PX,
      'circle-color': ['get', 'color'],
      'circle-blur': 1,
      'circle-opacity': ['*', 0.55, ['get', 'focus']],
    },
  });
  map.addLayer({
    id: CORE_LAYER,
    type: 'circle',
    source: MURO_SOURCE,
    paint: {
      'circle-radius': ['case', ['get', 'selected'], 8, 5.5],
      'circle-color': ['get', 'color'],
      'circle-opacity': ['max', 0.35, ['get', 'focus']],
      'circle-stroke-width': ['case', ['get', 'selected'], 3, 2],
      'circle-stroke-color': ['get', 'ring'],
      'circle-stroke-opacity': ['max', 0.35, ['get', 'focus']],
    },
  });
  const wake = () => {
    arcs.activeUntil = performance.now() + IDLE_AFTER_MS;
    map.triggerRepaint();
  };
  map.on('move', wake);
  wake();
  let frame = 0;
  let last = 0;
  const pulse = (now: number) => {
    // En reposo (store/rest.ts) el halo se queda quieto; al despertar sigue.
    if (isResting()) return;
    frame = requestAnimationFrame(pulse);
    if (now - last < PULSE_FRAME_MS || now > arcs.activeUntil) return;
    last = now;
    const beat = HALO_BASE_PX + HALO_PULSE_PX * Math.sin(now / 450);
    map.setPaintProperty(HALO_LAYER, 'circle-radius', [
      'case',
      ['get', 'selected'],
      beat + SELECTED_EXTRA_PX,
      beat,
    ]);
  };
  frame = requestAnimationFrame(pulse);
  const unsubscribeRest = useRestStore.subscribe(({ resting }, previous) => {
    if (resting || !previous.resting) return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(pulse);
  });
  return {
    update: (next: WallCase) => {
      setNodeData(map, next);
      arcs.setCase(next);
      wake();
    },
    remove: () => {
      cancelAnimationFrame(frame);
      unsubscribeRest();
      map.off('move', wake);
      removeNodeSource(map, [ARCS_LAYER, HALO_LAYER, CORE_LAYER]);
    },
  };
}
