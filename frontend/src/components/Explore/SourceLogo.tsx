/**
 * Logo chico del medio de una nota (Benji, 12/12/2026: «que salga el logo del
 * periódico… aunque sea en chiquito, pero que se vea bien y ordenado»).
 *
 * Un cuadrito redondeado del mismo tamaño en todos lados: mientras llega el
 * logo (o si el sitio no tiene) muestra la inicial del medio sobre un vidrio
 * de un color fijo por sitio; al llegar, el logo entra encima sobre un fondo
 * claro, para que los logos oscuros no se pierdan en la consola. Así la lista
 * no brinca ni queda con huecos.
 *
 * Va en la ficha del globo, la lista, la cronología, la lista de un lugar y
 * «Todas las notas». En las redes (Facebook, X…) no va: ahí la marca de la
 * plataforma ya dice de dónde salió (`PlatformMark`).
 *
 * No hace: no baja el logo de otro lado que no sea nuestra API (ADR-0128:
 * ningún tercero se entera de qué medios se consultan).
 */
import { type CSSProperties, useState } from 'react';

import type { Article } from '../../services/searches';
import { isLogoMissing, logoDomain, logoUrl, markLogoMissing } from '../../services/logos';
import { isNewsPlatform, outletName, platformOf } from './platforms';

// Matices del círculo de color (0–359) para la inicial de cada sitio.
const HUE_RANGE = 360;
// Multiplicador del hash de texto de siempre (djb2): reparte bien los matices.
const HASH_MULTIPLIER = 31;

/** Tamaños: `xs` en renglones, `sm` en la ficha y `md` en «Todas las notas». */
export type SourceLogoSize = 'xs' | 'sm' | 'md';

/** Un matiz fijo por sitio, para que cada medio tenga siempre su color. */
function hueOf(key: string): number {
  let hash = 0;
  for (const char of key) hash = (hash * HASH_MULTIPLIER + char.charCodeAt(0)) % HUE_RANGE;
  return hash;
}

/** La inicial del medio («El Universal» → «E»), o «·» si no tiene letras. */
function initialOf(name: string): string {
  const letter = /\p{L}|\p{N}/u.exec(name);
  return letter ? letter[0].toUpperCase() : '·';
}

interface SourceLogoProps {
  article: Pick<Article, 'platform' | 'source_name' | 'source_domain' | 'url'>;
  size?: SourceLogoSize;
  className?: string;
}

/**
 * El logo del medio de una nota, o su inicial si no hay.
 *
 * @param props La nota, el tamaño y clases extra.
 * @returns El cuadrito, o nada en las publicaciones de redes.
 */
export function SourceLogo({ article, size = 'xs', className = '' }: SourceLogoProps) {
  const platform = platformOf(article);
  if (!isNewsPlatform(platform) && platform !== 'web') return null;
  const domain = logoDomain(article);
  const name = outletName(article) ?? domain ?? '';
  // Con otra nota en el mismo lugar, el cuadrito vuelve a empezar.
  return (
    <LogoTile key={domain ?? name} domain={domain} name={name} size={size} className={className} />
  );
}

interface LogoTileProps {
  domain: string | null;
  name: string;
  size: SourceLogoSize;
  className: string;
}

function LogoTile({ domain, name, size, className }: LogoTileProps) {
  const [state, setState] = useState<'loading' | 'loaded' | 'missing'>(() =>
    domain === null || isLogoMissing(domain) ? 'missing' : 'loading',
  );
  const style = { '--logo-hue': hueOf(domain ?? name) } as CSSProperties;
  return (
    <span
      aria-hidden="true"
      className={`source-logo ${className}`}
      data-size={size}
      data-loaded={state === 'loaded' ? '' : undefined}
      title={name || undefined}
      style={style}
    >
      {initialOf(name)}
      {domain && state !== 'missing' && (
        <img
          src={logoUrl(domain)}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => {
            setState('loaded');
          }}
          onError={() => {
            markLogoMissing(domain);
            setState('missing');
          }}
        />
      )}
    </span>
  );
}
