"""Buscador de logos en el sitio del medio (ADR-0128), con httpx2.MockTransport y DNS falso.

Nunca sale a internet: las respuestas las arma ``handler`` y los nombres los
resuelve ``FakeResolver``.
"""

import asyncio
from pathlib import Path

import httpx2
import pytest

from app.adapters.logos.site_logo_fetcher import SiteLogoFetcher, parse_icon_links
from app.adapters.providers.http import USER_AGENT
from app.domain.source_logos import ICO_TYPE, LOGO_MAX_BYTES, PNG_TYPE, SourceLogo

pytestmark = pytest.mark.anyio

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "logos"
PORTADA = (FIXTURES / "portada_con_iconos.html").read_bytes()
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
ICO = b"\x00\x00\x01\x00\x01\x00" + b"\x00" * 64
# IP pública cualquiera (no de documentación: esas no son is_global).
PUBLIC_IP = "201.144.0.10"

Routes = dict[str, httpx2.Response]


class FakeResolver:
    """DNS en memoria: lo que no está, resuelve a una IP pública."""

    def __init__(self, overrides: dict[str, list[str]] | None = None) -> None:
        self.overrides = overrides or {}
        self.asked: list[str] = []

    async def __call__(self, host: str, port: int) -> list[str]:
        self.asked.append(host)
        if host.endswith("no-existe.mx"):
            raise OSError("Name or service not known")
        return self.overrides.get(host, [PUBLIC_IP])


def build(
    routes: Routes,
    resolver: FakeResolver | None = None,
    seen: list[httpx2.Request] | None = None,
    deadline_seconds: float = 5.0,
) -> SiteLogoFetcher:
    requests = seen if seen is not None else []

    def handler(request: httpx2.Request) -> httpx2.Response:
        requests.append(request)
        response = routes.get(str(request.url))
        return response if response is not None else httpx2.Response(404, text="No encontrado")

    return SiteLogoFetcher(
        transport=httpx2.MockTransport(handler),
        resolver=resolver or FakeResolver(),
        deadline_seconds=deadline_seconds,
    )


def html(body: bytes = PORTADA) -> httpx2.Response:
    return httpx2.Response(200, content=body, headers={"Content-Type": "text/html"})


def image(data: bytes, content_type: str = "image/png") -> httpx2.Response:
    return httpx2.Response(200, content=data, headers={"Content-Type": content_type})


def redirect(location: str) -> httpx2.Response:
    return httpx2.Response(301, headers={"Location": location})


async def run(fetcher: SiteLogoFetcher, domain: str) -> SourceLogo | None:
    try:
        return await fetcher.fetch(domain)
    finally:
        await fetcher.aclose()


def urls(requests: list[httpx2.Request]) -> list[str]:
    return [str(r.url) for r in requests]


# --- Lectura del <head> -----------------------------------------------------------


def test_lee_solo_los_link_del_head_y_el_base() -> None:
    links, base = parse_icon_links(
        '<html><head><base href="/mx/"><link rel="Shortcut Icon" href="f.ico">'
        '<link rel="icon"></head><body><link rel="icon" href="/no.png"></body></html>'
    )

    assert base == "/mx/"
    assert [(link.rel, link.href) for link in links] == [("shortcut icon", "f.ico"), ("icon", "")]


def test_html_roto_no_truena() -> None:
    links, base = parse_icon_links('<head><link rel="icon" href="/a.png"><![foo[ x ]]> <<<<>>>')

    assert base is None
    assert [link.href for link in links] == ["/a.png"]


# --- Camino feliz -------------------------------------------------------------------


async def test_sigue_la_redireccion_y_baja_el_apple_touch_icon() -> None:
    seen: list[httpx2.Request] = []
    fetcher = build(
        {
            "https://periodico.mx/": redirect("https://www.periodico.mx/"),
            "https://www.periodico.mx/": html(),
            "https://www.periodico.mx/iconos/apple-touch-icon.png?v=2": image(PNG),
        },
        seen=seen,
    )

    logo = await run(fetcher, "periodico.mx")

    assert logo == SourceLogo(PNG, PNG_TYPE)
    assert urls(seen) == [
        "https://periodico.mx/",
        "https://www.periodico.mx/",
        "https://www.periodico.mx/iconos/apple-touch-icon.png?v=2",
    ]
    assert all(r.headers["User-Agent"] == USER_AGENT for r in seen)


async def test_si_el_mejor_icono_no_es_imagen_prueba_el_siguiente() -> None:
    seen: list[httpx2.Request] = []
    fetcher = build(
        {
            "https://periodico.mx/": html(),
            # Un HTML de error con 200 no pasa por logo.
            "https://periodico.mx/iconos/apple-touch-icon.png?v=2": html(b"<html>Error</html>"),
            "https://periodico.mx/iconos/favicon-32x32.png": image(PNG),
        },
        seen=seen,
    )

    logo = await run(fetcher, "periodico.mx")

    assert logo == SourceLogo(PNG, PNG_TYPE)
    # El SVG nunca se pidió.
    assert not any(u.endswith(".svg") for u in urls(seen))


async def test_sin_iconos_en_la_portada_usa_favicon_ico_y_el_tipo_sale_de_los_bytes() -> None:
    fetcher = build(
        {
            "https://periodico.mx/": html(b"<html><head><title>x</title></head></html>"),
            # El servidor dice text/plain; los bytes dicen ICO.
            "https://periodico.mx/favicon.ico": image(ICO, "text/plain"),
        }
    )

    assert await run(fetcher, "periodico.mx") == SourceLogo(ICO, ICO_TYPE)


async def test_si_la_portada_falla_igual_prueba_favicon_ico() -> None:
    fetcher = build(
        {
            "https://periodico.mx/": httpx2.Response(403, text="Bloqueado"),
            "https://periodico.mx/favicon.ico": image(ICO, "image/vnd.microsoft.icon"),
        }
    )

    assert await run(fetcher, "periodico.mx") == SourceLogo(ICO, ICO_TYPE)


async def test_si_el_dominio_sin_www_no_responde_prueba_con_www() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        if request.url.host == "periodico.mx":
            raise httpx2.ConnectError("Connection refused", request=request)
        if str(request.url) == "https://www.periodico.mx/favicon.ico":
            return image(PNG)
        return httpx2.Response(404)

    fetcher = SiteLogoFetcher(transport=httpx2.MockTransport(handler), resolver=FakeResolver())

    assert await run(fetcher, "periodico.mx") == SourceLogo(PNG, PNG_TYPE)


# --- Lo que no sirve ------------------------------------------------------------------


async def test_rechaza_lo_que_pesa_de_mas() -> None:
    big = PNG + b"\x00" * LOGO_MAX_BYTES
    fetcher = build(
        {
            "https://periodico.mx/": html(),
            "https://periodico.mx/iconos/apple-touch-icon.png?v=2": image(big),
            "https://periodico.mx/iconos/favicon-32x32.png": image(big),
            "https://periodico.mx/favicon.ico": image(big),
        }
    )

    assert await run(fetcher, "periodico.mx") is None


async def test_svg_disfrazado_no_pasa() -> None:
    svg = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
    fetcher = build(
        {
            "https://periodico.mx/": html(b"<head></head>"),
            "https://periodico.mx/favicon.ico": image(svg, "image/x-icon"),
        }
    )

    assert await run(fetcher, "periodico.mx") is None


async def test_sitio_inexistente_devuelve_none_sin_pedir_nada() -> None:
    seen: list[httpx2.Request] = []
    fetcher = build({}, seen=seen)

    assert await run(fetcher, "no-existe.mx") is None
    assert seen == []


async def test_sitio_que_tarda_demasiado_devuelve_none() -> None:
    async def slow(request: httpx2.Request) -> httpx2.Response:
        await asyncio.sleep(1)
        return image(PNG)

    fetcher = SiteLogoFetcher(
        transport=httpx2.MockTransport(slow), resolver=FakeResolver(), deadline_seconds=0.05
    )

    assert await run(fetcher, "periodico.mx") is None


# --- Freno a la red interna (SSRF) ---------------------------------------------------


async def test_dominio_que_resuelve_a_ip_privada_no_se_pide() -> None:
    seen: list[httpx2.Request] = []
    resolver = FakeResolver(
        {"periodico.mx": ["127.0.0.1"], "www.periodico.mx": [PUBLIC_IP, "10.244.214.144"]}
    )
    fetcher = build({"https://periodico.mx/": html()}, resolver=resolver, seen=seen)

    assert await run(fetcher, "periodico.mx") is None
    assert seen == []
    assert resolver.asked == ["periodico.mx", "www.periodico.mx"]


async def test_redireccion_a_una_ip_privada_se_rechaza() -> None:
    seen: list[httpx2.Request] = []
    resolver = FakeResolver({"intranet.periodico.mx": ["192.168.1.20"]})
    fetcher = build(
        {
            "https://periodico.mx/": html(b"<head></head>"),
            "https://periodico.mx/favicon.ico": redirect("http://intranet.periodico.mx/logo.png"),
            "http://intranet.periodico.mx/logo.png": image(PNG),
        },
        resolver=resolver,
        seen=seen,
    )

    assert await run(fetcher, "periodico.mx") is None
    assert "http://intranet.periodico.mx/logo.png" not in urls(seen)
    assert "intranet.periodico.mx" in resolver.asked


@pytest.mark.parametrize(
    ("location", "ip"),
    [
        ("http://169.254.169.254/latest/meta-data/", None),
        ("http://[::1]/logo.png", None),
        ("http://[::ffff:127.0.0.1]/logo.png", None),
        ("https://cdn.periodico.mx:8443/logo.png", None),
        ("ftp://cdn.periodico.mx/logo.png", None),
        ("file:///etc/passwd", None),
        ("https://cdn.periodico.mx/logo.png", "100.64.0.7"),
    ],
)
async def test_redirecciones_peligrosas_no_se_siguen(location: str, ip: str | None) -> None:
    seen: list[httpx2.Request] = []
    resolver = FakeResolver({"cdn.periodico.mx": [ip]} if ip else {})
    # Para las IP escritas en la URL, el DNS falso responde la misma IP, como getaddrinfo.
    for literal in ("169.254.169.254", "::1", "::ffff:127.0.0.1"):
        resolver.overrides[literal] = [literal]
    fetcher = build(
        {
            "https://periodico.mx/": html(b"<head></head>"),
            "https://periodico.mx/favicon.ico": redirect(location),
        },
        resolver=resolver,
        seen=seen,
    )

    assert await run(fetcher, "periodico.mx") is None
    assert urls(seen) == ["https://periodico.mx/", "https://periodico.mx/favicon.ico"]


def hops(n: int) -> str:
    return f"https://periodico.mx/r{n}"


async def test_demasiadas_redirecciones() -> None:
    routes: Routes = {
        "https://periodico.mx/": html(b"<head></head>"),
        "https://periodico.mx/favicon.ico": redirect(hops(1)),
    }
    for n in range(1, 6):
        routes[hops(n)] = redirect(hops(n + 1))
    routes[hops(6)] = image(PNG)
    seen: list[httpx2.Request] = []

    assert await run(build(routes, seen=seen), "periodico.mx") is None
    # Portada + favicon + 3 saltos; el cuarto ya no se pide.
    assert len(seen) == 5
