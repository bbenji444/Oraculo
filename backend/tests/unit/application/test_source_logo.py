"""Caso de uso GetSourceLogo (ADR-0128) con buscador y caché en memoria."""

import pytest

from app.application.use_cases.source_logo import GetSourceLogo
from app.domain.source_logos import (
    LOGO_MISS_TTL_SECONDS,
    LOGO_TTL_SECONDS,
    PNG_TYPE,
    CachedLogo,
    SourceLogo,
)

pytestmark = pytest.mark.anyio

LOGO = SourceLogo(b"\x89PNG\r\n\x1a\n" + b"\x00" * 20, PNG_TYPE)


class FakeFetcher:
    def __init__(self, result: SourceLogo | None) -> None:
        self.result = result
        self.calls: list[str] = []

    async def fetch(self, domain: str) -> SourceLogo | None:
        self.calls.append(domain)
        return self.result

    async def aclose(self) -> None:
        return None


class FakeCache:
    def __init__(self) -> None:
        self.entries: dict[str, tuple[CachedLogo, int]] = {}

    async def get(self, domain: str) -> CachedLogo | None:
        entry = self.entries.get(domain)
        return entry[0] if entry else None

    async def put_logo(self, domain: str, logo: SourceLogo, ttl_seconds: int) -> None:
        self.entries[domain] = (CachedLogo(logo), ttl_seconds)

    async def put_miss(self, domain: str, ttl_seconds: int) -> None:
        self.entries[domain] = (CachedLogo(None), ttl_seconds)


async def test_sin_cache_lo_busca_y_lo_guarda_30_dias() -> None:
    fetcher, cache = FakeFetcher(LOGO), FakeCache()

    logo = await GetSourceLogo(fetcher, cache).get("www.Milenio.com")

    assert logo == LOGO
    # Se busca y se guarda con el dominio limpio, sin www.
    assert fetcher.calls == ["milenio.com"]
    assert cache.entries["milenio.com"] == (CachedLogo(LOGO), LOGO_TTL_SECONDS)


async def test_con_cache_no_vuelve_a_buscar() -> None:
    fetcher, cache = FakeFetcher(None), FakeCache()
    await cache.put_logo("milenio.com", LOGO, LOGO_TTL_SECONDS)

    logo = await GetSourceLogo(fetcher, cache).get("milenio.com")

    assert logo == LOGO
    assert fetcher.calls == []


async def test_sin_logo_guarda_la_falta_24_horas_y_no_insiste() -> None:
    fetcher, cache = FakeFetcher(None), FakeCache()
    use_case = GetSourceLogo(fetcher, cache)

    first = await use_case.get("medio-sin-icono.mx")
    second = await use_case.get("www.medio-sin-icono.mx")

    assert first is None
    assert second is None
    assert fetcher.calls == ["medio-sin-icono.mx"]
    assert cache.entries["medio-sin-icono.mx"] == (CachedLogo(None), LOGO_MISS_TTL_SECONDS)


@pytest.mark.parametrize("raw", ["localhost", "127.0.0.1", "milenio.com:8080", ""])
async def test_dominio_invalido_ni_busca_ni_guarda(raw: str) -> None:
    fetcher, cache = FakeFetcher(LOGO), FakeCache()

    assert await GetSourceLogo(fetcher, cache).get(raw) is None
    assert fetcher.calls == []
    assert cache.entries == {}
