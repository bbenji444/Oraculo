import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  EARTH_AXIAL_TILT_DEGREES,
  GLOBE_BEARING,
  GLOBE_TILT_DEGREES,
  MAX_SPIN_ZOOM,
  prefersReducedMotion,
  REGION_BEARING,
  SEARCH_SPIN_BOOST,
  SLOW_SPIN_ZOOM,
  spinBoost,
  spinDegrees,
  SPIN_CRUISE_STEP_MS,
  SPIN_STEP_MS,
  spinStepMs,
} from './spin';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('spinDegrees', () => {
  it('a zoom de globo avanza 12° por segundo: una vuelta en 30 s', () => {
    expect(spinDegrees(1.8)).toBeCloseTo(12);
    expect(spinDegrees(1.8, SPIN_STEP_MS / 2)).toBeCloseTo(6);
  });

  it('se frena poco a poco al acercarse y se detiene en el zoom máximo', () => {
    const middle = (SLOW_SPIN_ZOOM + MAX_SPIN_ZOOM) / 2;

    expect(spinDegrees(SLOW_SPIN_ZOOM)).toBeCloseTo(12);
    expect(spinDegrees(middle)).toBeCloseTo(6);
    expect(spinDegrees(MAX_SPIN_ZOOM)).toBe(0);
    expect(spinDegrees(8)).toBe(0);
  });
});

describe('prefersReducedMotion', () => {
  it('respeta la preferencia del sistema', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true })),
    );
    expect(prefersReducedMotion()).toBe(true);

    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false })),
    );
    expect(prefersReducedMotion()).toBe(false);
  });
});

describe('inclinación del globo', () => {
  it('se inclina menos que el eje real y se endereza al ver una región', () => {
    expect(GLOBE_TILT_DEGREES).toBeGreaterThan(0);
    expect(GLOBE_TILT_DEGREES).toBeLessThan(EARTH_AXIAL_TILT_DEGREES);
    // Negativo: el polo norte se inclina hacia la derecha.
    expect(GLOBE_BEARING).toBe(-GLOBE_TILT_DEGREES);
    expect(REGION_BEARING).toBe(0);
  });
});

describe('spinStepMs', () => {
  it('usa pasos cortos en la rampa y largos ya a velocidad constante', () => {
    expect(spinStepMs(0, 2000)).toBe(SPIN_STEP_MS);
    expect(spinStepMs(1999, 2000)).toBe(SPIN_STEP_MS);
    expect(spinStepMs(2000, 2000)).toBe(SPIN_CRUISE_STEP_MS);
  });

  it('un paso largo avanza lo mismo por segundo que uno corto', () => {
    const perSecondShort = spinDegrees(1.8, SPIN_STEP_MS) / (SPIN_STEP_MS / 1000);
    const perSecondLong = spinDegrees(1.8, SPIN_CRUISE_STEP_MS) / (SPIN_CRUISE_STEP_MS / 1000);
    expect(perSecondLong).toBeCloseTo(perSecondShort);
  });
});

describe('spinBoost', () => {
  it('mientras busca en el mundo, el globo gira más rápido', () => {
    expect(spinBoost(false)).toBe(1);
    expect(spinBoost(true)).toBe(SEARCH_SPIN_BOOST);
    // Con «movimiento lento» (×0.6) da una vuelta en menos de medio minuto.
    expect(30 / (0.6 * SEARCH_SPIN_BOOST)).toBeLessThan(30);
  });
});

describe('paso del giro a toda velocidad', () => {
  it('avanza menos de media vuelta aun en el peor caso (para no girar al revés)', () => {
    // «Rápida» multiplica el giro ×1.6 (map/motion.ts) y la búsqueda en el mundo ×2.
    const fastestPreset = 1.6;
    const worst = spinDegrees(1.8, SPIN_CRUISE_STEP_MS) * fastestPreset * SEARCH_SPIN_BOOST;
    expect(worst).toBeLessThan(180);
  });
});
