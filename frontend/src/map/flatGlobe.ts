/**
 * Globo de respaldo sin gráficos 3D (Benji, 17/12/2026: «por nada del mundo
 * nos puede pasar que estamos en una presentación y el globo 3D no está
 * cargando»).
 *
 * Cuando la tarjeta de video se reinicia, Chrome puede apagar los gráficos 3D
 * de la página («Web page caused context loss and was blocked») y no los
 * devuelve al recargar: solo cerrando Chrome por completo. MapLibre no se
 * puede dibujar sin ellos. Este globo se dibuja con el lienzo 2D (que no
 * depende de la tarjeta de video): la foto de la NASA de la propia Tierra
 * del globo, pegada a una esfera píxel por píxel, con los puntos de las notas.
 *
 * Aquí solo hay matemáticas y lógica pura (se prueban sin navegador); el
 * dibujo y el bucle están en `components/Explore/FlatGlobe.tsx`.
 *
 * No hace: no reemplaza al globo 3D cuando sí hay gráficos (es solo la red).
 */

const DEGREES = Math.PI / 180;
// Lo más al norte o al sur que llega el mapa de MapLibre (Mercator).
const MERCATOR_MAX_LAT = 85.0511;

/** Tabla de la esfera para un tamaño y una inclinación: se arma una vez. */
export interface SphereTable {
  /** Lado del cuadro en píxeles (la esfera lo llena). */
  size: number;
  /** Fila de la textura de cada píxel (0..1, Mercator); -1 fuera de la esfera. */
  row: Float32Array;
  /** Longitud de cada píxel respecto al centro, en grados. */
  dLng: Float32Array;
  /** Luz de cada píxel (1 al centro, más oscuro en la orilla). */
  shade: Float32Array;
}

/**
 * Fila de la textura (Mercator, 0 arriba y 1 abajo) de una latitud.
 *
 * @example mercatorRow(0) // 0.5
 */
export function mercatorRow(lat: number): number {
  const phi = Math.max(-MERCATOR_MAX_LAT, Math.min(MERCATOR_MAX_LAT, lat)) * DEGREES;
  return (1 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / Math.PI) / 2;
}

/**
 * Arma la tabla de la esfera vista desde la latitud `lat0`.
 *
 * Girar el globo solo cambia la longitud del centro: cada cuadro suma esa
 * longitud a `dLng`, sin volver a hacer trigonometría por píxel.
 *
 * @param size Lado en píxeles.
 * @param lat0 Latitud del centro de la vista (inclinación).
 */
export function sphereTable(size: number, lat0: number): SphereTable {
  const total = size * size;
  const row = new Float32Array(total).fill(-1);
  const dLng = new Float32Array(total);
  const shade = new Float32Array(total);
  const radius = size / 2;
  const phi0 = lat0 * DEGREES;
  const sin0 = Math.sin(phi0);
  const cos0 = Math.cos(phi0);
  for (let py = 0; py < size; py += 1) {
    const y = (radius - py - 0.5) / radius;
    for (let px = 0; px < size; px += 1) {
      const x = (px + 0.5 - radius) / radius;
      const rho2 = x * x + y * y;
      if (rho2 > 1) continue;
      // Proyección ortográfica inversa (esfera de radio 1).
      const z = Math.sqrt(1 - rho2);
      const lat = Math.asin(z * sin0 + y * cos0) / DEGREES;
      const lng = Math.atan2(x, z * cos0 - y * sin0) / DEGREES;
      const i = py * size + px;
      row[i] = mercatorRow(lat);
      dLng[i] = lng;
      // Luz suave: la orilla se oscurece como en el globo de verdad.
      shade[i] = 0.55 + 0.45 * Math.pow(z, 0.6);
    }
  }
  return { size, row, dLng, shade };
}

/** Foto de la Tierra en Mercator (la de las teselas de la NASA). */
export interface EarthTexture {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

// Color del mar mientras llega la foto (el mismo océano oscuro del globo).
const OCEAN: [number, number, number] = [12, 34, 58];

/**
 * Pinta la esfera en `out` (RGBA, `size × size`) con el centro en `lng0`.
 *
 * @param out Píxeles de destino (de un `ImageData`).
 * @param table Tabla de `sphereTable`.
 * @param texture Foto de la Tierra; sin ella, un océano liso.
 * @param lng0 Longitud del centro de la vista.
 */
export function paintSphere(
  out: Uint8ClampedArray,
  table: SphereTable,
  texture: EarthTexture | null,
  lng0: number,
): void {
  const { row, dLng, shade } = table;
  const total = table.size * table.size;
  for (let i = 0; i < total; i += 1) {
    const o = i * 4;
    const r = row[i] ?? -1;
    if (r < 0) {
      out[o + 3] = 0;
      continue;
    }
    const light = shade[i] ?? 1;
    let red = OCEAN[0];
    let green = OCEAN[1];
    let blue = OCEAN[2];
    if (texture) {
      let u = ((dLng[i] ?? 0) + lng0 + 180) / 360;
      u -= Math.floor(u);
      const tx = Math.min(texture.width - 1, Math.floor(u * texture.width));
      const ty = Math.min(texture.height - 1, Math.floor(r * texture.height));
      const t = (ty * texture.width + tx) * 4;
      red = texture.data[t] ?? red;
      green = texture.data[t + 1] ?? green;
      blue = texture.data[t + 2] ?? blue;
    }
    out[o] = red * light;
    out[o + 1] = green * light;
    out[o + 2] = blue * light;
    out[o + 3] = 255;
  }
}

/**
 * Dónde cae un punto en el globo plano, o `null` si queda del otro lado.
 *
 * @param lng Longitud del punto.
 * @param lat Latitud del punto.
 * @param center Centro de la vista `[lng0, lat0]`.
 * @param radius Radio del globo en píxeles.
 * @returns `{ x, y }` desde el centro del globo (y hacia abajo).
 * @example projectPoint(0, 0, [0, 0], 100) // { x: 0, y: 0 }
 */
export function projectPoint(
  lng: number,
  lat: number,
  center: [number, number],
  radius: number,
): { x: number; y: number } | null {
  const [lng0, lat0] = center;
  const dLng = (lng - lng0) * DEGREES;
  const phi = lat * DEGREES;
  const phi0 = lat0 * DEGREES;
  const facing = Math.sin(phi0) * Math.sin(phi) + Math.cos(phi0) * Math.cos(phi) * Math.cos(dLng);
  if (facing < 0) return null;
  const x = Math.cos(phi) * Math.sin(dLng);
  const y = Math.cos(phi0) * Math.sin(phi) - Math.sin(phi0) * Math.cos(phi) * Math.cos(dLng);
  return { x: x * radius, y: -y * radius };
}

// Rearmar el globo 3D tras perder los gráficos: hasta 3 veces en 5 minutos
// (lo mismo que el localizador). Si el navegador los sigue apagando, el globo
// plano, y se vuelve a probar el 3D de vez en cuando.
export const MAX_GLOBE_REBUILDS = 3;
export const GLOBE_REBUILD_WINDOW_MS = 5 * 60 * 1000;

/**
 * Si todavía se puede rearmar el globo 3D.
 *
 * @param history Cuándo se rearmó antes (ms).
 * @param now Ahora (ms).
 * @returns `ok` y la historia ya sin los intentos viejos (con este, si `ok`).
 * @example canRebuild([], 0) // { ok: true, history: [0] }
 */
export function canRebuild(
  history: readonly number[],
  now: number,
): { ok: boolean; history: number[] } {
  const recent = history.filter((at) => now - at < GLOBE_REBUILD_WINDOW_MS);
  if (recent.length >= MAX_GLOBE_REBUILDS) return { ok: false, history: recent };
  return { ok: true, history: [...recent, now] };
}

/**
 * Si el navegador da gráficos 3D a la página ahora mismo.
 *
 * Pide un contexto WebGL 2 en un lienzo suelto y lo suelta enseguida (no se
 * queda ocupando la tarjeta de video). Si Chrome bloqueó la página, no da
 * ninguno.
 *
 * @param canvas Lienzo de prueba (las pruebas pasan uno falso).
 */
export function webglAvailable(
  canvas: Pick<HTMLCanvasElement, 'getContext'> = document.createElement('canvas'),
): boolean {
  try {
    const gl = canvas.getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    // Algunos navegadores lanzan en lugar de devolver null: igual, sin 3D.
    return false;
  }
}

/**
 * Suelta los gráficos 3D de un lienzo, para que la tarjeta de video quede
 * libre al recargar o salir de la página (si no, Chrome los suelta tarde y
 * el globo nuevo puede quedarse sin memoria).
 *
 * @param canvas Lienzo del globo o del fondo.
 */
export function releaseWebgl(canvas: HTMLCanvasElement): void {
  try {
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    // La página ya se va: si no se puede soltar, Chrome lo hará solo.
  }
}
