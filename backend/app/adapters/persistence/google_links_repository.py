"""``GoogleLinkStorePort`` sobre PostgreSQL: notas con link ``google.com/goto`` (ADR-0129).

Lee y escribe en ``articles``: los links de Google pendientes, sus intentos
(``link_check_attempts``, ``link_checked_at``, migración 0052) y el cambio al
link real (``url_canonical``, ``url_hash``, ``source_domain``).

Las consultas repiten **literal** el inicio de la URL canónica de un ``goto``
(``GOOGLE_GOTO_CANONICAL_PREFIX``): así PostgreSQL usa el índice parcial
``articles_google_goto_pending``, que solo sirve si la condición de la
consulta es la misma que la del índice. Una prueba revisa que coincidan.

No hace: no decide qué nota toca (las reglas vienen en ``RetryPlan``) ni le
pregunta nada a Google.
"""

from datetime import datetime

from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncEngine

from app.application.ports.google_links import (
    ApplyOutcome,
    GoogleLinkCounts,
    PendingGoogleLink,
)
from app.domain.google_links import ResolvedLink, RetryPlan

# ``cutoffs[n]`` (1 en adelante, como los arreglos de PostgreSQL) es la última
# hora de revisión permitida para un link con n intentos fallidos (``retry_plan``).
DUE_SQL = text(
    """
    SELECT id, url_canonical, title, snippet, source_name, link_check_attempts,
           link_checked_at, first_seen_at
    FROM articles
    WHERE url_canonical LIKE 'https://google.com/goto?%'
      AND link_check_attempts < :max_attempts
      AND first_seen_at >= :seen_after
      AND (link_check_attempts = 0 OR link_checked_at IS NULL
           OR link_checked_at <= (CAST(:cutoffs AS timestamptz[]))[link_check_attempts])
    ORDER BY link_checked_at ASC NULLS FIRST, id
    LIMIT :limit
    """
)
COUNTS_SQL = text(
    """
    SELECT link_check_attempts AS attempts,
           count(*) FILTER (WHERE first_seen_at >= :seen_after) AS recent,
           count(*) FILTER (WHERE first_seen_at < :seen_after) AS old,
           count(*) FILTER (
               WHERE first_seen_at >= :seen_after
                 AND link_check_attempts < :max_attempts
                 AND (link_check_attempts = 0 OR link_checked_at IS NULL
                      OR link_checked_at
                         <= (CAST(:cutoffs AS timestamptz[]))[link_check_attempts])
           ) AS due
    FROM articles
    WHERE url_canonical LIKE 'https://google.com/goto?%'
    GROUP BY link_check_attempts
    """
)
# Solo si ninguna otra nota tiene ya ese link (llave única ``url_hash``).
_APPLY_SQL = text(
    """
    UPDATE articles
    SET url_canonical = :url, url_hash = :hash, source_domain = :domain,
        link_checked_at = :now, updated_at = now()
    WHERE id = :id
      AND NOT EXISTS (SELECT 1 FROM articles other WHERE other.url_hash = :hash
                      AND other.id <> :id)
    RETURNING id
    """
)


class PostgresGoogleLinkStore:
    """Notas con link de Google, sus intentos y el cambio al link real."""

    def __init__(self, engine: AsyncEngine) -> None:
        """Recibe el engine compartido.

        Args:
            engine: Engine asíncrono de SQLAlchemy (psycopg).
        """
        self._engine = engine

    @staticmethod
    def _plan_params(plan: RetryPlan) -> dict[str, object]:
        return {
            "max_attempts": plan.max_attempts,
            "seen_after": plan.seen_after,
            "cutoffs": list(plan.cutoffs),
        }

    async def due(self, plan: RetryPlan, limit: int) -> list[PendingGoogleLink]:
        """Ver ``GoogleLinkStorePort.due``."""
        async with self._engine.connect() as conn:
            rows = await conn.execute(DUE_SQL, {**self._plan_params(plan), "limit": limit})
            return [
                PendingGoogleLink(
                    article_id=row.id,
                    url=row.url_canonical,
                    title=row.title,
                    snippet=row.snippet,
                    source_name=row.source_name,
                    attempts=row.link_check_attempts,
                    checked_at=row.link_checked_at,
                    first_seen_at=row.first_seen_at,
                )
                for row in rows
            ]

    async def counts(self, plan: RetryPlan) -> GoogleLinkCounts:
        """Ver ``GoogleLinkStorePort.counts``."""
        async with self._engine.connect() as conn:
            rows = (await conn.execute(COUNTS_SQL, self._plan_params(plan))).all()
        return GoogleLinkCounts(
            by_attempts={row.attempts: row.recent for row in rows if row.recent},
            too_old=sum(row.old for row in rows),
            due_now=sum(row.due for row in rows),
        )

    async def record_failure(self, article_id: int, now: datetime) -> None:
        """Ver ``GoogleLinkStorePort.record_failure``."""
        async with self._engine.begin() as conn:
            await conn.execute(
                text(
                    "UPDATE articles SET link_check_attempts = link_check_attempts + 1, "
                    "link_checked_at = :now WHERE id = :id"
                ),
                {"id": article_id, "now": now},
            )

    async def record_blocked(self, article_id: int, now: datetime) -> None:
        """Ver ``GoogleLinkStorePort.record_blocked``."""
        async with self._engine.begin() as conn:
            await conn.execute(
                text("UPDATE articles SET link_checked_at = :now WHERE id = :id"),
                {"id": article_id, "now": now},
            )

    async def give_up(self, article_id: int, attempts: int, now: datetime) -> None:
        """Ver ``GoogleLinkStorePort.give_up``."""
        async with self._engine.begin() as conn:
            await conn.execute(
                text(
                    "UPDATE articles SET link_check_attempts = "
                    "GREATEST(link_check_attempts, :attempts), link_checked_at = :now "
                    "WHERE id = :id"
                ),
                {"id": article_id, "attempts": attempts, "now": now},
            )

    async def apply(self, article_id: int, link: ResolvedLink, now: datetime) -> ApplyOutcome:
        """Ver ``GoogleLinkStorePort.apply``."""
        params = {
            "id": article_id,
            "url": link.url_canonical,
            "hash": link.url_hash,
            "domain": link.source_domain,
            "now": now,
        }
        try:
            async with self._engine.begin() as conn:
                changed = (await conn.execute(_APPLY_SQL, params)).scalar_one_or_none()
        except IntegrityError:
            # Otra nota tomó ese link entre la revisión y el cambio (una
            # búsqueda que corría al mismo tiempo): la llave única lo frena.
            return ApplyOutcome.COLLISION
        return ApplyOutcome.APPLIED if changed is not None else ApplyOutcome.COLLISION
