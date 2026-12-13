/** Dominio y dirección del logo de una nota (ADR-0128). */
import { describe, expect, it } from 'vitest';

import { logoDomain, logoUrl, normalizeDomain } from './logos';

describe('normalizeDomain', () => {
  it('quita mayúsculas, el punto final y el «www.»', () => {
    expect(normalizeDomain(' WWW.Milenio.com. ')).toBe('milenio.com');
    expect(normalizeDomain('eluniversal.com.mx')).toBe('eluniversal.com.mx');
  });

  it('no acepta lo que no es un sitio público', () => {
    expect(normalizeDomain('localhost')).toBeNull();
    expect(normalizeDomain('10.0.0.1')).toBeNull();
    expect(normalizeDomain('milenio.com:8080')).toBeNull();
    expect(normalizeDomain('')).toBeNull();
    expect(normalizeDomain(null)).toBeNull();
  });
});

describe('logoDomain', () => {
  it('usa el dominio de la nota y, si no trae, el de su dirección', () => {
    expect(logoDomain({ source_domain: 'www.jornada.com.mx', url: 'https://x.com/a' })).toBe(
      'jornada.com.mx',
    );
    expect(logoDomain({ source_domain: null, url: 'https://www.proceso.com.mx/nota' })).toBe(
      'proceso.com.mx',
    );
  });

  it('un enlace de Google no es el medio: queda la inicial', () => {
    // Las de la búsqueda web de Google (Kaseya, Tenable…, 13/12/2026).
    expect(
      logoDomain({ source_domain: 'google.com', url: 'https://google.com/goto?url=CAES' }),
    ).toBeNull();
    expect(
      logoDomain({ source_domain: null, url: 'https://news.google.com/rss/articles/CBMi' }),
    ).toBeNull();
    expect(
      logoDomain({ source_domain: 'socprime.com', url: 'https://news.google.com/rss/articles/x' }),
    ).toBe('socprime.com');
  });

  it('sin dominio ni URL válida no hay sitio', () => {
    expect(logoDomain({ source_domain: null, url: 'no es url' })).toBeNull();
  });
});

describe('logoUrl', () => {
  it('apunta a la API de logos', () => {
    expect(logoUrl('milenio.com')).toBe('/api/v1/logos/milenio.com');
  });
});
