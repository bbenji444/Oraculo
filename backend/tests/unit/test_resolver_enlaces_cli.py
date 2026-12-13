"""``make resolver-enlaces`` (ADR-0129) con Google y la base en memoria: sin red."""

import logging
from collections.abc import AsyncIterator
from contextlib import AbstractAsyncContextManager, asynccontextmanager

import pytest

from app.application.use_cases.google_links import ResolveGoogleLinks
from app.cli.resolver_enlaces import (
    GOOGLE_LINK_HEAD,
    GOOGLE_LINK_TAIL,
    UseCaseFactory,
    parse_args,
    run,
)
from app.core.config import Settings
from app.worker import google_link_jobs
from tests.unit.application.test_google_links import BLOCKED, Row, World, goto, resolved, world

pytestmark = pytest.mark.anyio

SETTINGS = Settings(google_links_pause_seconds=20)


def factory(w: World) -> UseCaseFactory:
    @asynccontextmanager
    async def build(settings: Settings) -> AsyncIterator[ResolveGoogleLinks]:
        yield w.use_case

    return build


def three() -> World:
    rows = [Row(i, goto(f"token-largo-{i}" * 5)) for i in range(1, 4)]
    answers = {
        rows[0].url: resolved("https://www.forrester.com/blogs/nota/"),
        rows[1].url: resolved("https://microsofters.com/2026/12/nota"),
        rows[2].url: BLOCKED,
    }
    return world(rows, answers)


async def test_sin_aplicar_cuenta_y_muestra_sin_guardar(caplog: pytest.LogCaptureFixture) -> None:
    w = three()

    with caplog.at_level(logging.INFO):
        code = await run(parse_args([]), SETTINGS, build=factory(w))

    assert code == 0
    assert w.store.writes == 0
    text = caplog.text
    assert "Notas con link de Google: 3" in text
    assert "tocan ahora: 3" in text
    assert "real:   https://www.forrester.com/blogs/nota/" in text
    assert "medio:  forrester.com" in text
    assert "Google pidió verificar" in text
    # El link de Google se ve recortado.
    link = w.store.rows[1].url
    assert f"{link[:GOOGLE_LINK_HEAD]}…{link[-GOOGLE_LINK_TAIL:]}" in text
    assert "No se guardó nada" in text


async def test_aplicar_pide_si_y_corre_una_tanda(caplog: pytest.LogCaptureFixture) -> None:
    w = three()
    links = [row.url for row in w.store.rows.values()]

    with caplog.at_level(logging.INFO):
        code = await run(parse_args(["--aplicar"]), SETTINGS, ask=lambda _: "si", build=factory(w))

    assert code == 0
    # Sin muestra previa: cada link se le pide a Google una sola vez.
    assert w.google.asked == links
    assert w.store.rows[1].url == "https://forrester.com/blogs/nota"
    assert "2 guardadas" in caplog.text


async def test_aplicar_se_cancela_sin_si() -> None:
    w = three()

    code = await run(parse_args(["--aplicar"]), SETTINGS, ask=lambda _: "no", build=factory(w))

    assert code == 1
    assert w.google.asked == []
    assert w.store.writes == 0


async def test_sin_pendientes_no_pregunta_nada(caplog: pytest.LogCaptureFixture) -> None:
    w = world([], {})

    with caplog.at_level(logging.INFO):
        code = await run(parse_args([]), SETTINGS, build=factory(w))

    assert code == 0
    assert "No hay links de Google que toquen ahora" in caplog.text


async def test_la_tanda_del_reloj_nunca_tumba_al_worker(monkeypatch: pytest.MonkeyPatch) -> None:
    def broken(settings: Settings) -> AbstractAsyncContextManager[ResolveGoogleLinks]:
        raise ConnectionError("la base no responde")

    monkeypatch.setattr(google_link_jobs, "google_links_use_case", broken)

    assert await google_link_jobs.resolve_google_links(SETTINGS) is None


def test_las_reglas_salen_de_la_configuracion() -> None:
    limits = google_link_jobs.google_link_limits(
        Settings(google_links_batch_size=3, google_links_retry_base_minutes=30)
    )

    assert limits.batch_size == 3
    assert limits.retry_base.total_seconds() == 1800
    assert limits.max_age.days == 30
