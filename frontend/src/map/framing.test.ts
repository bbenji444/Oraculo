import { describe, expect, it } from 'vitest';

import {
  ARTICLE_ZOOM,
  AURA_FULL_ZOOM,
  AURA_GONE_ZOOM,
  auraOpacity,
  articleOffset,
  articleZoom,
  CALLOUT_WIDTH,
  calloutWidth,
  columnInTheWay,
  DESKTOP_ARTICLE_OFFSET,
  domeCamera,
  DOME_TILT_ZOOM_OUT,
  flyPadding,
  frameZoom,
  GLOBE_FILL_SHARE,
  GLOBE_PORTRAIT_WIDTH_SHARE,
  OVERVIEW_MAX_ZOOM,
  OVERVIEW_MIN_ZOOM,
  OVERVIEW_CLOSE_ZOOM,
  overviewDiameter,
  overviewRefitZoom,
  overviewZoom,
  overviewPadding,
  GLOBE_EXPAND_ZOOM,
  GLOBE_FRAME_MAX_ZOOM,
  globeCamera,
  globeOutline,
  MIN_FRAME_PX,
  MIN_FRAME_ZOOM,
  PANEL_CLEARANCE_PX,
  ringAround,
  WORLD_DETAIL_MAX_ZOOM,
} from './framing';
import { MAX_SPIN_ZOOM } from './spin';
import { LABELS_MIN_ZOOM } from './style';

const DEG = Math.PI / 180;

const LAPTOP = { width: 1366, height: 650 };
const PHONE = { width: 375, height: 812 };

describe('márgenes al volar a una región', () => {
  it('en escritorio deja libre el panel abierto, y nada de gráficas a la derecha', () => {
    const open = flyPadding(LAPTOP, true);
    const closed = flyPadding(LAPTOP, false);

    expect(open.left).toBe(PANEL_CLEARANCE_PX);
    expect(open.right).toBeLessThan(open.left);
    expect(closed.left).toBe(closed.right);
  });

  it('en celular los márgenes caben en la pantalla (antes sumaban 760 px)', () => {
    const padding = flyPadding(PHONE, true);

    expect(padding.left + padding.right).toBeLessThanOrEqual(PHONE.width - MIN_FRAME_PX);
    expect(padding.top + padding.bottom).toBeLessThanOrEqual(PHONE.height - MIN_FRAME_PX);
  });

  it('en el Centro de mando no aparta la columna del diseño 2 aunque siga «abierta»', () => {
    // Antes se apartaba y el vuelo a Argentina caía 25° al oeste y más lejos
    // (Benji, 28/10/2026: «en vez de acercarse… se aleja»).
    expect(columnInTheWay({ mando: true, reservedPx: 0, panelOpen: true })).toBe(false);
    expect(columnInTheWay({ mando: false, reservedPx: 0, panelOpen: true })).toBe(true);
    expect(columnInTheWay({ mando: false, reservedPx: 400, panelOpen: true })).toBe(false);

    const free = { width: 1600, height: 588 };
    const argentina: [number, number, number, number] = [-73.57, -55.05, -53.66, -21.79];
    const camera = globeCamera(argentina, free, flyPadding(free, false), 6);
    const apart = globeCamera(argentina, free, flyPadding(free, true), 6);
    expect(Math.abs(camera.center[0] - -63.6)).toBeLessThan(1);
    expect(camera.zoom).toBeGreaterThan(apart.zoom + 0.3);
    // Con los márgenes cortos del Centro de mando el país se ve más de cerca.
    const close = globeCamera(argentina, free, flyPadding(free, false, true), 6);
    expect(close.zoom).toBeGreaterThan(camera.zoom + 0.15);
  });

  it('en una ventana muy baja los márgenes se reducen en proporción', () => {
    const padding = flyPadding({ width: 1000, height: 300 }, true);

    expect(padding.top + padding.bottom).toBeLessThanOrEqual(300 - MIN_FRAME_PX);
    expect(padding.top).toBeGreaterThan(0);
    expect(padding.bottom).toBeGreaterThan(padding.top);
  });
});

describe('nota elegida', () => {
  it('en escritorio el punto va a la izquierda; en celular, abajo y al centro', () => {
    expect(articleOffset(LAPTOP)).toEqual(DESKTOP_ARTICLE_OFFSET);
    const [x, y] = articleOffset(PHONE);

    expect(x).toBe(0);
    expect(y).toBeGreaterThan(0);
  });

  it('la ficha se angosta solo si no cabe', () => {
    expect(calloutWidth(LAPTOP)).toBe(CALLOUT_WIDTH);
    expect(calloutWidth({ width: 320, height: 640 })).toBe(296);
  });
});

describe('encuadre en el globo', () => {
  const screen = { width: 1920, height: 879 };
  const padding = flyPadding(screen, true);
  const rad = Math.PI / 180;

  /** Dónde cae el rectángulo en pantalla con esa cámara (vista ortográfica). */
  function project(
    box: [number, number, number, number],
    camera: { center: number[]; zoom: number },
  ) {
    const [lng0 = 0, lat0 = 0] = camera.center;
    const radius = (512 * 2 ** camera.zoom) / (2 * Math.PI * Math.cos(lat0 * rad));
    const [west, south, east, north] = box;
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i <= 16; i += 1) {
      const t = i / 16;
      for (const [lng, lat] of [
        [west + (east - west) * t, south],
        [west + (east - west) * t, north],
        [west, south + (north - south) * t],
        [east, south + (north - south) * t],
      ] as const) {
        const dl = (lng - lng0) * rad;
        xs.push(screen.width / 2 + radius * Math.cos(lat * rad) * Math.sin(dl));
        ys.push(
          screen.height / 2 -
            radius *
              (Math.cos(lat0 * rad) * Math.sin(lat * rad) -
                Math.sin(lat0 * rad) * Math.cos(lat * rad) * Math.cos(dl)),
        );
      }
    }
    return {
      left: Math.min(...xs),
      right: Math.max(...xs),
      top: Math.min(...ys),
      bottom: Math.max(...ys),
    };
  }

  it('en una región chica da lo mismo que el mapa plano (Jalisco ≈ 6.9)', () => {
    const camera = globeCamera([-105.7, 18.9, -101.5, 22.75], screen, padding, 7);

    expect(camera.zoom).toBeGreaterThan(6.8);
    expect(camera.zoom).toBeLessThan(7);
  });

  it('la región queda dentro del espacio libre, también en un país grande', () => {
    // Canadá y Rusia se salían ~30 px al desplazar la imagen en vez de la cámara.
    for (const box of [
      [-141, 41.7, -52.6, 83.1],
      [27.3, 41.2, 180, 81.3],
      [-105.7, 18.9, -101.5, 22.75],
    ] as const) {
      const camera = globeCamera([...box], screen, padding, 7);
      const onScreen = project([...box], camera);

      expect(onScreen.left).toBeGreaterThanOrEqual(padding.left - 1);
      expect(onScreen.right).toBeLessThanOrEqual(screen.width - padding.right + 1);
      expect(onScreen.top).toBeGreaterThanOrEqual(padding.top - 1);
      expect(onScreen.bottom).toBeLessThanOrEqual(screen.height - padding.bottom + 1);
    }
  });

  it('una región mediana queda centrada en el espacio libre', () => {
    // En países del tamaño de Rusia el centro puede quedar ~100 px corrido
    // (la esfera se ve de lado), pero siempre completo.
    for (const box of [
      [-105.7, 18.9, -101.5, 22.75],
      [-4.8, 41.4, 9.6, 51.1],
    ] as const) {
      const onScreen = project([...box], globeCamera([...box], screen, padding, 7));
      const freeX = (padding.left + screen.width - padding.right) / 2;
      const freeY = (padding.top + screen.height - padding.bottom) / 2;

      expect(Math.abs((onScreen.left + onScreen.right) / 2 - freeX)).toBeLessThan(20);
      expect(Math.abs((onScreen.top + onScreen.bottom) / 2 - freeY)).toBeLessThan(20);
    }
  });

  it('un punto se acerca al zoom máximo y queda en el espacio libre', () => {
    const camera = globeCamera([-99.13, 19.43, -99.13, 19.43], screen, padding, 14);
    const onScreen = project([-99.13, 19.43, -99.13, 19.43], camera);

    expect(camera.zoom).toBe(14);
    expect(onScreen.left).toBeCloseTo((padding.left + screen.width - padding.right) / 2, 0);
  });

  it('Canadá no se centra en el Ártico ni se aleja de más', () => {
    // cameraForBounds de MapLibre: centro a 70.8° N y zoom 1.69.
    const camera = globeCamera([-141, 41.7, -52.6, 83.1], screen, padding, 6);

    expect(camera.center[1]).toBeGreaterThan(50);
    expect(camera.center[1]).toBeLessThan(66);
    expect(camera.zoom).toBeGreaterThan(2);
  });

  it('Francia continental se acerca; una región que cruza el meridiano 180 también', () => {
    const france = globeCamera([-4.8, 41.4, 9.6, 51.1], screen, padding, 6);
    const fiji = globeCamera([176, -20, -178, -15], screen, padding, 6);

    expect(france.zoom).toBeGreaterThan(4.5);
    expect(Math.abs(fiji.center[0])).toBeGreaterThan(175);
    expect(fiji.zoom).toBeGreaterThan(4);
  });

  it('nunca pasa del zoom máximo del nivel', () => {
    expect(globeCamera([-99.2, 19.3, -99.1, 19.4], screen, padding, 7).zoom).toBe(7);
  });

  it('el mundo entero muestra el globo completo en el espacio libre', () => {
    const freeHeight = screen.height - padding.top - padding.bottom;
    const wholeGlobe = Math.log2(((freeHeight / 2) * 2 * Math.PI) / 512);

    const world = globeCamera([-180, -85, 180, 85], screen, padding, 6).zoom;

    expect(world).toBeLessThanOrEqual(wholeGlobe);
    expect(world).toBeGreaterThan(wholeGlobe - 0.1);
    expect(globeCamera([-180, -85, 180, 85], { width: 300, height: 260 }, padding, 6).zoom).toBe(
      MIN_FRAME_ZOOM,
    );
  });
});

describe('zoom al volar a una nota', () => {
  const CDMX = [-99.13, 19.43] as const;
  const PARIS = [2.35, 48.86] as const;

  it('depende solo de la precisión, no de dónde esté la cámara', () => {
    expect(articleZoom('locality', ...CDMX)).toBe(ARTICLE_ZOOM.locality);
    expect(articleZoom('municipality', ...CDMX)).toBeGreaterThan(articleZoom('state', ...CDMX));
    expect(articleZoom('state', ...CDMX)).toBeGreaterThan(articleZoom('country', ...CDMX));
    expect(articleZoom('unknown', ...CDMX)).toBe(ARTICLE_ZOOM.state);
  });

  it('fuera de México no se acerca más de lo que alcanza el mapa del mundo', () => {
    // París a zoom 11 quedaba vacío: el detalle de calles solo es de México.
    expect(articleZoom('locality', ...PARIS)).toBe(WORLD_DETAIL_MAX_ZOOM);
    expect(articleZoom('country', ...PARIS)).toBe(ARTICLE_ZOOM.country);
  });
});

describe('aureola del globo', () => {
  it('se ve completa con el globo entero y se apaga al acercarse', () => {
    expect(auraOpacity(1.8)).toBe(1);
    expect(auraOpacity(AURA_FULL_ZOOM)).toBe(1);
    expect(auraOpacity((AURA_FULL_ZOOM + AURA_GONE_ZOOM) / 2)).toBeCloseTo(0.5);
    expect(auraOpacity(AURA_GONE_ZOOM)).toBe(0);
    expect(auraOpacity(10)).toBe(0);
  });

  it('el anillo queda a la distancia pedida, empezando por el norte', () => {
    const ring = ringAround([-99, 19], 60, 8);
    expect(ring).toHaveLength(8);
    expect(ring[0]?.[0]).toBeCloseTo(-99);
    expect(ring[0]?.[1]).toBeCloseTo(79);
    // El segundo cuarto del anillo va hacia el este.
    expect(ring[2]?.[0]).toBeGreaterThan(-99);
    for (const [lng, lat] of ring) {
      // Distancia sobre la esfera (ley de cosenos), en grados.
      const cosD =
        Math.sin(19 * DEG) * Math.sin(lat * DEG) +
        Math.cos(19 * DEG) * Math.cos(lat * DEG) * Math.cos((lng + 99) * DEG);
      expect(Math.acos(cosD) / DEG).toBeCloseTo(60);
    }
  });
});

/**
 * Proyección ortográfica de juguete: la Tierra vista desde muy lejos, con su
 * centro en `screen` y de `radius` píxeles. Los puntos del lado oculto salen
 * como NaN, igual que MapLibre no los puede poner en la pantalla.
 */
function orthographic(center: [number, number], screen: { x: number; y: number }, radius: number) {
  const [lng0, lat0] = [center[0] * DEG, center[1] * DEG];
  return ([lng, lat]: [number, number]) => {
    const [l, p] = [lng * DEG, lat * DEG];
    const cosC = Math.sin(lat0) * Math.sin(p) + Math.cos(lat0) * Math.cos(p) * Math.cos(l - lng0);
    if (cosC < -1e-9) return { x: Number.NaN, y: Number.NaN };
    return {
      x: screen.x + radius * Math.cos(p) * Math.sin(l - lng0),
      y:
        screen.y -
        radius * (Math.cos(lat0) * Math.sin(p) - Math.sin(lat0) * Math.cos(p) * Math.cos(l - lng0)),
    };
  };
}

describe('globeOutline (silueta del globo en pantalla, ADR-0116)', () => {
  it('encuentra el centro y el radio del globo', () => {
    const center: [number, number] = [-35, 20];
    const outline = globeOutline(orthographic(center, { x: 640, y: 400 }, 330), center);

    expect(outline.x).toBeCloseTo(640, 0);
    expect(outline.y).toBeCloseTo(400, 0);
    expect(outline.radius).toBeCloseTo(330, 0);
  });

  it('sigue al globo si la cámara lo corre a un lado y no se rompe con puntos ocultos', () => {
    const center: [number, number] = [120, -45];
    const outline = globeOutline(orthographic(center, { x: 300, y: 520 }, 180), center);

    expect(Number.isFinite(outline.radius)).toBe(true);
    expect(outline.x).toBeCloseTo(300, 0);
    expect(outline.y).toBeCloseTo(520, 0);
    expect(outline.radius).toBeCloseTo(180, 0);
  });
});

describe('frameZoom (encuadre según los paneles)', () => {
  it('al quedar sin paneles, el globo se acerca una sola vez', () => {
    const first = frameZoom(1.8, false, false);
    expect(first.zoom).toBeCloseTo(1.8 + GLOBE_EXPAND_ZOOM);
    expect(first.expanded).toBe(true);
    expect(frameZoom(first.zoom, false, first.expanded)).toEqual(first);
  });

  it('al volver un panel, regresa al zoom de antes', () => {
    const back = frameZoom(1.8 + GLOBE_EXPAND_ZOOM, true, true);
    expect(back.zoom).toBeCloseTo(1.8);
    expect(back.expanded).toBe(false);
  });

  it('de cerca (una ciudad) solo se recentra, sin cambiar el zoom', () => {
    expect(frameZoom(GLOBE_FRAME_MAX_ZOOM + 2, false, false)).toEqual({
      zoom: GLOBE_FRAME_MAX_ZOOM + 2,
      expanded: false,
    });
  });
});

describe('overviewZoom (vista general como el localizador, 02/12/2026)', () => {
  // Radio del globo en pantalla con un zoom (teselas de 512 px de MapLibre).
  const radiusPx = (zoom: number, lat: number) =>
    (512 * 2 ** zoom) / (2 * Math.PI * Math.cos(lat * DEG));

  it('en pantalla ancha el globo mide 2.6 veces el alto libre', () => {
    const free = { width: 1280, height: 500 };
    expect(overviewDiameter(free)).toBe(500 * GLOBE_FILL_SHARE);
    const zoom = overviewZoom(free, 20);
    expect(2 * radiusPx(zoom, 20)).toBeCloseTo(500 * GLOBE_FILL_SHARE, 3);
    // Antes cabía entero (zoom ≈ 1.5): ahora está mucho más cerca.
    expect(zoom).toBeGreaterThan(2.8);
  });

  it('en el celular de pie mide 1.2 veces el ancho: se sigue viendo redondo', () => {
    const free = { width: 375, height: 712 };
    expect(overviewDiameter(free)).toBeCloseTo(375 * GLOBE_PORTRAIT_WIDTH_SHARE);
    const zoom = overviewZoom(free, 20);
    expect(2 * radiusPx(zoom, 20)).toBeCloseTo(375 * GLOBE_PORTRAIT_WIDTH_SHARE, 3);
    // Más cerca que antes, cuando medía justo el ancho.
    expect(radiusPx(zoom, 20)).toBeGreaterThan(375 / 2);
  });

  it('al estirar la ventana el globo crece parejo, sin brincos', () => {
    let previous = overviewDiameter({ width: 500, height: 600 });
    for (let width = 510; width <= 1200; width += 10) {
      const diameter = overviewDiameter({ width, height: 600 });
      expect(diameter).toBeGreaterThanOrEqual(previous);
      // Diez píxeles más de ancho nunca agrandan el globo más de 60 px.
      expect(diameter - previous).toBeLessThan(60);
      previous = diameter;
    }
  });

  it('se queda entre sus topes: sin nombres del mapa y lejos de donde el giro se detiene', () => {
    expect(overviewZoom({ width: 5000, height: 3000 }, 20)).toBe(OVERVIEW_MAX_ZOOM);
    expect(overviewZoom({ width: 120, height: 90 }, 20)).toBe(OVERVIEW_MIN_ZOOM);
    expect(overviewZoom({ width: 0, height: 0 }, 20)).toBe(OVERVIEW_MIN_ZOOM);
    expect(OVERVIEW_MAX_ZOOM).toBeLessThan(MAX_SPIN_ZOOM);
    expect(OVERVIEW_MAX_ZOOM).toBeLessThan(LABELS_MIN_ZOOM);
  });

  it('al reencuadrar no saca a quien se acercó con la rueda', () => {
    expect(overviewRefitZoom(3.1, 3.3)).toBe(3.3);
    expect(overviewRefitZoom(OVERVIEW_MAX_ZOOM, 2.9)).toBe(2.9);
    expect(overviewRefitZoom(OVERVIEW_CLOSE_ZOOM, 3.3)).toBe(OVERVIEW_CLOSE_ZOOM);
    expect(overviewRefitZoom(9, 3.3)).toBe(9);
    expect(OVERVIEW_CLOSE_ZOOM).toBe(MAX_SPIN_ZOOM);
  });

  it('lejos del ecuador pide menos zoom para el mismo tamaño (MapLibre agranda el globo)', () => {
    const free = { width: 1280, height: 500 };
    expect(overviewZoom(free, 40)).toBeLessThan(overviewZoom(free, 0));
  });
});

describe('overviewPadding (vista general del Centro de mando)', () => {
  it('solo reserva una parte de la consola: el globo pasa por detrás de ella', () => {
    expect(overviewPadding({ left: 0, right: 496, top: 72, bottom: 200 })).toEqual({
      left: 0,
      right: 496,
      top: 72,
      bottom: 70,
    });
  });
});

describe('domeCamera (cámara del barrido)', () => {
  const MEXICO: [number, number, number, number] = [-118.4, 14.5, -86.7, 32.7];
  const SCREEN = { width: 1920, height: 870 };
  // Encabezado arriba y consola del barrido abajo, como en el Centro de mando.
  const DOCK = { top: 100, bottom: 265, left: 0, right: 0 };

  it('se acerca a México aunque la consola sea alta (antes el mundo se alejaba)', () => {
    const camera = domeCamera(MEXICO, SCREEN, DOCK, 7);
    expect(camera.zoom).toBeGreaterThan(3);
    expect(camera.zoom).toBeLessThan(4.5);
    const [lng, lat] = camera.center;
    expect(lng).toBeGreaterThan(MEXICO[0]);
    expect(lng).toBeLessThan(MEXICO[2]);
    expect(lat).toBeGreaterThan(MEXICO[1]);
    expect(lat).toBeLessThan(MEXICO[3]);
  });

  it('una zona chica se acerca hasta el tope, menos la inclinación', () => {
    const camera = domeCamera([-103.5, 20.5, -103.2, 20.8], SCREEN, DOCK, 7);
    expect(camera.zoom).toBeCloseTo(7 - DOME_TILT_ZOOM_OUT, 5);
  });

  it('sin espacio libre no baja del zoom mínimo', () => {
    const camera = domeCamera(MEXICO, { width: 400, height: 300 }, { ...DOCK, bottom: 400 }, 7);
    expect(camera.zoom).toBeGreaterThanOrEqual(MIN_FRAME_ZOOM);
  });
});
