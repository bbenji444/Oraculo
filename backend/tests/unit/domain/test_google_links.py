"""Reglas sin red de los links ``google.com/goto`` y de su resolución tardía (ADR-0129)."""

from datetime import UTC, datetime, timedelta

import pytest

from app.domain.dedupe import canonical_url, url_hash
from app.domain.google_links import (
    GOOGLE_GOTO_CANONICAL_PREFIX,
    HopKind,
    direct_target,
    is_due,
    read_hop,
    resolved_link,
    retry_delay,
    retry_plan,
    site_url,
)

NOW = datetime(2026, 12, 13, 18, 0, tzinfo=UTC)
# Forma del link que dio Google web el 09/12/2026 (token de prueba).
GOTO = "https://www.google.com/goto?gsessionid=abc123&url=CAESprueba"
STORED = canonical_url(GOTO)
HOUR = timedelta(hours=1)


def test_el_link_guardado_empieza_con_el_prefijo_de_la_consulta_y_del_indice() -> None:
    # canonical_url quita el www.: así están las 98 notas de la VM.
    assert STORED.startswith(GOOGLE_GOTO_CANONICAL_PREFIX)
    assert STORED == "https://google.com/goto?gsessionid=abc123&url=CAESprueba"


# --- Qué significa cada respuesta de Google ---


def test_el_301_de_google_com_a_www_es_un_salto_mas_dentro_de_google() -> None:
    # Medido el 13/12/2026: google.com/goto → 301 a www.google.com/goto.
    hop = read_hop(STORED, 301, GOTO)

    assert (hop.kind, hop.url) == (HopKind.NEXT_GOTO, GOTO)


def test_el_302_a_un_sitio_es_el_destino() -> None:
    hop = read_hop(GOTO, 302, "https://www.forrester.com/blogs/nota/")

    assert (hop.kind, hop.url) == (HopKind.SITE, "https://www.forrester.com/blogs/nota/")


def test_un_location_relativo_a_otro_goto_se_completa_con_el_host_de_google() -> None:
    hop = read_hop(STORED, 301, "/goto?url=CAESprueba")

    assert (hop.kind, hop.url) == (HopKind.NEXT_GOTO, "https://google.com/goto?url=CAESprueba")


@pytest.mark.parametrize("status", [200, 204, 404])
def test_sin_redireccion_es_la_verificacion_de_google(status: int) -> None:
    assert read_hop(GOTO, status, None).kind is HopKind.BLOCKED


@pytest.mark.parametrize(
    "location",
    [
        None,
        "",
        "https://consent.google.com/ml?continue=x",
        "https://www.google.com/search?q=x",
        "ftp://medio.mx/nota",
        "https://[malformado/x",
        "https://medio.mx:puerto/nota",
    ],
)
def test_una_redireccion_que_no_lleva_a_un_sitio(location: str | None) -> None:
    assert read_hop(GOTO, 302, location).kind is HopKind.NOT_A_SITE


def test_la_redireccion_a_google_url_q_lleva_al_destino() -> None:
    hop = read_hop(GOTO, 302, "https://www.google.com/url?q=https://quintafuerza.mx/nota")

    assert (hop.kind, hop.url) == (HopKind.SITE, "https://quintafuerza.mx/nota")


def test_un_salto_solo_se_sigue_hacia_google() -> None:
    # Un /goto de otro sitio no es de Google: es un destino más.
    hop = read_hop(GOTO, 302, "https://medio.mx/goto?url=x")

    assert hop.kind is HopKind.SITE


@pytest.mark.parametrize(
    ("url", "expected"),
    [
        ("https://medio.mx/nota", "https://medio.mx/nota"),
        ("https://www.google.com/url?q=https://medio.mx/n&sa=U", "https://medio.mx/n"),
        ("https://www.google.com/url?url=https://medio.mx/n", "https://medio.mx/n"),
        ("https://www.google.com/goto?url=abc", None),
        ("https://news.google.com/rss/articles/x", None),
        ("mailto:alguien@medio.mx", None),
    ],
)
def test_links_que_se_resuelven_sin_red(url: str, expected: str | None) -> None:
    assert direct_target(url) == expected


def test_site_url_sin_link_es_none() -> None:
    assert site_url(None) is None
    assert site_url("") is None


# --- El link nuevo de la nota ---


def test_el_link_real_usa_las_reglas_de_una_nota_nueva() -> None:
    link = resolved_link("https://www.Microsofters.com/2026/12/nota/?utm_source=google")

    assert link.url == "https://www.Microsofters.com/2026/12/nota/?utm_source=google"
    assert link.url_canonical == "https://microsofters.com/2026/12/nota"
    assert link.url_hash == url_hash(link.url_canonical)
    assert link.source_domain == "microsofters.com"


def test_el_link_real_de_una_red_queda_con_su_dominio() -> None:
    link = resolved_link("https://m.facebook.com/pagina/posts/pfbid01")

    assert link.url_canonical == "https://facebook.com/pagina/posts/pfbid01"
    assert link.source_domain == "m.facebook.com"


# --- Cuándo volver a intentar ---


@pytest.mark.parametrize(
    ("attempts", "expected"),
    [(0, timedelta(0)), (1, HOUR), (2, 2 * HOUR), (3, 4 * HOUR), (5, 16 * HOUR)],
)
def test_la_espera_se_duplica_con_cada_falla(attempts: int, expected: timedelta) -> None:
    assert retry_delay(attempts, HOUR) == expected


def test_el_plan_trae_una_hora_limite_por_cada_intento_permitido() -> None:
    rules = retry_plan(NOW, max_attempts=6, retry_base=HOUR, max_age=timedelta(days=30))

    assert rules.seen_after == NOW - timedelta(days=30)
    assert rules.cutoffs == (
        NOW - HOUR,
        NOW - 2 * HOUR,
        NOW - 4 * HOUR,
        NOW - 8 * HOUR,
        NOW - 16 * HOUR,
    )


def test_un_solo_intento_permitido_no_tiene_esperas() -> None:
    rules = retry_plan(NOW, max_attempts=1, retry_base=HOUR, max_age=timedelta(days=30))

    assert rules.cutoffs == ()
    assert is_due(rules, 0, None, NOW)
    assert not is_due(rules, 1, NOW - 100 * HOUR, NOW)


@pytest.mark.parametrize(
    ("attempts", "checked_ago", "seen_ago", "expected"),
    [
        # Nunca revisado: toca.
        (0, None, timedelta(days=1), True),
        # Google pidió verificar (sin sumar intento): toca, al final de la fila.
        (0, timedelta(minutes=1), timedelta(days=1), True),
        # Un intento fallido hace 30 min: espera 1 h.
        (1, timedelta(minutes=30), timedelta(days=1), False),
        (1, timedelta(minutes=61), timedelta(days=1), True),
        # Tres intentos: espera 4 h.
        (3, timedelta(hours=3), timedelta(days=1), False),
        (3, timedelta(hours=4), timedelta(days=1), True),
        # Ya se rindió.
        (6, timedelta(days=5), timedelta(days=6), False),
        # Muy vieja.
        (0, None, timedelta(days=31), False),
    ],
)
def test_que_links_tocan(
    attempts: int, checked_ago: timedelta | None, seen_ago: timedelta, expected: bool
) -> None:
    rules = retry_plan(NOW, max_attempts=6, retry_base=HOUR, max_age=timedelta(days=30))
    checked = NOW - checked_ago if checked_ago is not None else None

    assert is_due(rules, attempts, checked, NOW - seen_ago) is expected
