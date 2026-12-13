/**
 * Tarjeta de noticia (especificación §14.4): título, medio y fecha (hora de
 * CDMX), fecha del hecho si es de otro momento, categoría y quién actúa
 * (F12.4–F12.5), conceptos con su color, resumen marcado como automático,
 * ubicación con insignia de precisión (y "lugar mencionado" si no es la del
 * hecho) y "Ver nota original", que abre en otra pestaña. Sin proveedores ni
 * «la IA» (Benji, 11/12/2026: cómo se hizo solo va en la bitácora). Abajo, «Agregar al caso» (Fase 9.3, `AddToCase`).
 *
 * Las publicaciones de redes y otros sitios llevan la marca de su plataforma
 * y su botón dice «Ver publicación en Facebook» (ADR-0117). Las «por
 * confirmar», cercanas o sin revisar dicen por qué.
 *
 * Nunca muestra el texto completo de la nota (CLAUDE.md §8): solo el resumen
 * propio y el link al medio.
 */
import type { Article } from '../../services/searches';
import { AddToCase } from './AddToCase';
import { CategoryTag } from './CategoryTag';
import {
  authorityNote,
  eventDateNote,
  formatMexicoCity,
  isCoarse,
  PRECISION_LABEL,
} from './format';
import { PlatformMark } from './PlatformMark';
import { SourceLogo } from './SourceLogo';
import { isNewsPlatform, originalLinkLabel, outletName, platformOf } from './platforms';
import { standingNote } from './relevance';
import { StandingBadge, StandingReason } from './StandingNote';
import { ExternalLink } from '../ExternalLink';
import { Icon } from '../ui/Icon';

interface NewsCardProps {
  article: Article;
  colors: ReadonlyMap<number, string>;
  onClose?: () => void;
}

export function NewsCard({ article, colors, onClose }: NewsCardProps) {
  const location = article.primary_location;
  const eventDate = eventDateNote(article.event_date, article.published_at);
  const authority = authorityNote(article.authority);
  const relevant = article.concepts.filter((c) => c.is_relevant);
  const platform = platformOf(article);
  // En las redes la marca ya dice «Facebook»; el nombre dice la cuenta.
  const outlet = outletName(article) ?? (isNewsPlatform(platform) ? 'Medio sin nombre' : null);
  const when = article.published_at ? formatMexicoCity(article.published_at) : null;
  const note = standingNote(article);
  return (
    <article className="space-y-2.5 text-sm" aria-label={article.title}>
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-semibold leading-snug text-slate-50">{article.title}</h3>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ficha"
            className="hud-icon-btn -mt-1 -mr-1 size-8 shrink-0"
          >
            <Icon name="close" className="text-lg" />
          </button>
        )}
      </div>
      <p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
        <SourceLogo article={article} size="sm" />
        <PlatformMark platform={platform} size="card" />
        <span>{[outlet, when].filter(Boolean).join(' · ')}</span>
      </p>
      {note && (
        // Por qué no es relevante del todo, en palabras de la IA (ADR-0117).
        <div className="-mt-1 text-[11px] leading-snug">
          <StandingBadge note={note} />
          <StandingReason note={note} className="mt-1" />
        </div>
      )}
      {eventDate && (
        <p
          className="-mt-1.5 text-xs text-amber-200/90"
          title="Según la nota: el hecho ocurrió en otro momento"
        >
          {eventDate}
        </p>
      )}
      {article.category && (
        <p className="-mt-1 flex items-center gap-1.5 text-xs text-slate-400">
          Categoría: <CategoryTag article={article} size="card" />
        </p>
      )}
      {authority && (
        <p
          className="-mt-1.5 text-xs text-slate-400"
          title="Quién actúa en el hecho. En las búsquedas de la FGR solo cuentan las de la FGR federal."
        >
          {authority}
        </p>
      )}
      {relevant.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {relevant.map((c) => (
            <span
              key={c.concept_id}
              className="flex items-center gap-1.5 rounded-full border border-sky-400/25 bg-sky-400/[0.07] px-2.5 py-0.5 text-xs text-slate-100"
            >
              <span
                aria-hidden="true"
                className="size-2 rounded-full"
                style={{
                  backgroundColor: colors.get(c.concept_id) ?? '#38BDF8',
                  boxShadow: `0 0 8px ${colors.get(c.concept_id) ?? '#38BDF8'}`,
                }}
              />
              {c.name}
            </span>
          ))}
        </div>
      )}
      {article.summary && (
        <div>
          {/* Solo «Resumen»: la ficha no dice cómo se hizo (ADR-0127). */}
          <p className="hud-kicker text-[9.5px]">Resumen</p>
          <p className="mt-1.5 leading-relaxed text-slate-200">{article.summary}</p>
        </div>
      )}
      <p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-300">
        <span
          className={`rounded-md px-1.5 py-0.5 font-display text-[9px] tracking-[0.14em] uppercase ${
            location === null
              ? 'border border-slate-500/40 text-slate-300'
              : isCoarse(location.precision)
                ? 'border border-dashed border-amber-300/70 text-amber-200'
                : 'border border-sky-400/40 bg-sky-400/10 text-sky-100'
          }`}
        >
          {PRECISION_LABEL[location?.precision ?? 'unknown']}
        </span>
        {location?.place ?? 'Sin ubicación'}
        {location?.role === 'mentioned' && (
          <span
            className="text-slate-400"
            title="La nota no dice dónde ocurrió; es el lugar que nombra dentro de la región buscada"
          >
            · lugar mencionado
          </span>
        )}
        {article.in_region === false && (
          <span className="text-amber-200">· fuera de la región</span>
        )}
      </p>
      {/* Solo el botón, a la derecha: el nombre del medio ya va arriba. */}
      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        <ExternalLink href={article.url} className="hud-btn hud-btn--sm">
          {originalLinkLabel(platform)} <Icon name="open_in_new" />
        </ExternalLink>
      </div>
      <AddToCase articleId={article.article_id} />
    </article>
  );
}
