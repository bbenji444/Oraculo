"""Reglas del logo de cada medio (ADR-0128): dominio, orden de íconos y firma de la imagen."""

import pytest

from app.domain.source_logos import (
    DOMAIN_MAX_CHARS,
    GIF_TYPE,
    ICO_TYPE,
    JPEG_TYPE,
    LOGO_MAX_BYTES,
    LOGO_MISS_TTL_SECONDS,
    LOGO_TTL_SECONDS,
    PNG_TYPE,
    WEBP_TYPE,
    IconLink,
    SourceLogo,
    build_logo,
    normalize_domain,
    rank_icon_links,
    sniff_image_type,
)

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 40


# --- normalize_domain -------------------------------------------------------------


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("eluniversal.com.mx", "eluniversal.com.mx"),
        ("www.eluniversal.com.mx", "eluniversal.com.mx"),
        ("  WWW.Milenio.COM.  ", "milenio.com"),
        ("noticias.xn--mxico-bsa.mx", "noticias.xn--mxico-bsa.mx"),
        ("la-jornada.com.mx", "la-jornada.com.mx"),
        ("www2.medio.mx", "www2.medio.mx"),
    ],
)
def test_normaliza_dominios_validos(raw: str, expected: str) -> None:
    assert normalize_domain(raw) == expected


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "   ",
        "localhost",
        "www.localhost",
        "intranet.localhost",
        "servidor.local",
        "api.internal",
        "127.0.0.1",
        "10.244.214.144",
        "[::1]",
        "::1",
        "milenio.com:8080",
        "milenio.com/ruta",
        "https://milenio.com",
        "user@milenio.com",
        "milenio",
        "milenio.123",
        "-milenio.com",
        "milenio-.com",
        "mil_enio.com",
        "milenio..com",
        "méxico.com",
        "a" * 64 + ".com",
        ("a" * 60 + ".") * 5 + "com",
    ],
)
def test_rechaza_lo_que_no_es_un_nombre_publico(raw: str) -> None:
    assert normalize_domain(raw) is None


def test_largo_maximo_del_dominio() -> None:
    label = "a" * 49 + "."
    long_ok = label * 5 + "com"
    assert len(long_ok) <= DOMAIN_MAX_CHARS
    assert normalize_domain(long_ok) == long_ok
    assert normalize_domain("b" * 10 + "." + long_ok) is None


# --- rank_icon_links ----------------------------------------------------------------


def test_prefiere_el_apple_touch_icon_y_el_mas_grande() -> None:
    links = [
        IconLink("shortcut icon", "/favicon.ico"),
        IconLink("icon", "/icon-16.png", sizes="16x16", media_type="image/png"),
        IconLink("icon", "/icon-32.png", sizes="32x32", media_type="image/png"),
        IconLink("apple-touch-icon", "/apple.png"),
        IconLink("icon", "/icon-96.png", sizes="96x96"),
    ]

    ranked = [link.href for link in rank_icon_links(links)]

    # apple-touch sin sizes cuenta como 180; luego 96 y 32; sin tamaño; < 32 al final.
    assert ranked == ["/apple.png", "/icon-96.png", "/icon-32.png", "/favicon.ico", "/icon-16.png"]


def test_los_enormes_van_despues_de_los_de_tamano_justo() -> None:
    links = [
        IconLink("icon", "/1024.png", sizes="1024x1024"),
        IconLink("icon", "/512.png", sizes="512x512"),
        IconLink("icon", "/192.png", sizes="192x192"),
        IconLink("icon", "/sin-tamano.ico"),
    ]

    ranked = [link.href for link in rank_icon_links(links)]

    assert ranked == ["/192.png", "/512.png", "/1024.png", "/sin-tamano.ico"]


def test_nunca_svg_ni_data_ni_rels_que_no_son_icono() -> None:
    links = [
        IconLink("icon", "/logo.svg"),
        IconLink("icon", "/logo.SVG?v=3"),
        IconLink("icon", "/logo", media_type="image/svg+xml"),
        IconLink("icon", "/any", sizes="any", media_type="image/svg+xml"),
        IconLink("mask-icon", "/safari.png"),
        IconLink("stylesheet", "/estilos.css"),
        IconLink("preload", "/fuente.woff2"),
        IconLink("icon", "data:image/png;base64,AAAA"),
        IconLink("icon", "   "),
        IconLink("apple-touch-icon-precomposed", "/pre.png"),
    ]

    assert [link.href for link in rank_icon_links(links)] == ["/pre.png"]


def test_varios_tamanos_en_sizes_toma_el_mayor() -> None:
    links = [
        IconLink("icon", "/multi.ico", sizes="16x16 32x32 48x48"),
        IconLink("icon", "/40.png", sizes="40x40"),
    ]

    assert [link.href for link in rank_icon_links(links)] == ["/multi.ico", "/40.png"]


def test_sin_iconos_devuelve_lista_vacia() -> None:
    assert rank_icon_links([]) == []


# --- sniff_image_type y build_logo ------------------------------------------------


@pytest.mark.parametrize(
    ("data", "expected"),
    [
        (PNG, PNG_TYPE),
        (b"\x00\x00\x01\x00\x01\x00" + b"\x00" * 20, ICO_TYPE),
        (b"\xff\xd8\xff\xe0" + b"\x00" * 20, JPEG_TYPE),
        (b"GIF89a" + b"\x00" * 20, GIF_TYPE),
        (b"GIF87a" + b"\x00" * 20, GIF_TYPE),
        (b"RIFF\x24\x00\x00\x00WEBPVP8 " + b"\x00" * 20, WEBP_TYPE),
    ],
)
def test_reconoce_cada_formato_por_su_firma(data: bytes, expected: str) -> None:
    assert sniff_image_type(data) == expected


@pytest.mark.parametrize(
    "data",
    [
        b"",
        b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        b'<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>',
        b"<!doctype html><html><body>No encontrado</body></html>",
        b"RIFF\x24\x00\x00\x00WAVEfmt ",
        b"\x00\x00\x02\x00cursor",
        b"\x89PN",
    ],
)
def test_svg_html_y_otros_no_pasan(data: bytes) -> None:
    assert sniff_image_type(data) is None
    assert build_logo(data) is None


def test_build_logo_usa_el_tipo_de_los_bytes() -> None:
    assert build_logo(PNG) == SourceLogo(PNG, PNG_TYPE)


def test_build_logo_rechaza_lo_que_pesa_de_mas() -> None:
    at_limit = PNG + b"\x00" * (LOGO_MAX_BYTES - len(PNG))

    assert build_logo(at_limit) is not None
    assert build_logo(at_limit + b"\x00") is None


def test_lo_encontrado_dura_mas_que_lo_que_no() -> None:
    assert LOGO_TTL_SECONDS == 30 * 24 * 3600
    assert LOGO_MISS_TTL_SECONDS == 24 * 3600
