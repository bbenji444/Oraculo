"""Le pregunta a Google a dónde lleva un link ``google.com/goto``, sin seguirlo (ADR-0115, 0129).

Lo usan dos piezas:

- el adaptador de Google web (``searchapi_web.py``), al buscar, y
- el resolvedor tardío (``ResolveGoogleLinks``, la tarea del reloj y
  ``make resolver-enlaces``), para las notas que se quedaron con su link de Google.

Cada petición es un GET **sin seguir redirecciones** y sin la llave de
SearchApi: solo se lee ``Location``. Si Google contesta con otro
``google.com/goto`` (medido el 13/12/2026: ``google.com`` → 301 a
``www.google.com`` con la misma consulta → 302 al artículo), se pide ese, hasta
``MAX_GOOGLE_HOPS`` saltos y solo a hosts de Google. Qué significa cada
respuesta lo decide ``app.domain.google_links.read_hop``.

Nunca lanza: la red, los códigos HTTP y un ``Location`` raro se vuelven un
``GotoResolution`` (``FAILED``, ``UNRESOLVED`` o ``BLOCKED``).

No hace: no intenta pasar la verificación de Google, no descarga la página del
medio ni toca la base.
"""

import logging
from urllib.parse import parse_qsl, urlsplit, urlunsplit

import httpx2

from app.adapters.providers.http import ProviderHttpClient
from app.domain.errors import ProviderError, ProviderRateLimitError
from app.domain.google_links import MAX_GOOGLE_HOPS, GotoResolution, HopKind, LinkCheck, read_hop

logger = logging.getLogger(__name__)

# Nombre del cliente en los mensajes de error y en el registro.
GOTO_CLIENT_NAME = "google_goto"
# Resolver un link google.com/goto es leer un 302 de Google: tarda
# milisegundos. 5 s bastan y una redirección lenta no frena la búsqueda.
GOTO_TIMEOUT_SECONDS = 5.0
# Un intento: si Google no responde, no vale la espera (la nota se queda con
# su link de Google y el resolvedor tardío lo intenta después).
GOTO_MAX_ATTEMPTS = 1
# Hasta 10 links por página; 4 a la vez para no parecer un ataque a Google.
GOTO_MAX_CONCURRENCY = 4


def build_goto_http(transport: httpx2.AsyncBaseTransport | None = None) -> ProviderHttpClient:
    """Cliente para preguntar por los ``goto``: sin llave, sin seguir redirecciones, sin reintentos.

    Args:
        transport: Transporte de ``httpx2``; solo las pruebas lo pasan.

    Returns:
        El cliente.
    """
    return ProviderHttpClient(
        GOTO_CLIENT_NAME,
        timeout_seconds=GOTO_TIMEOUT_SECONDS,
        max_attempts=GOTO_MAX_ATTEMPTS,
        max_concurrency=GOTO_MAX_CONCURRENCY,
        follow_redirects=False,
        transport=transport,
    )


class GoogleGotoResolver:
    """``GoogleLinkResolverPort``: a dónde lleva un ``google.com/goto``."""

    def __init__(self, http: ProviderHttpClient) -> None:
        """Recibe el cliente HTTP.

        Args:
            http: Cliente **sin llave** y sin seguir redirecciones
                (``build_goto_http``).
        """
        self._http = http

    async def aclose(self) -> None:
        """Cierra las conexiones."""
        await self._http.aclose()

    async def _ask(self, link: str) -> httpx2.Response:
        parts = urlsplit(link)
        # La consulta del link va como parámetros: httpx2 reemplaza la de la
        # URL por los que recibe, y sin ``url=<token>`` Google no redirige
        # (lo atrapó la prueba con la respuesta real, 18/11/2026).
        return await self._http.get(
            urlunsplit((parts.scheme, parts.netloc, parts.path, "", "")),
            dict(parse_qsl(parts.query, keep_blank_values=True)),
        )

    async def resolve(self, link: str) -> GotoResolution:
        """Ver ``GoogleLinkResolverPort.resolve``.

        Args:
            link: Un ``google.com/goto`` (con o sin ``www.``).

        Returns:
            El destino o por qué no lo hay. Nunca lanza.
        """
        current = link
        for _ in range(MAX_GOOGLE_HOPS + 1):
            try:
                response = await self._ask(current)
            except ProviderRateLimitError:
                # 429: Google pide ir más despacio. Igual que su verificación.
                return GotoResolution(LinkCheck.BLOCKED, detail="HTTP 429")
            except (ProviderError, httpx2.HTTPError, httpx2.InvalidURL, ValueError) as error:
                # ``ProviderHttpClient`` traduce la red y los códigos HTTP, pero un
                # link raro puede romper ``urlsplit``/``httpx2`` (ValueError,
                # InvalidURL) o la descompresión (DecodingError, un HTTPError).
                logger.info(f"Google goto: sin respuesta útil ({type(error).__name__})")
                return GotoResolution(LinkCheck.FAILED, detail=type(error).__name__)
            hop = read_hop(current, response.status_code, response.headers.get("location"))
            if hop.kind is HopKind.NEXT_GOTO and hop.url is not None:
                current = hop.url
                continue
            if hop.kind is HopKind.SITE:
                return GotoResolution(LinkCheck.RESOLVED, url=hop.url)
            if hop.kind is HopKind.BLOCKED:
                return GotoResolution(
                    LinkCheck.BLOCKED, detail=f"HTTP {response.status_code} sin redirección"
                )
            return GotoResolution(LinkCheck.UNRESOLVED, detail="redirige a otra página de Google")
        return GotoResolution(LinkCheck.UNRESOLVED, detail="demasiados saltos dentro de Google")
