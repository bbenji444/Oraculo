"""Caché de los logos de los medios sobre Redis (ADR-0128).

Cada dominio vive bajo ``logo:v1:<dominio>``:

- con logo: los bytes de la imagen tal cual (30 días);
- sin logo: un valor vacío (24 h), para no buscarlo en cada nota.

El tipo de la imagen no se guarda: al leer se vuelve a sacar de los bytes
con ``sniff_image_type``. Así, algo que no sea una imagen permitida nunca
sale de la caché como logo; si pasa, se trata como «no hay nada» y se busca
otra vez.

Si Redis falla, el logo no se cae: leer devuelve «no hay nada» (se busca en
el sitio) y guardar se omite, con una advertencia en el registro, igual que
la caché de consultas.

No hace: no decide cuánto dura cada cosa (``app.domain.source_logos``) ni
busca logos.
"""

import logging

from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.domain.source_logos import CachedLogo, SourceLogo, sniff_image_type

logger = logging.getLogger(__name__)

# «v1»: si cambia la forma de guardar, se sube y lo viejo vence solo.
KEY_PREFIX = "logo:v1:"
_MISS = b""


class RedisLogoCache:
    """``LogoCachePort`` sobre Redis."""

    def __init__(self, client: Redis) -> None:
        """Recibe el cliente de Redis compartido.

        Args:
            client: Cliente asíncrono de Redis (sin ``decode_responses``).
        """
        self._client = client

    async def get(self, domain: str) -> CachedLogo | None:
        """Ver ``LogoCachePort.get``."""
        try:
            value = await self._client.get(KEY_PREFIX + domain)
        except RedisError as error:
            logger.warning(f"Caché de logos no disponible al leer: {error}")
            return None
        # Con decode_responses llegaría texto y la imagen ya no serviría: se
        # busca otra vez en el sitio.
        if not isinstance(value, bytes):
            return None
        if value == _MISS:
            return CachedLogo(None)
        media_type = sniff_image_type(value)
        if media_type is None:
            logger.warning(
                "Logo guardado que no es imagen; se busca otra vez", extra={"domain": domain}
            )
            return None
        return CachedLogo(SourceLogo(value, media_type))

    async def put_logo(self, domain: str, logo: SourceLogo, ttl_seconds: int) -> None:
        """Ver ``LogoCachePort.put_logo``."""
        await self._set(domain, logo.content, ttl_seconds)

    async def put_miss(self, domain: str, ttl_seconds: int) -> None:
        """Ver ``LogoCachePort.put_miss``."""
        await self._set(domain, _MISS, ttl_seconds)

    async def _set(self, domain: str, value: bytes, ttl_seconds: int) -> None:
        if ttl_seconds <= 0:
            return
        try:
            await self._client.set(KEY_PREFIX + domain, value, ex=ttl_seconds)
        except RedisError as error:
            logger.warning(f"Caché de logos no disponible al guardar: {error}")
