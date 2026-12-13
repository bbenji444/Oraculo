"""Puertos del logo de cada medio (ADR-0128).

- ``LogoFetcherPort``: busca el ícono en el sitio del propio medio. Lo
  implementa ``app/adapters/logos/site_logo_fetcher.py``; las pruebas usan
  uno en memoria.
- ``LogoCachePort``: recuerda lo encontrado (y lo que no) para no volver a
  pedirlo al sitio. Lo implementa ``app/adapters/cache/redis_logo_cache.py``.

Los usa ``GetSourceLogo``.

No hace: no decide cuánto dura cada cosa en caché ni qué imagen sirve (eso
es de ``app.domain.source_logos``).
"""

from typing import Protocol

from app.domain.source_logos import CachedLogo, SourceLogo


class LogoFetcherPort(Protocol):
    """Descarga el logo de un medio desde su sitio."""

    async def fetch(self, domain: str) -> SourceLogo | None:
        """Busca el logo del medio en su portada y en ``/favicon.ico``.

        Nunca lanza por fallas de red ni del sitio: si el medio está caído,
        tarda demasiado o no tiene un ícono que sirva, devuelve ``None``.

        Args:
            domain: Dominio ya limpio con ``normalize_domain``.

        Returns:
            El logo, o ``None`` si no hay uno que sirva.
        """
        ...

    async def aclose(self) -> None:
        """Cierra las conexiones abiertas."""
        ...


class LogoCachePort(Protocol):
    """Lo que ya se buscó de cada dominio."""

    async def get(self, domain: str) -> CachedLogo | None:
        """Lo guardado de un dominio.

        Args:
            domain: Dominio limpio.

        Returns:
            ``CachedLogo`` (con el logo, o con ``None`` si se buscó y no
            hubo) o ``None`` si no hay nada vigente y hay que buscarlo.
        """
        ...

    async def put_logo(self, domain: str, logo: SourceLogo, ttl_seconds: int) -> None:
        """Guarda el logo encontrado.

        Args:
            domain: Dominio limpio.
            logo: El logo validado.
            ttl_seconds: Segundos que dura vigente.
        """
        ...

    async def put_miss(self, domain: str, ttl_seconds: int) -> None:
        """Recuerda que el medio no tiene logo, para no buscarlo en cada nota.

        Args:
            domain: Dominio limpio.
            ttl_seconds: Segundos que dura vigente.
        """
        ...
