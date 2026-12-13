"""Puertos del resolvedor tardío de links ``google.com/goto`` (ADR-0129).

- ``GoogleLinkResolverPort``: le pregunta a Google a dónde lleva un link
  (``app/adapters/providers/google_goto.py``).
- ``GoogleLinkStorePort``: qué notas tienen todavía su link de Google, sus
  intentos y el cambio al link real
  (``app/adapters/persistence/google_links_repository.py``).
- ``ArticleTextSink``: guarda el texto extraído igual que la búsqueda
  (``PostgresArticleStore.save_text``).

No hace: no decide cuándo intentar ni qué hacer con cada respuesta (eso es
``ResolveGoogleLinks`` y ``app.domain.google_links``).
"""

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from typing import Protocol

from app.domain.extraction import ProcessingText
from app.domain.google_links import GotoResolution, ResolvedLink, RetryPlan


@dataclass(frozen=True, slots=True)
class PendingGoogleLink:
    """Una nota guardada con su link ``google.com/goto``.

    Attributes:
        article_id: Id de la nota.
        url: Su link de Google (la URL canónica guardada).
        title: Título.
        snippet: Fragmento, si lo hay.
        source_name: Medio o red que dio Google («Forrester», «Facebook · …»).
        attempts: Intentos fallidos hasta ahora.
        checked_at: Última vez que se le preguntó a Google, si alguna.
        first_seen_at: Cuándo se guardó la nota.
    """

    article_id: int
    url: str
    title: str
    snippet: str | None
    source_name: str | None
    attempts: int
    checked_at: datetime | None
    first_seen_at: datetime


@dataclass(frozen=True, slots=True)
class GoogleLinkCounts:
    """Cuántas notas siguen con su link de Google.

    Attributes:
        by_attempts: Notas recientes por intentos fallidos (0, 1, 2…); las
            que llegaron al máximo ya no se intentan.
        too_old: Notas más viejas que ``GOOGLE_LINKS_MAX_AGE_DAYS`` (ya no se
            intentan).
        due_now: Cuántas tocan en la siguiente tanda (antes del tamaño de tanda).
    """

    by_attempts: Mapping[int, int]
    too_old: int
    due_now: int


class ApplyOutcome(StrEnum):
    """Qué pasó al cambiar el link de una nota."""

    APPLIED = "applied"
    # Otra nota ya tiene ese link (llave única ``url_hash``): no se toca nada.
    COLLISION = "collision"


class GoogleLinkResolverPort(Protocol):
    """Pregunta a Google a dónde lleva un link ``google.com/goto``."""

    async def resolve(self, link: str) -> GotoResolution:
        """Pide el link sin seguirlo y lee su ``Location``.

        Args:
            link: Un ``google.com/goto``.

        Returns:
            El destino, o por qué no lo hay. Nunca lanza: la red y los
            códigos HTTP se vuelven ``FAILED`` o ``BLOCKED``.
        """
        ...


class GoogleLinkStorePort(Protocol):
    """Notas con link de Google y sus intentos."""

    async def due(self, plan: RetryPlan, limit: int) -> list[PendingGoogleLink]:
        """Las notas que tocan ahora, la revisada hace más tiempo primero.

        Args:
            plan: Intentos máximos, antigüedad y esperas (``retry_plan``).
            limit: Cuántas como máximo.

        Returns:
            Notas sin revisar primero; luego por ``link_checked_at``.
        """
        ...

    async def counts(self, plan: RetryPlan) -> GoogleLinkCounts:
        """Cuántas notas siguen con link de Google, por intentos.

        Args:
            plan: Las reglas actuales.

        Returns:
            Los conteos.
        """
        ...

    async def record_failure(self, article_id: int, now: datetime) -> None:
        """Suma un intento fallido y anota la hora.

        Args:
            article_id: Nota.
            now: Hora del intento.
        """
        ...

    async def record_blocked(self, article_id: int, now: datetime) -> None:
        """Anota la hora sin sumar intento: Google pidió verificar, no es culpa del link.

        Así la nota pasa al final de la fila.

        Args:
            article_id: Nota.
            now: Hora del intento.
        """
        ...

    async def give_up(self, article_id: int, attempts: int, now: datetime) -> None:
        """Deja la nota como terminada: ya no se vuelve a intentar.

        Args:
            article_id: Nota.
            attempts: Intentos que se le dejan (el máximo).
            now: Hora.
        """
        ...

    async def apply(self, article_id: int, link: ResolvedLink, now: datetime) -> ApplyOutcome:
        """Cambia el link de la nota por el real, si nadie más lo tiene.

        Cambia ``url_canonical``, ``url_hash`` y ``source_domain`` (el nombre
        del medio se queda). Si otra nota ya tiene ese link, no toca nada.

        Args:
            article_id: Nota.
            link: El link real.
            now: Hora.

        Returns:
            ``APPLIED`` o ``COLLISION``.
        """
        ...


class ArticleTextSink(Protocol):
    """Guarda el texto de una nota (``ArticleStorePort.save_text``)."""

    async def save_text(self, article_id: int, text: ProcessingText) -> None:
        """Guarda el texto y el estado de extracción.

        Args:
            article_id: Nota.
            text: Texto y cómo se obtuvo.
        """
        ...
