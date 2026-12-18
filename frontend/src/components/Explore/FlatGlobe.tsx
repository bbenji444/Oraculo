/**
 * Globo de respaldo cuando el navegador no da gráficos 3D (map/flatGlobe.ts).
 *
 * Se dibuja con el lienzo 2D: la foto de la NASA de la propia Tierra del globo
 * (las teselas de zoom 2 del mismo `earth_*.pmtiles`), las notas con su color
 * y un giro lento. Se puede arrastrar para girarlo. Arriba, un letrero chico
 * dice qué pasa y, si Chrome bloqueó los gráficos, cómo devolverlos.
 *
 * Lo usa `ExplorePage` en lugar del globo 3D cuando este no se pudo armar
 * (y mientras, cada tanto, se vuelve a probar el 3D).
 *
 * No hace: no tiene clics en las notas, capas ni vuelos (eso es del 3D).
 */
import { PMTiles } from 'pmtiles';
import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from 'react';

import { pageBase } from '../../config/api';
import {
  type EarthTexture,
  paintSphere,
  projectPoint,
  type SphereTable,
  sphereTable,
} from '../../map/flatGlobe';
import { newsFeatures } from '../../map/newsLayers';
import type { EarthMode } from '../../map/style';
import type { Article } from '../../services/searches';
import { isResting, useRestStore } from '../../store/rest';
import { useExplorerStore } from '../../store/explorer';

// Zoom de las teselas de la foto: 4 × 4 de 256 px (una Tierra de 1024 px).
const TEXTURE_ZOOM = 2;
const TILE_PX = 256;
// Vista inicial: México al frente, un poco inclinada al norte.
const START_LNG = -100;
const VIEW_LAT = 18;
// Giro lento (grados por segundo) y cuadros por segundo del dibujo.
const SPIN_DEG_PER_S = 4;
const FRAME_MS = 1000 / 30;
// El globo ocupa esta parte del lado menor del espacio libre.
const GLOBE_SHARE = 0.86;
// Radio de los puntos de las notas (px).
const POINT_RADIUS = 4;
// Grados que gira por cada píxel arrastrado.
const DRAG_DEG_PER_PX = 0.35;

interface FlatGlobeProps {
  articles: readonly Article[];
  colors: ReadonlyMap<number, string>;
  /** Lo que tapan los paneles y la consola, en píxeles. */
  insetLeft: number;
  insetRight: number;
  insetBottom: number;
  /** Si Chrome bloqueó los gráficos 3D de la página (solo se arregla cerrándolo). */
  blocked: boolean;
  /** Probar otra vez el globo 3D. */
  onRetry: () => void;
}

/** Baja la foto de la Tierra (zoom 2) y la deja en píxeles. */
async function loadTexture(mode: EarthMode, signal: AbortSignal): Promise<EarthTexture | null> {
  const archive = new PMTiles(`${pageBase()}/tiles/earth_${mode}.pmtiles`);
  const tiles = 2 ** TEXTURE_ZOOM;
  const size = tiles * TILE_PX;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  const jobs: Promise<void>[] = [];
  for (let y = 0; y < tiles; y += 1) {
    for (let x = 0; x < tiles; x += 1) {
      jobs.push(
        archive.getZxy(TEXTURE_ZOOM, x, y, signal).then(async (tile) => {
          if (!tile) return;
          const image = await createImageBitmap(new Blob([tile.data]));
          context.drawImage(image, x * TILE_PX, y * TILE_PX, TILE_PX, TILE_PX);
          image.close();
        }),
      );
    }
  }
  await Promise.all(jobs);
  const { data } = context.getImageData(0, 0, size, size);
  return { width: size, height: size, data };
}

export function FlatGlobe({
  articles,
  colors,
  insetLeft,
  insetRight,
  insetBottom,
  blocked,
  onRetry,
}: FlatGlobeProps) {
  const earth = useExplorerStore((s) => s.earth);
  const still = useExplorerStore((s) => s.motion === 'off');
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState(0);
  const [texture, setTexture] = useState<EarthTexture | null>(null);
  const lngRef = useRef(START_LNG);
  const dragRef = useRef<{ x: number; lng: number } | null>(null);
  const drawRef = useRef<() => void>(() => undefined);
  const points = newsFeatures(articles, colors).features;
  const pointsRef = useRef(points);
  useEffect(() => {
    pointsRef.current = points;
    drawRef.current();
  });

  // Tamaño: el lado menor del espacio libre.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const measure = () => {
      const side = Math.min(box.clientWidth, box.clientHeight) * GLOBE_SHARE;
      setSize(Math.max(0, Math.floor(side)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => {
      observer.disconnect();
    };
  }, []);

  // La foto de la Tierra de día o de noche, como el globo 3D.
  useEffect(() => {
    const controller = new AbortController();
    loadTexture(earth, controller.signal)
      .then((loaded) => {
        if (!controller.signal.aborted) setTexture(loaded);
      })
      .catch(() => {
        // Sin foto (sin red o archivo raro): el océano liso de paintSphere.
      });
    return () => {
      controller.abort();
    };
  }, [earth]);

  // Dibujo y giro.
  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context || size <= 0) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const pixels = Math.floor(size * ratio);
    canvas.width = pixels;
    canvas.height = pixels;
    const table: SphereTable = sphereTable(pixels, VIEW_LAT);
    const image = context.createImageData(pixels, pixels);
    const radius = pixels / 2;
    const draw = () => {
      paintSphere(image.data, table, texture, lngRef.current);
      context.putImageData(image, 0, 0);
      for (const point of pointsRef.current) {
        const [lng, lat] = point.geometry.coordinates;
        const at = projectPoint(lng, lat, [lngRef.current, VIEW_LAT], radius);
        if (!at) continue;
        context.beginPath();
        context.arc(radius + at.x, radius + at.y, POINT_RADIUS * ratio, 0, Math.PI * 2);
        context.fillStyle = point.properties.color;
        context.fill();
        context.lineWidth = ratio;
        context.strokeStyle = '#F8FAFC';
        context.stroke();
      }
    };
    drawRef.current = draw;
    draw();
    let frame = 0;
    let last = 0;
    const step = (now: number) => {
      frame = 0;
      if (still || document.hidden || isResting()) return;
      if (last > 0 && now - last >= FRAME_MS) {
        if (!dragRef.current) lngRef.current -= (SPIN_DEG_PER_S * (now - last)) / 1000;
        draw();
        last = now;
      } else if (last === 0) {
        last = now;
      }
      frame = requestAnimationFrame(step);
    };
    const start = () => {
      if (frame !== 0) return;
      last = 0;
      frame = requestAnimationFrame(step);
    };
    start();
    // Al salir del reposo o volver a la pestaña, sigue girando.
    const unsubscribe = useRestStore.subscribe((state) => {
      if (!state.resting) start();
    });
    document.addEventListener('visibilitychange', start);
    return () => {
      cancelAnimationFrame(frame);
      unsubscribe();
      document.removeEventListener('visibilitychange', start);
      drawRef.current = () => undefined;
    };
  }, [size, texture, still]);

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    dragRef.current = { x: event.clientX, lng: lngRef.current };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    lngRef.current = drag.lng - (event.clientX - drag.x) * DRAG_DEG_PER_PX;
    drawRef.current();
  };
  const onPointerUp = () => {
    dragRef.current = null;
  };

  return (
    <div
      ref={boxRef}
      className="absolute flex items-center justify-center"
      style={{
        left: insetLeft,
        right: insetRight,
        bottom: insetBottom,
        top: 'var(--header-h)',
      }}
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="Globo con las notas (vista sin gráficos 3D)"
        className="cursor-grab touch-none rounded-full active:cursor-grabbing"
        style={{
          width: size,
          height: size,
          boxShadow: '0 0 60px 6px rgb(56 189 248 / 0.18)',
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      />
      <div
        role="status"
        className="hud-panel absolute top-3 left-1/2 flex -translate-x-1/2 items-center gap-3 px-3 py-1.5 text-[11px] text-slate-300"
      >
        <span>
          {blocked
            ? 'Chrome apagó los gráficos 3D: ciérralo por completo y vuelve a abrirlo.'
            : 'Vista sin 3D · recuperando el globo 3D…'}
        </span>
        <button type="button" onClick={onRetry} className="hud-btn">
          Reintentar 3D
        </button>
      </div>
    </div>
  );
}
