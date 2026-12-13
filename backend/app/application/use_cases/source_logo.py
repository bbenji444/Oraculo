"""Entregar el logo del medio de una nota (ADR-0128).

Benji, 12/12/2026: «que salga el logo del periódico o de dónde está
saliendo… aunque sea en chiquito, pero que se vea bien y ordenado». La
pantalla pide ``GET /api/v1/logos/{domain}`` por cada medio; este caso de
uso limpia el dominio, mira la caché y solo si no hay nada lo busca en el
sitio del medio. Lo encontrado dura 30 días y «no tiene» 24 h, así que cada
medio se le pide a su sitio muy pocas veces.

Dos pedidos al mismo tiempo de un dominio sin caché pueden buscarlo dos
veces; se acepta (pasa una vez al mes por medio y no cuesta créditos).

Lo usa el router ``app/api/v1/logos.py``.

No hace: no descarga ni valida la imagen (eso es del buscador y de
``app.domain.source_logos``) ni arma la respuesta HTTP.
"""

import logging

from app.application.ports.source_logos import LogoCachePort, LogoFetcherPort
from app.domain.source_logos import (
    LOGO_MISS_TTL_SECONDS,
    LOGO_TTL_SECONDS,
    SourceLogo,
    normalize_domain,
)

logger = logging.getLogger(__name__)


class GetSourceLogo:
    """Logo de un medio, con caché.

    Args:
        fetcher: Quien lo busca en el sitio del medio.
        cache: Dónde se recuerda lo que ya se buscó.
    """

    def __init__(self, fetcher: LogoFetcherPort, cache: LogoCachePort) -> None:
        self._fetcher = fetcher
        self._cache = cache

    async def get(self, raw_domain: str) -> SourceLogo | None:
        """El logo del medio, o ``None`` si no hay uno que mostrar.

        Args:
            raw_domain: Dominio como llega de la nota o de la URL
                (``"www.Milenio.com"``).

        Returns:
            El logo, o ``None`` si el dominio no es válido o el medio no
            tiene un ícono que sirva (la pantalla pinta su inicial).
        """
        domain = normalize_domain(raw_domain)
        if domain is None:
            return None
        cached = await self._cache.get(domain)
        if cached is not None:
            return cached.logo
        logo = await self._fetcher.fetch(domain)
        if logo is None:
            logger.info("Sin logo para el medio", extra={"domain": domain})
            await self._cache.put_miss(domain, LOGO_MISS_TTL_SECONDS)
        else:
            await self._cache.put_logo(domain, logo, LOGO_TTL_SECONDS)
        return logo
