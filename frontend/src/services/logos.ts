/**
 * Logo del medio de una nota (`GET /api/v1/logos/{dominio}`, ADR-0128).
 *
 * Benji, 12/12/2026: «que salga el logo del periódico o de dónde está
 * saliendo… aunque sea en chiquito, pero que se vea bien y ordenado». El
 * servidor baja el ícono del sitio del propio medio y lo guarda; la pantalla
 * solo arma la dirección para un `<img>` (que manda la cookie de la sesión).
 *
 * Aquí solo hay lógica pura: de qué dominio es la nota y la URL del logo.
 *
 * No hace: no pide el logo con fetch (lo pide el `<img>`) ni dibuja (eso es
 * `components/Explore/SourceLogo.tsx`).
 */
import { apiUrl } from '../config/api';
import type { Article } from './searches';

// Un nombre de sitio público: etiquetas de letras, números y guiones con al
// menos un punto («eluniversal.com.mx»). Lo demás ni se pide: el servidor lo
// rechazaría igual (domain/source_logos.py).
const HOSTNAME = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
// El «www.» no cambia de medio: «www.milenio.com» y «milenio.com» comparten logo.
const WWW_PREFIX = 'www.';
// Google no es el medio: las notas de su búsqueda web llegan con un enlace
// suyo («google.com/goto?…», «news.google.com/rss/…») que esconde el sitio
// real. Con su dominio salía la «G» de Google en Kaseya, Tenable o FortiGuard
// (Benji, 13/12/2026); mejor la inicial del medio.
const REDIRECT_DOMAIN = 'google.com';

/**
 * Deja un dominio como lo guarda el servidor: minúsculas, sin punto final ni
 * «www.».
 *
 * @param raw Dominio tal como vino.
 * @returns El dominio limpio, o `null` si no es un nombre de sitio público.
 * @example normalizeDomain('WWW.Milenio.com.') // 'milenio.com'
 */
export function normalizeDomain(raw: string | null | undefined): string | null {
  let domain = (raw ?? '').trim().toLowerCase().replace(/\.$/, '');
  if (domain.startsWith(WWW_PREFIX)) domain = domain.slice(WWW_PREFIX.length);
  return HOSTNAME.test(domain) ? domain : null;
}

/** El dominio limpio de una dirección, o `null` si la URL está rota. */
function hostnameOf(url: string): string | null {
  try {
    return normalizeDomain(new URL(url).hostname);
  } catch {
    // Una URL rota no tiene sitio: se queda con la inicial del medio.
    return null;
  }
}

/** Si el dominio es de Google, que solo reenvía al sitio real. */
function isRedirect(domain: string): boolean {
  return domain === REDIRECT_DOMAIN || domain.endsWith(`.${REDIRECT_DOMAIN}`);
}

/**
 * De qué sitio es la nota: su `source_domain` o, si no lo trae, el de su
 * dirección. Un enlace de Google no cuenta: no dice de qué medio es.
 *
 * @param article Nota con su dominio y su URL.
 * @returns El dominio limpio, o `null` si no se puede saber.
 * @example logoDomain({ source_domain: null, url: 'https://www.jornada.com.mx/x' }) // 'jornada.com.mx'
 * @example logoDomain({ source_domain: 'google.com', url: 'https://google.com/goto?url=…' }) // null
 */
export function logoDomain(article: Pick<Article, 'source_domain' | 'url'>): string | null {
  const fromSource = normalizeDomain(article.source_domain);
  if (fromSource && !isRedirect(fromSource)) return fromSource;
  const fromUrl = hostnameOf(article.url);
  return fromUrl && !isRedirect(fromUrl) ? fromUrl : null;
}

/**
 * Dirección del logo de un sitio para un `<img>`.
 *
 * @param domain Dominio ya limpio (`normalizeDomain`).
 * @returns La ruta de la API, relativa a la página.
 * @example logoUrl('milenio.com') // '/api/v1/logos/milenio.com'
 */
export function logoUrl(domain: string): string {
  return apiUrl(`logos/${encodeURIComponent(domain)}`);
}

// Sitios sin logo en esta sesión: no se vuelven a pedir en cada renglón.
const missing = new Set<string>();

/**
 * Si ya se sabe que el sitio no tiene logo (el servidor dio 404).
 *
 * @param domain Dominio limpio.
 * @returns `true` si no vale la pena pedirlo otra vez.
 */
export function isLogoMissing(domain: string): boolean {
  return missing.has(domain);
}

/**
 * Anota que el sitio no tiene logo, para no pedirlo en cada renglón.
 *
 * @param domain Dominio limpio.
 */
export function markLogoMissing(domain: string): void {
  missing.add(domain);
}

/** Solo para las pruebas: olvida los sitios sin logo. */
export function resetMissingLogos(): void {
  missing.clear();
}
