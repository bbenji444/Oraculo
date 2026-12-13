"""Resolver con calma los links ``google.com/goto`` que se quedaron sin resolver (ADR-0129).

Al buscar, Google web (ADR-0115) da muchos resultados como redirecciones
``google.com/goto``. Si Google contesta con su página «Verificando tu
solicitud», la nota se guarda con el link de Google: sin medio, sin logo y sin
texto. Benji aprobó el 13/12/2026 («haz la A») volver a preguntar después,
despacio, sin IA y sin créditos:

- Cada tanda toma pocas notas (``GOOGLE_LINKS_BATCH_SIZE``) que tocan ahora
  (``retry_plan``), la revisada hace más tiempo primero.
- Pregunta **una por una**, con una pausa entre peticiones
  (``GOOGLE_LINKS_PAUSE_SECONDS``).
- **Se detiene en la primera verificación** de Google (o un 429): no se
  intenta pasar. Esa nota no suma intento (no es culpa del link).
- Si Google da el destino: la nota toma el link real (URL canónica, huella y
  dominio; el nombre del medio se queda) y se lee su texto con el mismo
  extractor y las mismas reglas de la búsqueda (``ExtractTexts.read``), y se
  guarda igual. **No** se vuelve a pasar por la IA (eso sería la opción B,
  no aprobada).
- Si otra nota ya tiene ese link real, no se junta ni se borra nada: la nota
  se queda como está y ya no se intenta.
- Un error de red o una redirección a otra página de Google suma un intento;
  con ``GOOGLE_LINKS_MAX_ATTEMPTS`` se deja de intentar.

También ofrece la muestra de solo lectura de ``make resolver-enlaces``.

No hace: no llama a la IA, no gasta créditos y no borra notas.
"""

import asyncio
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, timedelta

from app.application.ports.google_links import (
    ApplyOutcome,
    ArticleTextSink,
    GoogleLinkCounts,
    GoogleLinkResolverPort,
    GoogleLinkStorePort,
    PendingGoogleLink,
)
from app.application.use_cases.extraction import ExtractTexts
from app.domain.extraction import ExtractionStatus
from app.domain.google_links import (
    GotoResolution,
    LinkCheck,
    RetryPlan,
    resolved_link,
    retry_plan,
)

logger = logging.getLogger(__name__)

Sleep = Callable[[float], Awaitable[None]]
Clock = Callable[[], datetime]


def _utc_now() -> datetime:
    return datetime.now(UTC)


@dataclass(frozen=True, slots=True)
class GoogleLinkLimits:
    """Reglas de las tandas (de la configuración ``GOOGLE_LINKS_*``).

    Attributes:
        batch_size: Notas por tanda.
        pause_seconds: Pausa entre dos peticiones a Google.
        max_attempts: Intentos fallidos con que se deja de intentar.
        retry_base: Espera tras la primera falla; se duplica con cada una.
        max_age: Notas más viejas que esto ya no se intentan.
    """

    batch_size: int
    pause_seconds: float
    max_attempts: int
    retry_base: timedelta
    max_age: timedelta


@dataclass(frozen=True, slots=True)
class LinkResult:
    """Lo que pasó con una nota de la tanda (o de la muestra).

    Attributes:
        article_id: Nota.
        title: Su título.
        google_url: Su link de Google.
        check: Qué contestó Google.
        real_url: El destino, si se supo.
        source_domain: Dominio del destino, si se supo.
        saved: Si la nota quedó con el link real.
        collision: Si otra nota ya tenía ese link real.
        extraction: ``ok`` o ``fallback`` si se leyó el texto.
    """

    article_id: int
    title: str
    google_url: str
    check: LinkCheck
    real_url: str | None = None
    source_domain: str | None = None
    saved: bool = False
    collision: bool = False
    extraction: ExtractionStatus | None = None


@dataclass(slots=True)
class BatchReport:
    """Resumen de una tanda.

    Attributes:
        results: Una entrada por nota a la que se le preguntó a Google.
        stopped_by_google: Si la tanda se detuvo por la verificación de Google.
    """

    results: list[LinkResult] = field(default_factory=list)
    stopped_by_google: bool = False

    def count(self, check: LinkCheck) -> int:
        """Cuántas notas terminaron con ``check``."""
        return sum(1 for r in self.results if r.check is check)

    @property
    def saved(self) -> int:
        """Notas que quedaron con su link real."""
        return sum(1 for r in self.results if r.saved)

    @property
    def collisions(self) -> int:
        """Notas cuyo link real ya lo tenía otra nota."""
        return sum(1 for r in self.results if r.collision)


class ResolveGoogleLinks:
    """Tandas tranquilas para cambiar links de Google por el link real."""

    def __init__(  # noqa: PLR0913 — dependencias del caso de uso; el reloj y la pausa, por nombre (*)
        self,
        store: GoogleLinkStorePort,
        resolver: GoogleLinkResolverPort,
        texts: ExtractTexts,
        text_sink: ArticleTextSink,
        limits: GoogleLinkLimits,
        *,
        sleep: Sleep = asyncio.sleep,
        now: Clock = _utc_now,
    ) -> None:
        """Recibe las piezas.

        Args:
            store: Notas con link de Google.
            resolver: Quién le pregunta a Google.
            texts: Lector del texto (el mismo de la búsqueda).
            text_sink: Dónde se guarda el texto (``PostgresArticleStore``).
            limits: Tamaño de tanda, pausa, intentos y antigüedad.
            sleep: Espera entre peticiones; las pruebas la reemplazan.
            now: Reloj (UTC); las pruebas lo fijan.
        """
        self._store = store
        self._resolver = resolver
        self._texts = texts
        self._text_sink = text_sink
        self._limits = limits
        self._sleep = sleep
        self._now = now

    def _plan(self) -> RetryPlan:
        limits = self._limits
        return retry_plan(
            self._now(),
            max_attempts=limits.max_attempts,
            retry_base=limits.retry_base,
            max_age=limits.max_age,
        )

    async def counts(self) -> GoogleLinkCounts:
        """Cuántas notas siguen con link de Google (para ``make resolver-enlaces``).

        Returns:
            Conteos por intentos, viejas y las que tocan ahora.
        """
        return await self._store.counts(self._plan())

    async def _ask_each(
        self, items: list[PendingGoogleLink]
    ) -> list[tuple[PendingGoogleLink, GotoResolution]]:
        """Pregunta por cada nota, con pausa, hasta la primera verificación (incluida)."""
        answers: list[tuple[PendingGoogleLink, GotoResolution]] = []
        for index, item in enumerate(items):
            if index:
                # Pausa entre peticiones: pedirlas seguidas es lo que dispara
                # la verificación de Google (medido el 18/11/2026).
                await self._sleep(self._limits.pause_seconds)
            resolution = await self._resolver.resolve(item.url)
            answers.append((item, resolution))
            if resolution.check is LinkCheck.BLOCKED:
                break
        return answers

    async def preview(self, limit: int) -> BatchReport:
        """Pregunta por unas notas y muestra el antes y después **sin guardar nada**.

        No cuenta intentos ni cambia horas de revisión.

        Args:
            limit: Cuántas notas como máximo.

        Returns:
            Lo que contestó Google por cada una.
        """
        items = await self._store.due(self._plan(), limit)
        report = BatchReport()
        for item, resolution in await self._ask_each(items):
            report.results.append(_result(item, resolution))
            report.stopped_by_google = resolution.check is LinkCheck.BLOCKED
        return report

    async def run_batch(self) -> BatchReport:
        """Corre una tanda y guarda lo que se resolvió.

        Returns:
            Qué pasó con cada nota y si Google detuvo la tanda.
        """
        items = await self._store.due(self._plan(), self._limits.batch_size)
        report = BatchReport()
        for item, resolution in await self._ask_each(items):
            result = await self._record(item, resolution)
            report.results.append(result)
            report.stopped_by_google = resolution.check is LinkCheck.BLOCKED
        if report.results:
            logger.info(
                "Links de Google: tanda terminada",
                extra={
                    "checked": len(report.results),
                    "saved": report.saved,
                    "collisions": report.collisions,
                    "failed": report.count(LinkCheck.FAILED) + report.count(LinkCheck.UNRESOLVED),
                    "stopped_by_google": report.stopped_by_google,
                },
            )
        return report

    async def _record(self, item: PendingGoogleLink, resolution: GotoResolution) -> LinkResult:
        """Guarda el resultado de una nota."""
        now = self._now()
        if resolution.check is LinkCheck.BLOCKED:
            await self._store.record_blocked(item.article_id, now)
            logger.info(
                "Links de Google: Google pidió verificar; la tanda se detiene",
                extra={"article_id": item.article_id, "detail": resolution.detail},
            )
            return _result(item, resolution)
        if resolution.check is not LinkCheck.RESOLVED or resolution.url is None:
            await self._store.record_failure(item.article_id, now)
            logger.info(
                "Links de Google: sin destino",
                extra={
                    "article_id": item.article_id,
                    "check": resolution.check.value,
                    "detail": resolution.detail,
                    "attempts": item.attempts + 1,
                },
            )
            return _result(item, resolution)
        return await self._save(item, resolution.url, now)

    async def _save(self, item: PendingGoogleLink, url: str, now: datetime) -> LinkResult:
        """Cambia el link de la nota y lee su texto (sin IA)."""
        link = resolved_link(url)
        base = _result(item, GotoResolution(LinkCheck.RESOLVED, url=url))
        outcome = await self._store.apply(item.article_id, link, now)
        if outcome is ApplyOutcome.COLLISION:
            # No se junta ni se borra nada: la otra nota ya es la misma con el
            # link real. Esta se queda como está y ya no se intenta.
            await self._store.give_up(item.article_id, self._limits.max_attempts, now)
            logger.warning(
                "Links de Google: otra nota ya tiene ese link; esta se queda como está",
                extra={"article_id": item.article_id, "url_canonical": link.url_canonical},
            )
            return replace(base, collision=True)
        logger.info(
            "Links de Google: link real guardado",
            extra={"article_id": item.article_id, "source_domain": link.source_domain},
        )
        try:
            text = await self._texts.read(
                url=url,
                title=item.title,
                snippet=item.snippet,
                source_domain=link.source_domain,
                source_name=item.source_name,
            )
            await self._text_sink.save_text(item.article_id, text)
        except Exception:
            # El link real ya quedó guardado: una lectura que truena no lo
            # deshace ni detiene la tanda.
            logger.exception(
                "Links de Google: no se pudo leer el texto", extra={"article_id": item.article_id}
            )
            return replace(base, saved=True)
        return replace(base, saved=True, extraction=text.status)


def _result(item: PendingGoogleLink, resolution: GotoResolution) -> LinkResult:
    real = resolution.url if resolution.check is LinkCheck.RESOLVED else None
    return LinkResult(
        article_id=item.article_id,
        title=item.title,
        google_url=item.url,
        check=resolution.check,
        real_url=real,
        source_domain=resolved_link(real).source_domain if real else None,
    )
