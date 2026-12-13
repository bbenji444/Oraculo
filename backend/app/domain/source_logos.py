"""Reglas del logo (favicon) de cada medio que se ve junto a sus notas (ADR-0128).

Benji, 12/12/2026: «que salga el logo del periódico o de dónde está
saliendo… aunque sea en chiquito, pero que se vea bien y ordenado». Cada
nota ya trae ``source_domain`` (``eluniversal.com.mx``); con él la API busca
el ícono en el sitio del propio medio.

Aquí viven las decisiones que no dependen de la red, para probarlas sin
internet:

- ``normalize_domain``: limpia el dominio y rechaza lo que no sea un nombre
  público (IP, ``localhost``, puertos), primera barrera contra peticiones a
  la red interna;
- ``rank_icon_links``: de los ``<link rel="icon">`` de la portada, cuáles
  probar y en qué orden (el más grande que no sea SVG primero);
- ``sniff_image_type`` y ``build_logo``: qué es de verdad la imagen, por sus
  primeros bytes y no por lo que diga el servidor.

Lo usan ``GetSourceLogo`` (caso de uso) y los adaptadores de
``app/adapters/logos`` y ``app/adapters/cache``.

No hace: no descarga nada, no lee HTML (eso es del adaptador) ni guarda en
caché.
"""

import re
from dataclasses import dataclass
from urllib.parse import urlsplit

# --- Dominio ------------------------------------------------------------------

# Largo máximo de un nombre de dominio completo (RFC 1035, §2.3.4).
DOMAIN_MAX_CHARS = 253
# Prefijo que se quita: www.milenio.com y milenio.com son el mismo medio.
WWW_PREFIX = "www."
# Cada etiqueta: letras, dígitos y guiones, sin guion al inicio ni al final,
# de 1 a 63 caracteres (RFC 1035 y RFC 1123).
_LABEL = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
# El dominio de nivel superior es solo de letras (.mx, .com): así una IP como
# 10.0.0.1 nunca pasa por nombre.
_TOP_LEVEL = re.compile(r"^[a-z]{2,63}$")
# Nombres reservados que nunca son un medio en internet (RFC 6761, RFC 6762,
# RFC 8375 y los usuales de redes internas): ni se intenta resolverlos.
RESERVED_TOP_LEVELS = frozenset(
    {"localhost", "local", "internal", "test", "invalid", "example", "arpa", "lan", "home"}
)
_MIN_LABELS = 2


def normalize_domain(raw: str) -> str | None:
    """Limpia el dominio de un medio y dice si se puede buscar su logo.

    Pasa a minúsculas, quita espacios alrededor, un punto final y un
    ``www.`` al inicio. Solo acepta nombres públicos simples: etiquetas de
    letras, dígitos y guiones, al menos un punto y dominio final de letras.
    Rechaza IP, puertos, rutas, ``localhost`` y nombres reservados.

    Args:
        raw: Dominio tal como llega (``" WWW.Milenio.com. "``).

    Returns:
        El dominio limpio (``"milenio.com"``), o ``None`` si no es válido.

    Example:
        >>> normalize_domain("www.ElUniversal.com.mx")
        'eluniversal.com.mx'
        >>> normalize_domain("127.0.0.1") is None
        True
    """
    domain = raw.strip().lower()
    domain = domain.removesuffix(".")
    domain = domain.removeprefix(WWW_PREFIX)
    if not domain or len(domain) > DOMAIN_MAX_CHARS:
        return None
    labels = domain.split(".")
    if len(labels) < _MIN_LABELS:
        return None
    if not all(_LABEL.match(label) for label in labels):
        return None
    top = labels[-1]
    if not _TOP_LEVEL.match(top) or top in RESERVED_TOP_LEVELS:
        return None
    return domain


# --- Íconos de la portada -------------------------------------------------------

# Valores de rel que señalan un ícono del sitio. «shortcut icon» se parte en
# palabras y queda cubierto por «icon». «mask-icon» (Safari) es SVG de un
# color y no entra.
ICON_RELS = frozenset({"icon", "apple-touch-icon", "apple-touch-icon-precomposed"})
APPLE_TOUCH_RELS = frozenset({"apple-touch-icon", "apple-touch-icon-precomposed"})
# Apple pide 180×180 para el ícono de inicio y lo usa si no se declara
# ``sizes`` (Human Interface Guidelines, «App icons», tamaños de iPhone).
APPLE_TOUCH_DEFAULT_PX = 180
# Menos de esto se ve borroso en pantallas de alta densidad aun dibujado a
# 16 px (el logo se pinta chico, pero a 2x pide 32 px reales).
ICON_MIN_PX = 32
# Más de esto pesa sin ganar nitidez a tamaño de lista; se prueba después de
# los que quedan entre ICON_MIN_PX y este tope.
ICON_PREFERRED_MAX_PX = 256
SVG_MEDIA_TYPE = "image/svg+xml"
_SVG_SUFFIX = ".svg"
_DATA_SCHEME = "data:"
_SIZE = re.compile(r"^(\d{1,4})x(\d{1,4})$")


@dataclass(frozen=True, slots=True)
class IconLink:
    """Un ``<link>`` de ícono leído de la portada del medio.

    Attributes:
        rel: Valor de ``rel`` en minúsculas (``"shortcut icon"``).
        href: Dirección tal como viene (relativa o absoluta).
        sizes: Valor de ``sizes`` (``"180x180"``, ``"any"``) o vacío.
        media_type: Valor de ``type`` (``"image/png"``) o vacío.
    """

    rel: str
    href: str
    sizes: str = ""
    media_type: str = ""


def _declared_px(link: IconLink) -> int | None:
    """Lado mayor declarado en ``sizes``; ``None`` si no se declaró."""
    sides = [
        max(int(match.group(1)), int(match.group(2)))
        for token in link.sizes.lower().split()
        if (match := _SIZE.match(token))
    ]
    if sides:
        return max(sides)
    if APPLE_TOUCH_RELS & set(link.rel.split()):
        return APPLE_TOUCH_DEFAULT_PX
    return None


def _is_usable(link: IconLink) -> bool:
    """Si el ``<link>`` es un ícono que vale la pena descargar."""
    if not ICON_RELS & set(link.rel.split()):
        return False
    href = link.href.strip()
    if not href or href.lower().startswith(_DATA_SCHEME):
        return False
    # SVG nunca: servido desde nuestro dominio podría traer código (ADR-0128).
    if SVG_MEDIA_TYPE in link.media_type.lower():
        return False
    return not urlsplit(href).path.lower().endswith(_SVG_SUFFIX)


def _rank(link: IconLink) -> tuple[int, int]:
    """Llave de orden: grupo de preferencia y, dentro, el más grande primero."""
    px = _declared_px(link)
    if px is None:
        return (2, 0)
    if px < ICON_MIN_PX:
        return (3, -px)
    if px > ICON_PREFERRED_MAX_PX:
        return (1, px)
    return (0, -px)


def rank_icon_links(links: list[IconLink]) -> list[IconLink]:
    """Ordena los íconos de la portada del que más conviene al que menos.

    Se descartan los SVG, los ``data:`` y los ``rel`` que no son íconos.
    Orden: primero los de 32 a 256 px (el más grande primero; el
    ``apple-touch-icon`` sin ``sizes`` cuenta como 180), luego los de más
    de 256 px (el más chico primero), luego los que no dicen tamaño (en el
    orden de la página) y al final los de menos de 32 px.

    Args:
        links: Los ``<link>`` de la portada, en el orden en que aparecen.

    Returns:
        Los que sirven, en el orden en que se deben probar.

    Example:
        >>> links = [IconLink("icon", "/f.ico"), IconLink("apple-touch-icon", "/a.png")]
        >>> [link.href for link in rank_icon_links(links)]
        ['/a.png', '/f.ico']
    """
    usable = [link for link in links if _is_usable(link)]
    # sorted es estable: a igual llave se respeta el orden de la página.
    return sorted(usable, key=_rank)


# --- La imagen ----------------------------------------------------------------

# Tope del logo guardado: un favicon o apple-touch-icon pesa de 1 a 50 KB;
# 200 KB deja margen sin llenar Redis con imágenes que no son íconos.
LOGO_MAX_BYTES = 200 * 1024
PNG_TYPE = "image/png"
ICO_TYPE = "image/x-icon"
JPEG_TYPE = "image/jpeg"
GIF_TYPE = "image/gif"
WEBP_TYPE = "image/webp"
# Firmas de cada formato (sus especificaciones: PNG §5.2, ICO «ICONDIR»,
# JPEG SOI + marcador, GIF87a/89a, RIFF/WEBP). SVG no tiene firma binaria y
# por eso nunca pasa.
_PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
_ICO_MAGIC = b"\x00\x00\x01\x00"
_JPEG_MAGIC = b"\xff\xd8\xff"
_GIF_MAGIC = b"GIF8"
_RIFF_MAGIC = b"RIFF"
_WEBP_MAGIC = b"WEBP"
# En WEBP, «WEBP» va después de «RIFF» y 4 bytes de tamaño.
_WEBP_TAG_START = 8
_WEBP_TAG_END = 12
_SIGNATURES = (
    (_PNG_MAGIC, PNG_TYPE),
    (_ICO_MAGIC, ICO_TYPE),
    (_JPEG_MAGIC, JPEG_TYPE),
    (_GIF_MAGIC, GIF_TYPE),
)
IMAGE_TYPES = frozenset({PNG_TYPE, ICO_TYPE, JPEG_TYPE, GIF_TYPE, WEBP_TYPE})


def sniff_image_type(data: bytes) -> str | None:
    """Dice qué imagen es por sus primeros bytes.

    No se confía en el ``Content-Type`` del servidor: muchos sirven el ICO
    como ``text/plain`` o un PNG como ``image/x-icon``, y un HTML de error
    con ``200`` no debe pasar por logo.

    Args:
        data: Contenido descargado.

    Returns:
        ``image/png``, ``image/x-icon``, ``image/jpeg``, ``image/gif`` o
        ``image/webp``; ``None`` si no es ninguno (incluido SVG o HTML).
    """
    for magic, media_type in _SIGNATURES:
        if data.startswith(magic):
            return media_type
    if data.startswith(_RIFF_MAGIC) and data[_WEBP_TAG_START:_WEBP_TAG_END] == _WEBP_MAGIC:
        return WEBP_TYPE
    return None


@dataclass(frozen=True, slots=True)
class SourceLogo:
    """El logo listo para servir.

    Attributes:
        content: Bytes de la imagen.
        content_type: Tipo sacado de los bytes (uno de ``IMAGE_TYPES``).
    """

    content: bytes
    content_type: str


@dataclass(frozen=True, slots=True)
class CachedLogo:
    """Lo que dice la caché de un dominio que ya se buscó.

    Attributes:
        logo: El logo, o ``None`` si se buscó y el medio no tiene uno que
            sirva (no se vuelve a buscar hasta que venza).
    """

    logo: SourceLogo | None


def build_logo(data: bytes) -> SourceLogo | None:
    """Convierte lo descargado en logo si es una imagen permitida y no pesa de más.

    Args:
        data: Contenido descargado.

    Returns:
        El logo con su tipo real, o ``None`` si está vacío, pasa de
        ``LOGO_MAX_BYTES`` o no es PNG, ICO, JPEG, GIF ni WEBP.
    """
    if not data or len(data) > LOGO_MAX_BYTES:
        return None
    media_type = sniff_image_type(data)
    if media_type is None:
        return None
    return SourceLogo(data, media_type)


# --- Caché --------------------------------------------------------------------

_SECONDS_PER_HOUR = 3600
_HOURS_PER_DAY = 24
# Un logo encontrado dura 30 días: los medios casi nunca cambian su ícono y
# así cada dominio se pide al sitio, cuando mucho, una vez al mes.
LOGO_TTL_SECONDS = 30 * _HOURS_PER_DAY * _SECONDS_PER_HOUR
# «No tiene logo» dura 24 h: si el sitio estaba caído, se reintenta mañana.
LOGO_MISS_TTL_SECONDS = _HOURS_PER_DAY * _SECONDS_PER_HOUR
