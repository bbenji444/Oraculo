"""Caché de logos (ADR-0128) contra el Redis de pruebas (REDIS_TEST_URL)."""

import pytest
from redis.asyncio import Redis

from app.adapters.cache.redis_logo_cache import KEY_PREFIX, RedisLogoCache
from app.domain.source_logos import PNG_TYPE, CachedLogo, SourceLogo

pytestmark = [pytest.mark.integration, pytest.mark.anyio]

DOMAIN = "periodico-de-prueba.mx"
LOGO = SourceLogo(b"\x89PNG\r\n\x1a\n" + b"\x00\xff" * 30, PNG_TYPE)


async def test_guarda_y_recupera_los_bytes_con_su_tiempo_de_vida(test_redis: Redis) -> None:
    await test_redis.delete(KEY_PREFIX + DOMAIN)
    cache = RedisLogoCache(test_redis)

    await cache.put_logo(DOMAIN, LOGO, ttl_seconds=60)

    assert await cache.get(DOMAIN) == CachedLogo(LOGO)
    assert await test_redis.get("logo:v1:" + DOMAIN) == LOGO.content
    assert 0 < await test_redis.ttl(KEY_PREFIX + DOMAIN) <= 60
    await test_redis.delete(KEY_PREFIX + DOMAIN)


async def test_recuerda_que_no_hay_logo(test_redis: Redis) -> None:
    await test_redis.delete(KEY_PREFIX + DOMAIN)
    cache = RedisLogoCache(test_redis)

    assert await cache.get(DOMAIN) is None
    await cache.put_miss(DOMAIN, ttl_seconds=60)

    assert await cache.get(DOMAIN) == CachedLogo(None)
    await test_redis.delete(KEY_PREFIX + DOMAIN)


async def test_lo_guardado_que_no_es_imagen_se_vuelve_a_buscar(test_redis: Redis) -> None:
    await test_redis.set(KEY_PREFIX + DOMAIN, b"<svg><script>alert(1)</script></svg>", ex=60)

    assert await RedisLogoCache(test_redis).get(DOMAIN) is None
    await test_redis.delete(KEY_PREFIX + DOMAIN)


async def test_si_redis_no_responde_se_busca_sin_cache() -> None:
    # Puerto sin servidor: leer devuelve "no hay" y guardar se omite.
    broken = Redis.from_url("redis://127.0.0.1:1/0", socket_connect_timeout=0.2)
    cache = RedisLogoCache(broken)

    assert await cache.get(DOMAIN) is None
    await cache.put_logo(DOMAIN, LOGO, ttl_seconds=60)
    await cache.put_miss(DOMAIN, ttl_seconds=60)
    await broken.aclose()
