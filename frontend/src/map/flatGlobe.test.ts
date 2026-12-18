import { describe, expect, it, vi } from 'vitest';

import {
  canRebuild,
  GLOBE_REBUILD_WINDOW_MS,
  MAX_GLOBE_REBUILDS,
  mercatorRow,
  paintSphere,
  projectPoint,
  sphereTable,
  webglAvailable,
} from './flatGlobe';

describe('globo plano de respaldo (17/12/2026)', () => {
  it('la tabla deja fuera las esquinas y pone el ecuador al centro', () => {
    const table = sphereTable(100, 0);
    expect(table.row[0]).toBe(-1);
    const center = 50 * 100 + 50;
    expect(table.row[center]).toBeCloseTo(0.5, 2);
    expect(Math.abs(table.dLng[center] ?? 1)).toBeLessThan(1.5);
    // La orilla más oscura que el centro.
    const edge = 50 * 100 + 1;
    expect(table.shade[edge]).toBeLessThan(table.shade[center] ?? 0);
  });

  it('pinta con la foto de la Tierra y deja transparente fuera de la esfera', () => {
    const table = sphereTable(8, 0);
    const texture = { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(200) };
    const out = new Uint8ClampedArray(8 * 8 * 4);
    paintSphere(out, table, texture, -100);
    expect(out[3]).toBe(0);
    const center = (4 * 8 + 4) * 4;
    expect(out[center + 3]).toBe(255);
    expect(out[center]).toBeGreaterThan(100);
  });

  it('sin foto todavía, un océano liso', () => {
    const table = sphereTable(8, 0);
    const out = new Uint8ClampedArray(8 * 8 * 4);
    paintSphere(out, table, null, 0);
    const center = (4 * 8 + 4) * 4;
    expect(out[center + 2]).toBeGreaterThan(out[center] ?? 0);
  });

  it('la fila de Mercator: norte arriba, sur abajo', () => {
    expect(mercatorRow(0)).toBeCloseTo(0.5, 5);
    expect(mercatorRow(60)).toBeLessThan(0.5);
    expect(mercatorRow(-90)).toBeCloseTo(1, 2);
  });

  it('los puntos del otro lado no se dibujan', () => {
    const front = projectPoint(-100, 20, [-100, 20], 200);
    expect(Math.abs(front?.x ?? 1) + Math.abs(front?.y ?? 1)).toBeCloseTo(0, 6);
    const cdmx = projectPoint(-99.1, 19.4, [-100, 20], 200);
    expect(cdmx?.x).toBeGreaterThan(0);
    expect(projectPoint(80, -20, [-100, 20], 200)).toBeNull();
  });
});

describe('rearmar el globo 3D', () => {
  it('hasta 3 veces en 5 minutos', () => {
    let history: number[] = [];
    for (let i = 0; i < MAX_GLOBE_REBUILDS; i += 1) {
      const step = canRebuild(history, i * 1000);
      expect(step.ok).toBe(true);
      history = step.history;
    }
    expect(canRebuild(history, 5000).ok).toBe(false);
    expect(canRebuild(history, GLOBE_REBUILD_WINDOW_MS + 3000).ok).toBe(true);
  });

  it('sabe si el navegador da gráficos 3D y suelta el de prueba', () => {
    const loseContext = vi.fn();
    const gl = { getExtension: () => ({ loseContext }) };
    expect(webglAvailable({ getContext: (() => gl) as never })).toBe(true);
    expect(loseContext).toHaveBeenCalledTimes(1);
    expect(webglAvailable({ getContext: (() => null) as never })).toBe(false);
    const throwing = () => {
      throw new Error('bloqueado');
    };
    expect(webglAvailable({ getContext: throwing as never })).toBe(false);
  });
});
