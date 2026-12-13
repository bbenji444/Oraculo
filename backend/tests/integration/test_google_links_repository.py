"""Links ``google.com/goto`` pendientes contra la base de pruebas (migración 0052, ADR-0129).

Comprueba que la consulta de las que tocan sigue la misma regla que
``is_due`` del dominio, que el cambio al link real respeta la llave única
(sin juntar ni borrar notas) y que el texto se guarda igual que en la búsqueda.
"""

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.adapters.persistence.google_links_repository import (
    COUNTS_SQL,
    DUE_SQL,
    PostgresGoogleLinkStore,
)
from app.adapters.persistence.search_repository import PostgresArticleStore
from app.application.ports.google_links import ApplyOutcome
from app.core.config import Settings
from app.domain.dedupe import canonical_url, url_hash
from app.domain.extraction import ExtractionStatus, processing_text
from app.domain.google_links import (
    GOOGLE_GOTO_CANONICAL_PREFIX,
    is_due,
    resolved_link,
    retry_plan,
)

pytestmark = [pytest.mark.integration, pytest.mark.anyio]

BACKEND_DIR = Path(__file__).resolve().parents[2]
TOKEN = "prueba-0129-"
SITE = "https://resolver-0129.mx/"
NOW = datetime.now(UTC)
HOUR = timedelta(hours=1)
PLAN = retry_plan(NOW, max_attempts=6, retry_base=HOUR, max_age=timedelta(days=30))
BODY = "La nota de prueba del resolvedor de links de Google trae su cuerpo completo. " * 8


def _goto(slug: str) -> str:
    return canonical_url(f"https://www.google.com/goto?gsessionid=s&url={TOKEN}{slug}")


def _empty(engine: Engine) -> None:
    with engine.begin() as conn:
        conn.execute(
            text("DELETE FROM articles WHERE url_canonical LIKE :g OR url_canonical LIKE :s"),
            {"g": f"{GOOGLE_GOTO_CANONICAL_PREFIX}%{TOKEN}%", "s": f"{SITE}%"},
        )


@pytest.fixture
def sync_engine(settings: Settings) -> Iterator[Engine]:
    with pytest.MonkeyPatch.context() as mp:
        mp.setenv("ALEMBIC_TARGET", "test")
        command.upgrade(Config(str(BACKEND_DIR / "alembic.ini")), "head")
    engine = create_engine(settings.database_url(test=True))
    _empty(engine)
    yield engine
    _empty(engine)
    engine.dispose()


def _article(
    engine: Engine,
    url: str,
    *,
    attempts: int = 0,
    checked_ago: timedelta | None = None,
    seen_ago: timedelta = timedelta(days=4),
) -> int:
    with engine.begin() as conn:
        return int(
            conn.execute(
                text(
                    "INSERT INTO articles (url_canonical, url_hash, title, title_norm, "
                    "source_name, source_domain, snippet, first_seen_at, link_check_attempts, "
                    "link_checked_at) VALUES (:url, :hash, 'Nota de prueba del resolvedor', "
                    "'NOTA DE PRUEBA DEL RESOLVEDOR', 'Forrester', 'google.com', 'Fragmento', "
                    ":seen, :attempts, :checked) RETURNING id"
                ),
                {
                    "url": url,
                    "hash": url_hash(url),
                    "seen": NOW - seen_ago,
                    "attempts": attempts,
                    "checked": NOW - checked_ago if checked_ago is not None else None,
                },
            ).scalar_one()
        )


def _row(engine: Engine, article_id: int) -> dict[str, object]:
    with engine.connect() as conn:
        return dict(
            conn.execute(
                text(
                    "SELECT url_canonical, url_hash, source_domain, source_name, "
                    "link_check_attempts, link_checked_at, extraction_status, text_hash "
                    "FROM articles WHERE id = :id"
                ),
                {"id": article_id},
            )
            .mappings()
            .one()
        )


def test_la_migracion_agrega_columnas_e_indice_parcial(sync_engine: Engine) -> None:
    article_id = _article(sync_engine, _goto("columnas"))
    with sync_engine.connect() as conn:
        index = conn.execute(
            text("SELECT indexdef FROM pg_indexes WHERE indexname = 'articles_google_goto_pending'")
        ).scalar_one()
        default = conn.execute(
            text(
                "INSERT INTO articles (url_canonical, url_hash, title, title_norm) "
                "VALUES (:u, :h, 'x', 'X') RETURNING link_check_attempts, link_checked_at"
            ),
            {"u": f"{SITE}por-defecto", "h": url_hash(f"{SITE}por-defecto")},
        ).one()
        conn.rollback()

    assert GOOGLE_GOTO_CANONICAL_PREFIX in index
    assert "(link_checked_at, id)" in index
    # Las consultas repiten el mismo texto que el índice (si no, no lo usan).
    assert f"LIKE '{GOOGLE_GOTO_CANONICAL_PREFIX}%'" in DUE_SQL.text
    assert f"LIKE '{GOOGLE_GOTO_CANONICAL_PREFIX}%'" in COUNTS_SQL.text
    assert tuple(default) == (0, None)
    assert _row(sync_engine, article_id)["link_check_attempts"] == 0


async def test_las_que_tocan_siguen_la_regla_del_dominio(
    sync_engine: Engine, test_engine: AsyncEngine
) -> None:
    days4 = timedelta(days=4)
    # slug: (intentos fallidos, hace cuánto se revisó, hace cuánto se guardó)
    cases: dict[str, tuple[int, timedelta | None, timedelta]] = {
        "nunca": (0, None, days4),
        "espera": (1, timedelta(minutes=30), days4),
        "ya-paso": (1, 2 * HOUR, days4),
        "rendida": (6, timedelta(days=2), days4),
        "vieja": (0, None, timedelta(days=40)),
        "bloqueada": (0, timedelta(minutes=5), days4),
        "tres": (3, 3 * HOUR, days4),
    }
    store = PostgresGoogleLinkStore(test_engine)
    before = await store.counts(PLAN)
    ids = {
        slug: _article(sync_engine, _goto(slug), attempts=a, checked_ago=c, seen_ago=s)
        for slug, (a, c, s) in cases.items()
    }
    _article(sync_engine, f"{SITE}no-es-de-google")

    due = [p for p in await store.due(PLAN, 1000) if p.article_id in ids.values()]
    after = await store.counts(PLAN)

    by_id = {v: k for k, v in ids.items()}
    assert [by_id[p.article_id] for p in due] == ["nunca", "ya-paso", "bloqueada"]
    due_ids = {p.article_id for p in due}
    for slug, (attempts, checked_ago, seen_ago) in cases.items():
        checked = NOW - checked_ago if checked_ago is not None else None
        expected = is_due(PLAN, attempts, checked, NOW - seen_ago)
        assert (ids[slug] in due_ids) is expected, slug
    assert due[0].url == _goto("nunca")
    assert (due[0].title, due[0].source_name, due[0].snippet) == (
        "Nota de prueba del resolvedor",
        "Forrester",
        "Fragmento",
    )
    assert after.due_now - before.due_now == 3
    assert after.too_old - before.too_old == 1
    assert after.by_attempts.get(0, 0) - before.by_attempts.get(0, 0) == 2
    assert after.by_attempts.get(1, 0) - before.by_attempts.get(1, 0) == 2
    assert after.by_attempts.get(6, 0) - before.by_attempts.get(6, 0) == 1


async def test_intentos_verificacion_y_rendirse(
    sync_engine: Engine, test_engine: AsyncEngine
) -> None:
    store = PostgresGoogleLinkStore(test_engine)
    failed = _article(sync_engine, _goto("falla"), attempts=2)
    blocked = _article(sync_engine, _goto("bloqueo"))
    done = _article(sync_engine, _goto("rendir"), attempts=1)

    await store.record_failure(failed, NOW)
    await store.record_blocked(blocked, NOW)
    await store.give_up(done, 6, NOW)

    assert _row(sync_engine, failed)["link_check_attempts"] == 3
    assert _row(sync_engine, failed)["link_checked_at"] == NOW
    assert _row(sync_engine, blocked)["link_check_attempts"] == 0
    assert _row(sync_engine, blocked)["link_checked_at"] == NOW
    assert _row(sync_engine, done)["link_check_attempts"] == 6


async def test_cambia_al_link_real_y_guarda_el_texto(
    sync_engine: Engine, test_engine: AsyncEngine
) -> None:
    article_id = _article(sync_engine, _goto("exito"))
    link = resolved_link("https://www.resolver-0129.mx/nota/?utm_source=google")
    store = PostgresGoogleLinkStore(test_engine)

    outcome = await store.apply(article_id, link, NOW)
    await PostgresArticleStore(test_engine).save_text(
        article_id, processing_text("Nota de prueba del resolvedor", "Fragmento", BODY)
    )

    row = _row(sync_engine, article_id)
    assert outcome is ApplyOutcome.APPLIED
    assert row["url_canonical"] == f"{SITE}nota"
    assert row["url_hash"] == url_hash(f"{SITE}nota")
    assert row["source_domain"] == "resolver-0129.mx"
    assert row["source_name"] == "Forrester"
    assert row["link_checked_at"] == NOW
    assert row["extraction_status"] == ExtractionStatus.OK.value
    assert row["text_hash"] is not None
    # Ya no es un link de Google: no vuelve a salir.
    assert article_id not in {p.article_id for p in await store.due(PLAN, 1000)}


async def test_si_otra_nota_ya_tiene_el_link_no_se_toca_nada(
    sync_engine: Engine, test_engine: AsyncEngine
) -> None:
    existing = _article(sync_engine, f"{SITE}repetida")
    article_id = _article(sync_engine, _goto("choque"))

    outcome = await PostgresGoogleLinkStore(test_engine).apply(
        article_id, resolved_link(f"{SITE}repetida/"), NOW
    )

    assert outcome is ApplyOutcome.COLLISION
    assert _row(sync_engine, article_id)["url_canonical"] == _goto("choque")
    assert _row(sync_engine, article_id)["source_domain"] == "google.com"
    assert _row(sync_engine, existing)["url_canonical"] == f"{SITE}repetida"
