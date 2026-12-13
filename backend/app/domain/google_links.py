"""Reglas de los links ``google.com/goto`` de Google web y de su resolución tardía (ADR-0129).

Google web (ADR-0115) da muchos resultados como ``https://www.google.com/goto?url=<token>``:
una redirección que hay que pedirle a Google para saber a dónde lleva. Este
módulo reúne lo que **no** necesita red, para que el adaptador de la búsqueda
(``searchapi_web.py``) y el resolvedor tardío (``google_goto.py`` y el caso de
uso ``ResolveGoogleLinks``) usen exactamente las mismas reglas:

- **Qué hacer con cada respuesta de Google** (``read_hop``): un 302 a un sitio
  es el destino; un 301/302 a otro ``google.com/goto`` es un salto más dentro de
  Google (medido el 13/12/2026: ``google.com/goto`` → 301 a
  ``www.google.com/goto`` con la misma consulta → 302 al artículo); un 200 es
  su página «Verificando tu solicitud» y **no se intenta pasar**.
- **El link nuevo de la nota** (``resolved_link``): URL canónica, su huella y
  el dominio del medio con las mismas reglas que al guardar una nota nueva.
- **Cuándo volver a intentar** (``retry_plan``/``is_due``): pocos intentos,
  con espera que se duplica, y solo links recientes.

No hace: no pide nada a Google ni toca la base.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import StrEnum
from urllib.parse import parse_qs, urljoin, urlsplit

from app.domain.articles import domain_of
from app.domain.dedupe import canonical_url, url_hash
from app.domain.platforms import is_google_host, is_google_redirect

# Inicio de la URL canónica de un link ``goto``: ``canonical_url`` quita el
# ``www.`` y pasa a https (``https://www.google.com/goto?url=…`` se guarda como
# ``https://google.com/goto?url=…``; 98 notas así en la VM el 13/12/2026). La
# consulta SQL y el índice parcial de la migración 0052 usan este mismo texto.
GOOGLE_GOTO_CANONICAL_PREFIX = "https://google.com/goto?"
# Saltos extra dentro de Google antes del destino. Medido el 13/12/2026: uno
# (``google.com`` → ``www.google.com``). Se permite uno más por si Google
# agrega otro paso (http → https); más que eso ya sería un ciclo.
MAX_GOOGLE_HOPS = 2
# ``google.com/url?q=<destino>`` ya trae el destino en el propio link.
_URL_PATH = "/url"
_URL_TARGET_PARAMS = ("q", "url")
_REDIRECT_STATUSES = range(300, 400)
_WEB_SCHEMES = frozenset({"http", "https"})


def site_url(url: str | None) -> str | None:
    """El link, si lleva a un sitio real (``http(s)`` y no de Google).

    Args:
        url: Link a revisar.

    Returns:
        El mismo link, o ``None`` si no es web o es de Google.

    Raises:
        ValueError: Si el link está mal formado (``urlsplit``).

    Example:
        >>> site_url("https://quintafuerza.mx/nota")
        'https://quintafuerza.mx/nota'
        >>> site_url("https://www.google.com/search?q=x") is None
        True
    """
    if not url:
        return None
    parts = urlsplit(url)
    host = (parts.hostname or "").lower()
    # Leer el puerto valida que sea un número (``urlsplit`` no lo revisa hasta
    # aquí); así ``canonical_url`` no truena después con el destino.
    _ = parts.port
    if parts.scheme not in _WEB_SCHEMES or not host or is_google_host(host):
        return None
    return url


def direct_target(url: str) -> str | None:
    """Resuelve sin red un link: el de un sitio o el destino de ``google.com/url?q=``.

    Args:
        url: Link de un resultado o ``Location`` de una redirección.

    Returns:
        El link usable, o ``None`` si no lleva a un sitio real (otra página de
        Google, incluida una redirección ``goto``, que necesita red).

    Raises:
        ValueError: Si el link está mal formado.

    Example:
        >>> direct_target("https://www.google.com/url?q=https://medio.mx/nota&sa=U")
        'https://medio.mx/nota'
    """
    parts = urlsplit(url)
    host = (parts.hostname or "").lower()
    if not is_google_host(host):
        return site_url(url)
    if parts.path == _URL_PATH:
        query = parse_qs(parts.query)
        return next((site_url(query[k][0]) for k in _URL_TARGET_PARAMS if k in query), None)
    return None


class HopKind(StrEnum):
    """Qué significa una respuesta de Google a un link ``goto``."""

    # Redirigió a un sitio real: ese es el destino.
    SITE = "site"
    # Redirigió a otro ``google.com/goto`` (p. ej. ``google.com`` → ``www.``): se pide ese.
    NEXT_GOTO = "next_goto"
    # No redirigió (200 con «Verificando tu solicitud»): no se insiste.
    BLOCKED = "blocked"
    # Redirigió a otra página de Google, sin ``Location`` o mal formado.
    NOT_A_SITE = "not_a_site"


@dataclass(frozen=True, slots=True)
class Hop:
    """Lectura de una respuesta de Google.

    Attributes:
        kind: Qué significa.
        url: El destino (``SITE``) o el siguiente link de Google (``NEXT_GOTO``).
    """

    kind: HopKind
    url: str | None = None


def read_hop(link: str, status: int, location: str | None) -> Hop:
    """Interpreta la respuesta de Google a un link ``goto`` pedido sin seguirlo.

    Args:
        link: El link que se pidió (para resolver un ``Location`` relativo).
        status: Código HTTP de la respuesta.
        location: Encabezado ``Location``, si vino.

    Returns:
        El destino, el siguiente salto dentro de Google, o por qué no hay destino.

    Example:
        >>> read_hop("https://google.com/goto?url=a", 301,
        ...          "https://www.google.com/goto?url=a").kind
        <HopKind.NEXT_GOTO: 'next_goto'>
        >>> read_hop("https://www.google.com/goto?url=a", 200, None).kind
        <HopKind.BLOCKED: 'blocked'>
    """
    if status not in _REDIRECT_STATUSES:
        return Hop(HopKind.BLOCKED)
    if not location:
        return Hop(HopKind.NOT_A_SITE)
    try:
        target = urljoin(link, location)
        if is_google_redirect(target):
            # Solo se sigue dentro de Google: ``is_google_redirect`` exige host de Google.
            return Hop(HopKind.NEXT_GOTO, target)
        found = direct_target(target)
    except ValueError:
        return Hop(HopKind.NOT_A_SITE)
    return Hop(HopKind.SITE, found) if found else Hop(HopKind.NOT_A_SITE)


class LinkCheck(StrEnum):
    """Resultado de preguntarle a Google por un link ``goto``."""

    # Se supo el destino.
    RESOLVED = "resolved"
    # Google pidió verificar (200) o ir más despacio (429): se para la tanda.
    BLOCKED = "blocked"
    # Google redirigió a otra de sus páginas, a un link mal formado o con
    # demasiados saltos: ese link no tiene destino útil por ahora.
    UNRESOLVED = "unresolved"
    # Error de red o HTTP (tiempo agotado, 5xx, 404).
    FAILED = "failed"


@dataclass(frozen=True, slots=True)
class GotoResolution:
    """A dónde lleva un link ``goto``, según Google.

    Attributes:
        check: Qué pasó.
        url: El destino real, solo con ``RESOLVED``.
        detail: Motivo corto para el registro (sin datos sensibles).
    """

    check: LinkCheck
    url: str | None = None
    detail: str | None = None


@dataclass(frozen=True, slots=True)
class ResolvedLink:
    """El link nuevo de una nota cuyo ``goto`` se resolvió.

    Attributes:
        url: El destino tal como lo dio Google (de aquí se extrae el texto).
        url_canonical: Su URL canónica (``articles.url_canonical``).
        url_hash: Su huella (``articles.url_hash``, llave única).
        source_domain: Dominio del medio (``articles.source_domain``).
    """

    url: str
    url_canonical: str
    url_hash: str
    source_domain: str | None


def resolved_link(url: str) -> ResolvedLink:
    """Arma el link nuevo con las mismas reglas que una nota recién encontrada.

    La URL canónica y la huella son las de ``dedupe``; el dominio, el de
    ``RawArticle.create`` (``domain_of`` en minúsculas, sin ``www.`` ni ``amp.``).

    Args:
        url: Destino real que dio Google.

    Returns:
        URL canónica, huella y dominio.

    Example:
        >>> resolved_link("https://www.Forrester.com/blogs/x/?utm_source=g").url_canonical
        'https://forrester.com/blogs/x'
    """
    canonical = canonical_url(url)
    return ResolvedLink(url, canonical, url_hash(canonical), domain_of(url))


def retry_delay(attempts: int, base: timedelta) -> timedelta:
    """Espera antes de volver a intentar un link que ya falló ``attempts`` veces.

    Se duplica con cada falla (con base de 1 h: 1 h, 2 h, 4 h, 8 h, 16 h).

    Args:
        attempts: Intentos fallidos hasta ahora (1 o más).
        base: Espera tras la primera falla (``GOOGLE_LINKS_RETRY_BASE_MINUTES``).

    Returns:
        La espera; ``timedelta(0)`` si aún no ha fallado.
    """
    if attempts <= 0:
        return timedelta(0)
    return base * (1 << (attempts - 1))


@dataclass(frozen=True, slots=True)
class RetryPlan:
    """Qué links tocan ahora.

    Attributes:
        max_attempts: Con estos intentos fallidos el link ya no se intenta.
        seen_after: Solo notas vistas por primera vez después de esto.
        cutoffs: ``cutoffs[n - 1]`` es la última hora de revisión permitida
            para un link con ``n`` intentos fallidos (ahora menos su espera).
    """

    max_attempts: int
    seen_after: datetime
    cutoffs: tuple[datetime, ...]


def retry_plan(
    now: datetime, *, max_attempts: int, retry_base: timedelta, max_age: timedelta
) -> RetryPlan:
    """Calcula las reglas de esta tanda.

    Args:
        now: Ahora (UTC).
        max_attempts: Intentos fallidos con que se deja de intentar.
        retry_base: Espera tras la primera falla; se duplica con cada una.
        max_age: Links más viejos que esto ya no se intentan.

    Returns:
        El plan, para el repositorio y para ``is_due``.
    """
    cutoffs = tuple(now - retry_delay(n, retry_base) for n in range(1, max(max_attempts, 1)))
    return RetryPlan(max_attempts, now - max_age, cutoffs)


def is_due(
    plan: RetryPlan, attempts: int, checked_at: datetime | None, first_seen_at: datetime
) -> bool:
    """Dice si un link pendiente toca en esta tanda (la misma regla que el SQL).

    Args:
        plan: Reglas de la tanda.
        attempts: Intentos fallidos del link.
        checked_at: Última vez que se le preguntó a Google, si alguna.
        first_seen_at: Cuándo se guardó la nota.

    Returns:
        ``True`` si no se rindió, es reciente y ya pasó su espera.
    """
    if attempts >= plan.max_attempts or first_seen_at < plan.seen_after:
        return False
    if attempts <= 0 or checked_at is None:
        return True
    return checked_at <= plan.cutoffs[attempts - 1]
