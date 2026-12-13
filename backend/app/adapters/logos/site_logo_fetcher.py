"""Buscar el logo de un medio en su propio sitio (ADR-0128).

Pasos, para un dominio ya limpio (``eluniversal.com.mx``):

1. Baja la portada ``https://<dominio>/`` (si no responde, prueba
   ``https://www.<dominio>/``), leyendo como mucho 512 KB.
2. Lee los ``<link rel="icon">`` y ``apple-touch-icon`` del ``<head>``
   con ``html.parser`` (biblioteca estándar) y prueba los mejores según
   ``rank_icon_links`` (nunca SVG).
3. Si ninguno sirve, prueba ``/favicon.ico``.
4. Cada imagen se valida con ``build_logo``: 200, hasta 200 KB y firma de
   PNG, ICO, JPEG, GIF o WEBP en los primeros bytes.

**Freno a peticiones hacia la red interna (SSRF).** Antes de cada petición,
también en cada salto de una redirección (se siguen a mano, máximo 3, solo
``http``/``https`` en sus puertos normales), se resuelve el nombre y se
rechaza si **alguna** de sus direcciones no es pública
(``ipaddress.ip_address(x).is_global``). Queda un riesgo residual: el
cliente HTTP vuelve a resolver el nombre al conectarse y un DNS malicioso
podría contestar distinto la segunda vez (DNS rebinding). Se acepta porque
la ruta pide sesión, solo devuelve imágenes con firma válida y de hasta
200 KB, y nunca el HTML ni los errores del sitio (ver ADR-0128).

Usa su propio ``httpx2.AsyncClient`` y no ``ProviderHttpClient``: aquí hace
falta revisar cada redirección antes de seguirla y cortar la descarga al
pasar el tope de bytes, y ese cliente sigue las redirecciones solo y lee la
respuesta completa. Sí comparte su ``USER_AGENT``.

No hace: no reintenta (un medio caído se vuelve a probar en 24 h, cuando
vence la caché), no guarda en caché ni decide qué ícono conviene (eso es de
``app.domain.source_logos``). Nunca lanza por fallas del sitio: devuelve
``None``.
"""

import asyncio
import ipaddress
import logging
import socket
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

import httpx2

from app.adapters.providers.http import USER_AGENT
from app.domain.source_logos import (
    LOGO_MAX_BYTES,
    WWW_PREFIX,
    IconLink,
    SourceLogo,
    build_logo,
    rank_icon_links,
)

logger = logging.getLogger(__name__)

# Tiempo máximo de cada petición (conectar, leer): un sitio que tarda más
# de esto en dar su ícono no vale la espera de la pantalla.
REQUEST_TIMEOUT_SECONDS = 5.0
# Tiempo total para un dominio (portada + íconos + redirecciones). La
# imagen la espera un <img> de la lista: no debe quedarse colgada.
FETCH_DEADLINE_SECONDS = 10.0
# Sitios consultados a la vez: al abrir una lista con muchos medios nuevos
# no se lanza una ráfaga de conexiones desde el servidor.
MAX_CONCURRENCY = 4
# Saltos de redirección permitidos: medio.com → www.medio.com → /mx/ cabe.
MAX_REDIRECTS = 3
# De la portada se lee lo justo para el <head>: los portales grandes pasan
# de 1 MB, pero sus <link> de ícono van al principio.
HOMEPAGE_MAX_BYTES = 512 * 1024
# Íconos de la portada que se prueban antes de ir a /favicon.ico.
MAX_ICON_ATTEMPTS = 3
# <link> que se leen como mucho de una portada: una página rara con miles no
# debe llenar la memoria.
MAX_LINKS_READ = 100
FAVICON_PATH = "/favicon.ico"
# Solo http y https, en su puerto normal: una redirección a otro puerto
# (un panel interno, una base) no se sigue.
DEFAULT_PORTS = {"http": 80, "https": 443}
_HTTP_OK = 200
_ACCEPT = "text/html,image/png,image/x-icon,image/*;q=0.8,*/*;q=0.5"

Resolver = Callable[[str, int], Awaitable[list[str]]]


async def resolve_host(host: str, port: int) -> list[str]:
    """Direcciones IP de un nombre, con el DNS del sistema.

    Args:
        host: Nombre o IP.
        port: Puerto (``getaddrinfo`` lo pide).

    Returns:
        Las direcciones como texto.

    Raises:
        OSError: Si el nombre no existe o el DNS no responde.
    """
    loop = asyncio.get_running_loop()
    infos = await loop.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    return [str(info[4][0]) for info in infos]


class _IconLinkParser(HTMLParser):
    """Junta los ``<link>`` y el ``<base>`` del ``<head>``; se detiene en ``<body>``."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.links: list[IconLink] = []
        self.base_href: str | None = None
        self._done = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if self._done:
            return
        if tag == "body":
            self._done = True
            return
        values = {name: (value or "").strip() for name, value in attrs}
        if tag == "base" and self.base_href is None and values.get("href"):
            self.base_href = values["href"]
        elif tag == "link" and values.get("rel") and len(self.links) < MAX_LINKS_READ:
            self.links.append(
                IconLink(
                    rel=values["rel"].lower(),
                    href=values.get("href", ""),
                    sizes=values.get("sizes", ""),
                    media_type=values.get("type", ""),
                )
            )

    def handle_endtag(self, tag: str) -> None:
        if tag == "head":
            self._done = True


def parse_icon_links(html: str) -> tuple[list[IconLink], str | None]:
    """Lee los ``<link>`` del ``<head>`` de una portada.

    Args:
        html: HTML de la portada (puede venir cortado).

    Returns:
        Los ``<link>`` con ``rel`` en el orden de la página y el ``href``
        de ``<base>`` si hay uno.
    """
    parser = _IconLinkParser()
    try:
        parser.feed(html)
    except (AssertionError, ValueError):
        # html.parser aún lanza AssertionError con algunas secciones
        # «<![…» mal formadas; se usa lo que alcanzó a leer.
        logger.info("Portada con HTML que no se pudo leer completo")
    return parser.links, parser.base_href


@dataclass(frozen=True, slots=True)
class _Fetched:
    """Lo que respondió una dirección después de seguir sus redirecciones."""

    url: str
    status: int
    body: bytes
    truncated: bool


async def _read_limited(response: httpx2.Response, max_bytes: int) -> tuple[bytes, bool]:
    """Lee hasta ``max_bytes`` y dice si quedó algo sin leer."""
    data = bytearray()
    async for chunk in response.aiter_bytes():
        data += chunk
        if len(data) > max_bytes:
            return bytes(data[:max_bytes]), True
    return bytes(data), False


class SiteLogoFetcher:
    """``LogoFetcherPort`` que busca el ícono en el sitio del medio."""

    def __init__(
        self,
        *,
        transport: httpx2.AsyncBaseTransport | None = None,
        resolver: Resolver = resolve_host,
        timeout_seconds: float = REQUEST_TIMEOUT_SECONDS,
        deadline_seconds: float = FETCH_DEADLINE_SECONDS,
    ) -> None:
        """Configura el cliente.

        Args:
            transport: Transporte de ``httpx2``; las pruebas pasan un
                ``MockTransport``.
            resolver: Cómo se resuelven los nombres; las pruebas pasan uno
                falso para no usar el DNS.
            timeout_seconds: Tiempo máximo de cada petición.
            deadline_seconds: Tiempo total por dominio.
        """
        self._resolver = resolver
        self._deadline = deadline_seconds
        self._semaphore = asyncio.Semaphore(MAX_CONCURRENCY)
        self._client = httpx2.AsyncClient(
            timeout=httpx2.Timeout(timeout_seconds),
            headers={"User-Agent": USER_AGENT, "Accept": _ACCEPT},
            transport=transport,
            # Cada salto se revisa con _is_public antes de seguirlo.
            follow_redirects=False,
        )

    async def aclose(self) -> None:
        """Cierra las conexiones abiertas."""
        await self._client.aclose()

    async def fetch(self, domain: str) -> SourceLogo | None:
        """Ver ``LogoFetcherPort.fetch``."""
        try:
            async with asyncio.timeout(self._deadline):
                for host in (domain, WWW_PREFIX + domain):
                    page = await self._get(f"https://{host}/", HOMEPAGE_MAX_BYTES)
                    # Sin respuesta (nombre sin servidor, caído): con www a veces sí.
                    if page is not None:
                        return await self._logo_from(page)
        except TimeoutError:
            logger.info("El sitio del medio tardó demasiado", extra={"domain": domain})
        return None

    async def _logo_from(self, page: _Fetched) -> SourceLogo | None:
        """Prueba los íconos de la portada y luego ``/favicon.ico``."""
        urls: list[str] = []
        if page.status == _HTTP_OK:
            links, base_href = parse_icon_links(page.body.decode("utf-8", errors="replace"))
            base = urljoin(page.url, base_href) if base_href else page.url
            ranked = rank_icon_links(links)[:MAX_ICON_ATTEMPTS]
            urls = [urljoin(base, link.href.strip()) for link in ranked]
        urls.append(urljoin(page.url, FAVICON_PATH))
        # dict.fromkeys quita repetidos sin perder el orden.
        for url in dict.fromkeys(urls):
            image = await self._get(url, LOGO_MAX_BYTES)
            if image is None or image.status != _HTTP_OK or image.truncated:
                continue
            logo = build_logo(image.body)
            if logo is not None:
                return logo
        return None

    async def _get(self, url: str, max_bytes: int) -> _Fetched | None:
        """GET con las redirecciones revisadas a mano y tope de bytes.

        Returns:
            Lo que respondió la última dirección (cualquier código), o
            ``None`` si no se pudo conectar, una dirección no es pública o
            hubo demasiadas redirecciones.
        """
        current = url
        for _ in range(MAX_REDIRECTS + 1):
            if not await self._is_public(current):
                return None
            try:
                async with self._semaphore, self._client.stream("GET", current) as response:
                    if response.has_redirect_location:
                        current = urljoin(str(response.url), response.headers["location"])
                        continue
                    if response.status_code != _HTTP_OK:
                        return _Fetched(str(response.url), response.status_code, b"", False)
                    body, truncated = await _read_limited(response, max_bytes)
                    return _Fetched(str(response.url), response.status_code, body, truncated)
            except (httpx2.HTTPError, httpx2.InvalidURL) as error:
                logger.info(
                    "No se pudo bajar del sitio del medio",
                    extra={"url": current, "error": type(error).__name__},
                )
                return None
        logger.info("Demasiadas redirecciones en el sitio del medio", extra={"url": url})
        return None

    async def _is_public(self, url: str) -> bool:
        """Si la dirección es http(s) en su puerto normal y su nombre solo lleva a IP públicas."""
        target = _target(url)
        if target is None:
            return False
        host, port = target
        try:
            addresses = await self._resolver(host, port)
        except (OSError, UnicodeError):
            return False
        return bool(addresses) and all(_is_global(address, url) for address in addresses)


def _target(url: str) -> tuple[str, int] | None:
    """Nombre y puerto a resolver, o ``None`` si el esquema o el puerto no se permiten."""
    parts = urlsplit(url)
    default_port = DEFAULT_PORTS.get(parts.scheme.lower())
    if default_port is None:
        return None
    try:
        port = parts.port
    except ValueError:
        return None
    host = parts.hostname
    if not host or port not in (None, default_port):
        return None
    return host, default_port


def _is_global(address: str, url: str) -> bool:
    """Si una dirección resuelta es pública; si no, lo deja en el registro."""
    try:
        # IPv6 de enlace local puede traer «%interfaz».
        ip = ipaddress.ip_address(address.split("%", 1)[0])
    except ValueError:
        return False
    if not ip.is_global:
        logger.warning(
            "Se rechazó pedir un logo a una dirección que no es pública",
            extra={"url": url, "ip": str(ip)},
        )
        return False
    return True
