"""Le pregunta a Google por un ``google.com/goto`` sin seguirlo (ADR-0129), sin red.

Las respuestas imitan lo medido a mano el 13/12/2026: ``google.com/goto`` →
301 a ``www.google.com/goto`` con la misma consulta → 302 al artículo. Los
destinos son de prueba.
"""

from collections.abc import Callable

import httpx2
import pytest

from app.adapters.providers.google_goto import GoogleGotoResolver, build_goto_http
from app.domain.google_links import LinkCheck

pytestmark = pytest.mark.anyio

STORED = "https://google.com/goto?gsessionid=abc123&url=CAESprueba"
WWW = "https://www.google.com/goto?gsessionid=abc123&url=CAESprueba"
ARTICLE = "https://www.forrester.com/blogs/ciberseguridad-2027/"
VERIFICATION_PAGE = "<html><body>Verificando tu solicitud.</body></html>"


def resolver(handler: Callable[[httpx2.Request], httpx2.Response]) -> GoogleGotoResolver:
    return GoogleGotoResolver(build_goto_http(httpx2.MockTransport(handler)))


class Google:
    """google.com → 301 a www; www → 302 al artículo (o lo que se le pida)."""

    def __init__(self, www_answer: httpx2.Response | None = None) -> None:
        self.requests: list[httpx2.Request] = []
        self._www = www_answer or httpx2.Response(302, headers={"Location": ARTICLE})

    def __call__(self, request: httpx2.Request) -> httpx2.Response:
        self.requests.append(request)
        if request.url.host == "google.com":
            return httpx2.Response(301, headers={"Location": WWW})
        return self._www


async def test_sigue_el_301_de_google_y_lee_el_302_al_articulo() -> None:
    google = Google()

    resolution = await resolver(google).resolve(STORED)

    assert (resolution.check, resolution.url) == (LinkCheck.RESOLVED, ARTICLE)
    assert [r.url.host for r in google.requests] == ["google.com", "www.google.com"]
    # La consulta viaja completa en los dos saltos y sin llave de SearchApi.
    for request in google.requests:
        assert request.url.params["url"] == "CAESprueba"
        assert request.url.params["gsessionid"] == "abc123"
        assert "authorization" not in request.headers


async def test_la_verificacion_de_google_detiene_sin_insistir() -> None:
    google = Google(httpx2.Response(200, text=VERIFICATION_PAGE))

    resolution = await resolver(google).resolve(STORED)

    assert resolution.check is LinkCheck.BLOCKED
    assert resolution.url is None
    assert len(google.requests) == 2


async def test_un_429_cuenta_como_verificacion() -> None:
    resolution = await resolver(lambda r: httpx2.Response(429)).resolve(WWW)

    assert resolution.check is LinkCheck.BLOCKED


async def test_una_redireccion_a_otra_pagina_de_google_no_se_resuelve() -> None:
    google = Google(httpx2.Response(302, headers={"Location": "https://consent.google.com/ml?x=1"}))

    resolution = await resolver(google).resolve(STORED)

    assert resolution.check is LinkCheck.UNRESOLVED
    assert resolution.url is None


async def test_un_error_de_red_es_una_falla() -> None:
    def down(request: httpx2.Request) -> httpx2.Response:
        raise httpx2.ConnectError("sin red", request=request)

    resolution = await resolver(down).resolve(WWW)

    assert resolution.check is LinkCheck.FAILED
    assert resolution.detail == "ProviderUnavailableError"


async def test_un_error_del_servidor_de_google_es_una_falla() -> None:
    assert (await resolver(lambda r: httpx2.Response(503)).resolve(WWW)).check is LinkCheck.FAILED


async def test_un_error_de_httpx_al_leer_es_una_falla() -> None:
    def broken(request: httpx2.Request) -> httpx2.Response:
        raise httpx2.DecodingError("respuesta comprimida rota", request=request)

    assert (await resolver(broken).resolve(WWW)).check is LinkCheck.FAILED


async def test_un_ciclo_dentro_de_google_se_corta() -> None:
    calls: list[httpx2.Request] = []

    def loop(request: httpx2.Request) -> httpx2.Response:
        calls.append(request)
        return httpx2.Response(301, headers={"Location": WWW})

    resolution = await resolver(loop).resolve(STORED)

    assert resolution.check is LinkCheck.UNRESOLVED
    # El pedido original más MAX_GOOGLE_HOPS (2) saltos.
    assert len(calls) == 3


async def test_la_redireccion_a_google_url_q_lleva_al_destino() -> None:
    def via_url(request: httpx2.Request) -> httpx2.Response:
        return httpx2.Response(
            302, headers={"Location": "https://www.google.com/url?q=https://quintafuerza.mx/n"}
        )

    resolution = await resolver(via_url).resolve(WWW)

    assert (resolution.check, resolution.url) == (LinkCheck.RESOLVED, "https://quintafuerza.mx/n")


async def test_cierra_su_cliente() -> None:
    goto = resolver(Google())

    await goto.aclose()
