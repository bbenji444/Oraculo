/**
 * Lista de las notas de un mismo lugar del globo (un grupo o puntos encimados).
 *
 * Varias notas en un mismo punto se dibujan como un círculo con número, o una
 * encima de otra cuando comparten coordenadas (todas las ubicadas "solo por
 * estado" caen en el centro del estado). Antes, al hacer clic, solo se acercaba
 * el mapa y no se sabía cuáles eran. Esta lista dice cuáles son y deja abrir
 * cada una.
 *
 * Va en vidrio flotante (`.float-glass`, Benji 11/12/2026: «algo más pro»)
 * y sin botón «Acercar»: el globo ya se acerca solo al tocar el grupo.
 *
 * No hace: no mueve la cámara ni pide datos: recibe las notas ya cargadas.
 */
import type { Article } from '../../services/searches';
import { formatDay } from './format';
import { SourceLogo } from './SourceLogo';
import { Icon } from '../ui/Icon';

interface NewsStackProps {
  articles: Article[];
  colors: ReadonlyMap<number, string>;
  /** Cuántas notas tiene el grupo (puede ser más de las que se listan). */
  total: number;
  onSelect: (articleId: number) => void;
  /** Sin vidrio ni ancho fijo: dentro de la hoja del celular (PhoneSheet). */
  fill?: boolean;
  onClose: () => void;
}

export function NewsStack({
  articles,
  colors,
  total,
  onSelect,
  onClose,
  fill = false,
}: NewsStackProps) {
  return (
    <section
      aria-label="Notas en este lugar"
      className={
        fill ? 'space-y-2 text-sm' : 'float-glass float-glass--reveal w-80 space-y-2 p-3 text-sm'
      }
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-display text-xs font-semibold uppercase tracking-[0.14em] text-sky-200/80">
          {total} notas en este lugar
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar lista"
          className="hud-icon-btn size-7 shrink-0"
        >
          <Icon name="close" className="text-lg" />
        </button>
      </div>
      <ul className={fill ? 'space-y-1' : 'max-h-72 space-y-1 overflow-y-auto pr-1'}>
        {articles.map((article) => {
          const concept = article.concepts.find((c) => c.is_relevant) ?? article.concepts[0];
          return (
            <li key={article.article_id}>
              <button
                type="button"
                onClick={() => {
                  onSelect(article.article_id);
                }}
                className="float-glass-row flex w-full gap-2 rounded-lg px-2 py-1.5 text-left focus-visible:outline-2 focus-visible:outline-sky-400"
              >
                <span
                  aria-hidden="true"
                  className="mt-1.5 size-2 shrink-0 rounded-full"
                  style={{
                    backgroundColor:
                      (concept && colors.get(concept.concept_id)) ?? 'rgb(56 189 248)',
                  }}
                />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 leading-snug text-slate-100">{article.title}</span>
                  <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-slate-400">
                    <SourceLogo article={article} />
                    <span className="truncate">
                      {article.source_name ?? article.source_domain ?? 'Medio sin nombre'}
                      {article.published_at && ` · ${formatDay(article.published_at)}`}
                      {article.primary_location?.place && ` · ${article.primary_location.place}`}
                    </span>
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {total > articles.length && (
        <p className="text-[11px] text-slate-500">
          Se muestran {articles.length} de {total}.
        </p>
      )}
    </section>
  );
}
