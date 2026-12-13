"""Arma con piezas reales el resolvedor tardío de links de Google (ADR-0129).

Lo usan la tarea del reloj (``app.worker.tasks.resolve_google_links``, cada
``GOOGLE_LINKS_INTERVAL_MINUTES``) y el comando ``make resolver-enlaces``,
para que los dos hagan exactamente lo mismo: la base, el cliente de Google
sin llave que no sigue redirecciones (``build_goto_http``) y el extractor de
la búsqueda (``build_extractor``). No se arma ninguna IA.

No hace: no decide qué nota toca ni qué hacer con cada respuesta (eso es
``ResolveGoogleLinks``).
"""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import timedelta

from sqlalchemy.ext.asyncio import create_async_engine

from app.adapters.extraction.trafilatura_extractor import build_extractor
from app.adapters.persistence.google_links_repository import PostgresGoogleLinkStore
from app.adapters.persistence.search_repository import PostgresArticleStore
from app.adapters.providers.google_goto import GoogleGotoResolver, build_goto_http
from app.application.use_cases.extraction import ExtractTexts
from app.application.use_cases.google_links import (
    BatchReport,
    GoogleLinkLimits,
    ResolveGoogleLinks,
)
from app.core.config import Settings

logger = logging.getLogger(__name__)


def google_link_limits(settings: Settings) -> GoogleLinkLimits:
    """Las reglas de las tandas, desde la configuración ``GOOGLE_LINKS_*``.

    Args:
        settings: Configuración.

    Returns:
        Tamaño de tanda, pausa, intentos, espera y antigüedad.
    """
    return GoogleLinkLimits(
        batch_size=settings.google_links_batch_size,
        pause_seconds=settings.google_links_pause_seconds,
        max_attempts=settings.google_links_max_attempts,
        retry_base=timedelta(minutes=settings.google_links_retry_base_minutes),
        max_age=timedelta(days=settings.google_links_max_age_days),
    )


@asynccontextmanager
async def google_links_use_case(settings: Settings) -> AsyncIterator[ResolveGoogleLinks]:
    """Abre las conexiones, arma ``ResolveGoogleLinks`` y las cierra al salir.

    Args:
        settings: Configuración.

    Yields:
        El caso de uso listo.
    """
    engine = create_async_engine(settings.database_url(), pool_pre_ping=True)
    resolver = GoogleGotoResolver(build_goto_http())
    extractor = build_extractor(settings)
    try:
        yield ResolveGoogleLinks(
            PostgresGoogleLinkStore(engine),
            resolver,
            ExtractTexts(extractor, settings.extraction_concurrency),
            PostgresArticleStore(engine),
            google_link_limits(settings),
        )
    finally:
        await resolver.aclose()
        await extractor.aclose()
        await engine.dispose()


async def resolve_google_links(settings: Settings) -> BatchReport | None:
    """Una tanda del reloj. Nunca tumba al worker.

    Args:
        settings: Configuración.

    Returns:
        El resumen de la tanda, o ``None`` si algo inesperado falló (queda en
        el registro y la siguiente tanda lo vuelve a intentar).
    """
    try:
        async with google_links_use_case(settings) as use_case:
            return await use_case.run_batch()
    except Exception:
        logger.exception("Links de Google: la tanda falló")
        return None
