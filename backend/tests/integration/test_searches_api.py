"""Endpoints de búsquedas de punta a punta: HTTP → casos de uso → PostgreSQL.

Arranca la aplicación real contra la base de pruebas con el mini-catálogo.
La cola del worker es falsa: ninguna prueba corre una búsqueda de verdad ni
gasta créditos.
"""

import asyncio
from collections.abc import Iterator
from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.ext.asyncio import create_async_engine

from app.adapters.persistence.search_repository import PostgresArticleStore, PostgresSearchStore
from app.api.v1.concepts import get_term_suggester
from app.api.v1.searches import get_search_queue
from app.application.ports.llm import TermSuggestionResult
from app.application.use_cases.suggest_terms import SuggestConceptTerms
from app.core.config import Settings
from app.domain.access import AuthUser, Role
from app.domain.enrichment import Enrichment, LLMUsage
from app.domain.geocoding import Mention, MentionRole
from app.main import create_app
from tests.integration.geo_fixture import load_fixture_catalog
from tests.integration.test_search_repository import REPLIES, new_search, run_search
from tests.unit.application.test_run_search import IZTA_SEARCHAPI, LLM, MADRID, enrichment
from tests.unit.application.test_suggest_terms import PRICES, FakeSuggester

pytestmark = pytest.mark.integration

BACKEND_DIR = Path(__file__).resolve().parents[2]
URL = "/api/v1/searches"
CONCEPT_NAME = "Prueba API búsquedas"
# Concepto que deja la prueba de la búsqueda rápida (ADR-0113: lo escrito sin
# el lugar) y que guarda con «keep»: no empieza con «Prueba API», así que se
# borra aparte; si no, la segunda corrida responde 409 por nombre repetido.
QUICK_CONCEPT_NAME = "extorsión a comerciantes"


class FakeQueue:
    def __init__(self) -> None:
        self.sent: list[UUID] = []

    def enqueue(self, search_id: UUID) -> None:
        self.sent.append(search_id)


def _clean(engine: Engine) -> None:
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM searches"))
        conn.execute(text("DELETE FROM articles"))
        conn.execute(text("DELETE FROM audit_log WHERE entity_type = 'search'"))
        conn.execute(
            text("DELETE FROM concepts WHERE name LIKE 'Prueba API%' OR name = :quick"),
            {"quick": QUICK_CONCEPT_NAME},
        )


@pytest.fixture(scope="module")
def engine(settings: Settings, tmp_path_factory: pytest.TempPathFactory) -> Iterator[Engine]:
    with pytest.MonkeyPatch.context() as mp:
        mp.setenv("ALEMBIC_TARGET", "test")
        command.upgrade(Config(str(BACKEND_DIR / "alembic.ini")), "head")
    sync_engine = create_engine(settings.database_url(test=True))
    load_fixture_catalog(sync_engine, settings, tmp_path_factory.mktemp("geodata"))
    yield sync_engine
    _clean(sync_engine)
    sync_engine.dispose()


@pytest.fixture
def ids(engine: Engine) -> Iterator[dict[str, int]]:
    _clean(engine)
    with engine.begin() as conn:
        concept = conn.execute(
            text(
                "INSERT INTO concepts (name, name_norm, description, keywords, exclude_terms, "
                "color, created_by) VALUES (:n, 'PRUEBA API BUSQUEDAS', 'Cobro de piso', "
                "'{extorsión}', '{simulacro}', '#AA0000', 'prueba') RETURNING id"
            ),
            {"n": CONCEPT_NAME},
        ).scalar_one()
        off = conn.execute(
            text(
                "INSERT INTO concepts (name, name_norm, keywords, color, created_by, is_active) "
                "VALUES ('Prueba API apagado', 'PRUEBA API APAGADO', '{robo}', '#00AA00', "
                "'prueba', false) RETURNING id"
            )
        ).scalar_one()
        cdmx = conn.execute(text("SELECT id FROM regions WHERE code = '09'")).scalar_one()
    yield {"concept": concept, "off": off, "cdmx": cdmx}
    _clean(engine)


def make_client(settings: Settings, queue: FakeQueue, **changes: Any) -> TestClient:
    test_settings = settings.model_copy(
        update={
            "postgres_db": settings.postgres_test_db,
            "dev_user": "analista-prueba",
            # Con llave, SearchApi se planea (1 crédito); la cola falsa nunca lo consulta.
            "searchapi_api_key": SecretStr("llave-de-prueba"),
            # Encendido aquí para probar créditos y topes; por defecto va
            # apagado (ADR-0027, ver la prueba de valores por defecto).
            "manual_default_sources": "google_news_rss,indice_local,searchapi",
            "openai_api_key": SecretStr("llave-de-prueba"),
            "llm_provider": "openai",
            **changes,
        }
    )
    app = create_app(test_settings)
    app.dependency_overrides[get_search_queue] = lambda: queue
    return TestClient(app)


@pytest.fixture
def queue() -> FakeQueue:
    return FakeQueue()


@pytest.fixture
def client(settings: Settings, engine: Engine, queue: FakeQueue) -> Iterator[TestClient]:
    with make_client(settings, queue) as test_client:
        yield test_client


def body(ids: dict[str, int], **changes: Any) -> dict[str, Any]:
    return {"concept_ids": [ids["concept"]], "region_id": ids["cdmx"], "days": 7, **changes}


def test_estimar_no_crea_nada_y_dice_cuanto_costaria(
    client: TestClient, ids: dict[str, int], engine: Engine, queue: FakeQueue
) -> None:
    response = client.post(f"{URL}/estimate", json=body(ids))

    assert response.status_code == 200
    data = response.json()
    assert [c["name"] for c in data["concepts"]] == [CONCEPT_NAME]
    assert data["region"] == "México › Ciudad de México"
    assert [q["provider"] for q in data["queries"]] == [
        "searchapi",
        "google_news_rss",
        "indice_local",
    ]
    # Hasta 3 páginas de SearchApi por consulta (ADR-0019): la estimación es el máximo.
    assert data["credits"] == 3
    assert data["over_limit"] is False
    assert data["llm"] == {
        "provider": "openai",
        "model": "gpt-6-luna",
        "configured": True,
        "max_articles": 150,
        "max_cost_usd": 0.0525,
    }
    with engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM searches")).scalar_one() == 0
    assert queue.sent == []


def test_lanzar_crea_la_busqueda_pendiente_y_la_encola(
    client: TestClient, ids: dict[str, int], engine: Engine, queue: FakeQueue
) -> None:
    response = client.post(URL, json=body(ids, date_from="2026-10-01", date_to="2026-10-07"))

    assert response.status_code == 202
    data = response.json()
    search_id = UUID(data["search_id"])
    assert data["status"] == "pending"
    assert queue.sent == [search_id]
    with engine.connect() as conn:
        row = (
            conn.execute(
                text(
                    "SELECT s.user_id, s.status, s.date_from::text, s.date_to::text, "
                    "s.queries_planned, s.credits_estimated, sc.concept_name, sc.exclude_terms "
                    "FROM searches s JOIN search_concepts sc ON sc.search_id = s.id "
                    "WHERE s.id = :id"
                ),
                {"id": search_id},
            )
            .mappings()
            .one()
        )
    assert dict(row) == {
        "user_id": "analista-prueba",
        "status": "pending",
        "date_from": "2026-10-01",
        "date_to": "2026-10-07",
        # SearchApi, Google News RSS e índice local; solo SearchApi cuesta.
        "queries_planned": 3,
        "credits_estimated": 3,
        "concept_name": CONCEPT_NAME,
        "exclude_terms": ["simulacro"],
    }


@pytest.mark.parametrize(
    ("changes", "expected"),
    [
        ({"concept_ids": []}, (422, "invalid_request")),
        ({"concept_ids": [999999]}, (404, "concept_not_found")),
        ({"region_id": 999999}, (404, "region_not_found")),
        ({"days": 1828}, (422, "invalid_request")),
        ({"date_from": "2026-10-01"}, (422, "invalid_request")),
        ({"date_from": "2026-10-07", "date_to": "2026-10-01"}, (422, "invalid_request")),
    ],
)
def test_peticiones_invalidas_no_crean_nada(
    client: TestClient,
    ids: dict[str, int],
    queue: FakeQueue,
    changes: dict[str, Any],
    expected: tuple[int, str],
) -> None:
    response = client.post(URL, json=body(ids, **changes))

    assert (response.status_code, response.json()["error"]["code"]) == expected
    assert queue.sent == []


def test_concepto_desactivado_se_rechaza(client: TestClient, ids: dict[str, int]) -> None:
    response = client.post(f"{URL}/estimate", json=body(ids, concept_ids=[ids["off"]]))

    assert response.status_code == 422
    assert "desactivado" in response.json()["error"]["message"]


def test_sin_llave_de_la_ia_es_503_y_con_tope_es_409(
    settings: Settings, engine: Engine, ids: dict[str, int]
) -> None:
    queue = FakeQueue()
    with make_client(settings, queue, openai_api_key=None) as no_key:
        estimate = no_key.post(f"{URL}/estimate", json=body(ids))
        missing = no_key.post(URL, json=body(ids))
    with make_client(settings, queue, searchapi_monthly_credit_limit=0) as capped:
        over = capped.post(URL, json=body(ids))

    # Estimar sí se puede sin llave: avisa que no está configurada.
    assert estimate.status_code == 200
    assert estimate.json()["llm"]["configured"] is False
    assert (missing.status_code, missing.json()["error"]["code"]) == (503, "llm_not_configured")
    assert (over.status_code, over.json()["error"]["code"]) == (409, "credit_limit_reached")
    assert over.json()["error"]["details"] == {"creditos": 3, "usados_en_el_mes": 0, "tope": 0}
    assert queue.sent == []
    with engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM searches")).scalar_one() == 0


def test_detalle_e_historial_con_cursor(client: TestClient, ids: dict[str, int]) -> None:
    created = [client.post(URL, json=body(ids)).json()["search_id"] for _ in range(3)]

    detail = client.get(f"{URL}/{created[0]}")
    first = client.get(URL, params={"limit": 2})
    second = client.get(URL, params={"limit": 2, "cursor": first.json()["next_cursor"]})

    assert detail.status_code == 200
    data = detail.json()
    assert (data["status"], data["region_name"], data["region_code"]) == (
        "pending",
        "Ciudad de México",
        "09",
    )
    # Sin subdivisiones: la lista va vacía (ADR-0038).
    assert data["concepts"] == [{"id": ids["concept"], "name": CONCEPT_NAME, "subdivision_ids": []}]
    assert (data["credits_estimated"], data["credits_used"], data["progress"]) == (3, 0, {})
    # La más reciente primero; la segunda página trae la que falta.
    assert [s["search_id"] for s in first.json()["items"]] == created[:0:-1]
    assert [s["search_id"] for s in second.json()["items"]] == created[:1]
    assert second.json()["next_cursor"] is None


@pytest.mark.parametrize(
    ("path", "params", "expected"),
    [
        ("/00000000-0000-0000-0000-000000000000", {}, (404, "search_not_found")),
        ("/no-es-un-uuid", {}, (422, "invalid_request")),
        ("", {"cursor": "dañado"}, (422, "invalid_request")),
        ("", {"limit": 0}, (422, "invalid_request")),
    ],
)
def test_lecturas_invalidas(
    client: TestClient, path: str, params: dict[str, Any], expected: tuple[int, str]
) -> None:
    response = client.get(URL + path, params=params)

    assert (response.status_code, response.json()["error"]["code"]) == expected


def fill_search(settings: Settings, concept_id: int) -> tuple[str, dict[str, int]]:
    """Una búsqueda terminada con 2 notas, armada con el pipeline y piezas simuladas."""

    async def run() -> tuple[str, dict[str, int]]:
        engine = create_async_engine(settings.database_url(test=True))
        try:
            searches = PostgresSearchStore(engine)
            articles = PostgresArticleStore(engine)
            search_id = await new_search(searches, engine, concept_id)
            replies: dict[str, Enrichment | Exception] = {
                **REPLIES,
                # La de París no es relevante: solo sale con relevant=all.
                MADRID.title: enrichment(
                    Mention("París", MentionRole.EVENT, country="Francia"), relevant=False
                ),
            }
            await run_search(engine, searches, articles, LLM(replies)).run(search_id)
            async with engine.begin() as conn:
                # Sin fecha: debe ir al final y el cursor debe saber pasar por ella.
                await conn.execute(
                    text("UPDATE articles SET published_at = NULL WHERE title = :t"),
                    {"t": MADRID.title},
                )
                found = (await conn.execute(text("SELECT title, id FROM articles"))).all()
            return str(search_id), dict(found)
        finally:
            await engine.dispose()

    return asyncio.run(run())


@pytest.fixture
def filled(settings: Settings, ids: dict[str, int]) -> tuple[str, dict[str, int]]:
    return fill_search(settings, ids["concept"])


def test_las_notas_relevantes_con_su_ubicacion(
    client: TestClient, filled: tuple[str, dict[str, int]]
) -> None:
    search_id, articles = filled

    response = client.get(f"{URL}/{search_id}/articles")

    assert response.status_code == 200
    [item] = response.json()["items"]
    assert item["article_id"] == articles[IZTA_SEARCHAPI.title]
    assert item["in_region"] is True
    assert item["providers"] == ["searchapi", "indice_local"]
    # Nota sola: todavía no está en ninguna historia (ADR-0026).
    assert item["story_id"] is None
    assert item["summary"] == "Resumen propio."
    assert [(c["name"], c["is_relevant"]) for c in item["concepts"]] == [("Prueba pipeline", True)]
    primary = item["primary_location"]
    assert (primary["region_code"], primary["precision"], primary["mention"]) == (
        "09007",
        "municipality",
        "Iztapalapa",
    )
    assert primary["place"].endswith("Iztapalapa")
    assert primary["lon"] is not None
    # Nunca el texto completo de la nota (CLAUDE.md §8).
    assert "body" not in item and "text" not in item


def test_todas_por_paginas_con_cursor_y_sin_fecha_al_final(
    client: TestClient, filled: tuple[str, dict[str, int]]
) -> None:
    search_id, articles = filled
    url = f"{URL}/{search_id}/articles"

    first = client.get(url, params={"relevant": "all", "in_region": "all", "limit": 1}).json()
    second = client.get(
        url,
        params={"relevant": "all", "in_region": "all", "limit": 1, "cursor": first["next_cursor"]},
    ).json()

    assert [i["article_id"] for i in first["items"]] == [articles[IZTA_SEARCHAPI.title]]
    assert [i["article_id"] for i in second["items"]] == [articles[MADRID.title]]
    assert second["items"][0]["published_at"] is None
    assert second["next_cursor"] is None


@pytest.mark.parametrize(
    ("params", "expected"),
    [
        ({"in_region": "false"}, [MADRID.title]),
        ({"in_region": "true"}, [IZTA_SEARCHAPI.title]),
        ({"in_region": "none"}, []),
        ({"in_region": "all"}, [IZTA_SEARCHAPI.title, MADRID.title]),
        # Sin filtro de región, las de fuera no cuentan (09/11/2026).
        ({}, [IZTA_SEARCHAPI.title]),
        ({"precision": "country"}, []),
        ({"precision": "country", "in_region": "all"}, [MADRID.title]),
        (
            {"precision": ["municipality", "country"], "in_region": "all"},
            [IZTA_SEARCHAPI.title, MADRID.title],
        ),
        ({"precision": "unknown"}, []),
    ],
)
def test_filtros(
    client: TestClient,
    filled: tuple[str, dict[str, int]],
    params: dict[str, Any],
    expected: list[str],
) -> None:
    search_id, _articles = filled

    response = client.get(f"{URL}/{search_id}/articles", params={"relevant": "all", **params})

    assert [i["title"] for i in response.json()["items"]] == expected


def test_filtro_por_concepto(
    client: TestClient, filled: tuple[str, dict[str, int]], ids: dict[str, int]
) -> None:
    search_id, _articles = filled
    url = f"{URL}/{search_id}/articles"

    judged = client.get(url, params={"relevant": "all", "concept_id": ids["concept"]}).json()
    other = client.get(url, params={"concept_id": ids["off"]}).json()

    # La nota de fuera de la región (París) ya no cuenta (09/11/2026).
    assert len(judged["items"]) == 1
    assert other["items"] == []


@pytest.mark.parametrize(
    ("path", "params", "expected"),
    [
        ("/00000000-0000-0000-0000-000000000000/articles", {}, (404, "search_not_found")),
        ("/{search}/articles", {"precision": "galaxia"}, (422, "invalid_request")),
        ("/{search}/articles", {"in_region": "quizas"}, (422, "invalid_request")),
        ("/{search}/articles", {"limit": 500}, (422, "invalid_request")),
        ("/{search}/articles", {"cursor": "dañado"}, (422, "invalid_request")),
    ],
)
def test_notas_peticiones_invalidas(
    client: TestClient,
    filled: tuple[str, dict[str, int]],
    path: str,
    params: dict[str, Any],
    expected: tuple[int, str],
) -> None:
    response = client.get(URL + path.format(search=filled[0]), params=params)

    assert (response.status_code, response.json()["error"]["code"]) == expected


def test_detalle_de_una_nota(client: TestClient, filled: tuple[str, dict[str, int]]) -> None:
    _search_id, articles = filled

    response = client.get(f"/api/v1/articles/{articles[MADRID.title]}")
    missing = client.get("/api/v1/articles/999999999")

    assert response.status_code == 200
    data = response.json()
    assert data["in_region"] is False
    assert [(loc["mention"], loc["precision"], loc["is_primary"]) for loc in data["locations"]] == [
        ("París", "country", True)
    ]
    assert [(c["name"], c["is_relevant"]) for c in data["concepts"]] == [
        ("Prueba API búsquedas", False)
    ]
    assert (data["llm_model"], data["prompt_version"]) == ("modelo-de-prueba", "enrich_v1")
    assert data["providers"] == ["searchapi"]
    assert (missing.status_code, missing.json()["error"]["code"]) == (404, "article_not_found")


@pytest.mark.parametrize(
    ("params", "expected"),
    [
        # Las de fuera de la región (París) ya no se pintan (09/11/2026).
        ({"level": "state", "relevant": "all"}, ([("09", 1)], 0, 0, 0)),
        ({"level": "municipality", "relevant": "all"}, ([("09007", 1)], 0, 0, 0)),
        ({"level": "country", "relevant": "all"}, ([("MEX", 1)], 0, 0, 0)),
        ({}, ([("09", 1)], 0, 0, 0)),
    ],
)
def test_mapa_de_calor(
    client: TestClient,
    filled: tuple[str, dict[str, int]],
    params: dict[str, Any],
    expected: tuple[list[tuple[str, int]], int, int, int],
) -> None:
    search_id, _articles = filled

    response = client.get(f"{URL}/{search_id}/aggregates", params=params)

    assert response.status_code == 200
    data = response.json()
    items = sorted((i["code"], i["count"]) for i in data["items"])
    assert (items, data["coarser"], data["abroad"], data["unlocated"]) == expected
    assert all(i["lon"] is not None and i["name"] for i in data["items"])


def test_mapa_de_calor_errores(client: TestClient, filled: tuple[str, dict[str, int]]) -> None:
    missing = client.get(f"{URL}/00000000-0000-0000-0000-000000000000/aggregates")
    bad = client.get(f"{URL}/{filled[0]}/aggregates", params={"level": "colonia"})

    assert (missing.status_code, missing.json()["error"]["code"]) == (404, "search_not_found")
    assert (bad.status_code, bad.json()["error"]["code"]) == (422, "invalid_request")


def test_las_fuentes_para_los_switches(client: TestClient, settings: Settings) -> None:
    # F12.2 (ADR-0027): orden de pantalla, costo y si están configuradas.
    response = client.get("/api/v1/sources")

    assert response.status_code == 200
    items = {i["id"]: i for i in response.json()["items"]}
    # BrowserWork está oculto hasta que corrija sus links (ADR-0028). Google
    # web (ADR-0115) es el cuarto switch.
    assert list(items) == ["google_news_rss", "indice_local", "searchapi", "searchapi_web"]
    assert items["searchapi"]["paid"] is True
    assert items["indice_local"] == {
        "id": "indice_local",
        "label": "Índice local (GDELT + medios)",
        "paid": False,
        "slow": False,
        "configured": True,
        "default_on": True,
        "quick_default_on": True,
        "credits_remaining": None,
    }
    # Revisión del 18/11/2026: las de pago dicen cuánto queda. Las pruebas no
    # leen el saldo real (SEARCHAPI_BALANCE_CHECK=false): cuenta el tope local.
    limit = settings.searchapi_monthly_credit_limit
    assert items["searchapi_web"]["credits_remaining"] == items["searchapi"]["credits_remaining"]
    assert 0 <= items["searchapi_web"]["credits_remaining"] <= limit


def test_estimar_solo_con_las_fuentes_elegidas(client: TestClient, ids: dict[str, int]) -> None:
    response = client.post(f"{URL}/estimate", json=body(ids, providers=["indice_local"]))

    assert response.status_code == 200
    data = response.json()
    assert [q["provider"] for q in data["queries"]] == ["indice_local"]
    assert data["credits"] == 0
    assert data["providers"] == ["indice_local"]


@pytest.mark.parametrize("providers", [[], ["bing"]])
def test_fuentes_invalidas_no_se_estiman(
    client: TestClient, ids: dict[str, int], providers: list[str]
) -> None:
    response = client.post(f"{URL}/estimate", json=body(ids, providers=providers))

    assert response.status_code == 422


def test_la_busqueda_lanzada_dice_con_que_fuentes_se_hizo(
    client: TestClient, ids: dict[str, int]
) -> None:
    started = client.post(URL, json=body(ids, providers=["indice_local"]))
    search_id = started.json()["search_id"]

    detail = client.get(f"{URL}/{search_id}")

    assert started.status_code == 202
    assert detail.json()["providers"] == ["indice_local"]


def test_por_defecto_google_web_solo_va_en_la_busqueda_rapida(
    settings: Settings, engine: Engine, queue: FakeQueue, ids: dict[str, int]
) -> None:
    # Decisión del 25/10/2026 (ADR-0027): 27 de 30 notas de SearchApi ya venían en el RSS.
    # ADR-0115: Google web va encendido en la búsqueda rápida si hay créditos
    # (1 por búsqueda); en la manual, con su switch, porque manda una consulta
    # por concepto.
    defaults = Settings()
    with make_client(
        settings,
        queue,
        manual_default_sources=defaults.manual_default_sources,
        quick_default_sources=defaults.quick_default_sources,
    ) as c:
        items = c.get("/api/v1/sources").json()["items"]
        estimate = c.post(f"{URL}/estimate", json=body(ids)).json()

    switches = {i["id"]: (i["default_on"], i["quick_default_on"]) for i in items}
    assert switches == {
        "google_news_rss": (True, True),
        "indice_local": (True, True),
        "searchapi": (False, False),
        "searchapi_web": (False, True),
    }
    assert sorted(estimate["providers"]) == ["google_news_rss", "indice_local"]
    assert estimate["credits"] == 0


def test_sin_creditos_en_el_tope_google_web_va_apagado(
    settings: Settings, engine: Engine, queue: FakeQueue
) -> None:
    # Sin saldo que leer (las pruebas no salen a internet), manda el tope local.
    with make_client(
        settings,
        queue,
        quick_default_sources=Settings().quick_default_sources,
        searchapi_monthly_credit_limit=0,
    ) as c:
        items = {i["id"]: i for i in c.get("/api/v1/sources").json()["items"]}

    web = items["searchapi_web"]
    assert (web["default_on"], web["quick_default_on"], web["credits_remaining"]) == (
        False,
        False,
        0,
    )
    assert items["searchapi_web"]["configured"] is True


def test_el_catalogo_de_categorias(client: TestClient) -> None:
    # F12.4 (ADR-0029): la lista provisional, con «Otros» al final.
    # La 0029 agregó «Seguridad nacional (traición a la patria)» justo antes y la
    # 0032 dio un color distinto a cada una.
    items = client.get("/api/v1/categories").json()["items"]

    assert len(items) == 15
    assert items[-2]["name"] == "Seguridad nacional (traición a la patria)"
    assert items[-1]["name"] == "Otros"
    assert items[-1]["is_other"] is True
    assert len({i["color"] for i in items}) == len(items)
    assert all(i["color"] is not None for i in items)


def test_cada_nota_trae_su_categoria_y_se_cuentan_por_categoria(
    client: TestClient, filled: tuple[str, dict[str, int]], engine: Engine
) -> None:
    search_id, articles = filled
    article_id = articles[IZTA_SEARCHAPI.title]
    with engine.begin() as conn:
        extortion = conn.execute(
            text("SELECT id FROM categories WHERE name_norm = 'EXTORSION'")
        ).scalar_one()
        conn.execute(
            text(
                "UPDATE articles SET category_id = :c, category_raw = 'cobro de piso', "
                "category_version = 'classify_v1' WHERE id = :a"
            ),
            {"c": extortion, "a": article_id},
        )

    [item] = client.get(f"{URL}/{search_id}/articles").json()["items"]
    aggregates = client.get(f"{URL}/{search_id}/aggregates?level=state").json()

    assert item["category"] == {
        "id": extortion,
        "name": "Extorsión",
        "color": "#818CF8",
        "symbol": None,
    }
    assert item["category_raw"] == "cobro de piso"
    assert {"category": item["category"], "count": 1} in aggregates["by_category"]


def test_quitar_una_busqueda_del_historial_y_deshacerlo(
    client: TestClient, filled: tuple[str, dict[str, int]], engine: Engine
) -> None:
    # 27/10/2026: reversible; sus notas siguen en el sistema.
    search_id, articles = filled
    # Que sea de quien la elimina (la API responde como el usuario de desarrollo).
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE searches SET user_id = :u WHERE id = :id"),
            {"u": "analista-prueba", "id": search_id},
        )

    deleted = client.delete(f"{URL}/{search_id}")

    assert deleted.status_code == 204
    history = [s["search_id"] for s in client.get(URL).json()["items"]]
    assert search_id not in history
    assert client.get(f"{URL}/{search_id}").status_code == 404
    with engine.connect() as conn:
        kept = conn.execute(
            text("SELECT count(*) FROM articles WHERE id = ANY(:ids)"),
            {"ids": list(articles.values())},
        ).scalar_one()
        actions = list(
            conn.execute(
                text(
                    "SELECT action FROM audit_log WHERE entity_type = 'search' "
                    "AND entity_id = :id ORDER BY id"
                ),
                {"id": search_id},
            ).scalars()
        )
    assert kept == len(articles)
    assert actions[-1] == "search.deleted"
    # Eliminarla otra vez: ya no existe para el historial.
    assert client.delete(f"{URL}/{search_id}").status_code == 404

    restored = client.post(f"{URL}/{search_id}/restore")

    assert restored.status_code == 204
    assert client.get(f"{URL}/{search_id}").status_code == 200
    assert search_id in [s["search_id"] for s in client.get(URL).json()["items"]]


def test_no_se_quita_la_busqueda_manual_de_otra_persona(
    client: TestClient, filled: tuple[str, dict[str, int]], engine: Engine
) -> None:
    search_id, _ = filled
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE searches SET user_id = 'otra-analista' WHERE id = :id"), {"id": search_id}
        )

    response = client.delete(f"{URL}/{search_id}")

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "search_forbidden"


def test_un_usuario_normal_lanza_la_suya_y_nadie_mas_la_ve(
    settings: Settings, ids: dict[str, int], queue: FakeQueue
) -> None:
    # Dos personas normales (ADR-0042): la base (RLS) separa sus búsquedas.
    with make_client(settings, queue) as ana, make_client(settings, queue) as pepe:
        cast(FastAPI, ana.app).state.dev_auth_user = AuthUser(0, "rls-ana", "Ana", Role.USER)
        cast(FastAPI, pepe.app).state.dev_auth_user = AuthUser(0, "rls-pepe", "Pepe", Role.USER)

        started = ana.post(URL, json=body(ids))
        search_id = started.json()["search_id"]

        assert started.status_code == 202
        assert [s["search_id"] for s in ana.get(URL).json()["items"]] == [search_id]
        assert ana.get(f"{URL}/{search_id}").json()["user_id"] == "rls-ana"
        assert ana.get(f"{URL}/{search_id}/articles").status_code == 200
        assert pepe.get(f"{URL}/{search_id}").status_code == 404
        assert pepe.get(f"{URL}/{search_id}/articles").status_code == 404
        assert pepe.get(URL, params={"scope": "all"}).json()["items"] == []
        assert pepe.delete(f"{URL}/{search_id}").status_code == 404
        assert ana.delete(f"{URL}/{search_id}").status_code == 204


def test_busqueda_rapida_con_concepto_oculto_que_se_puede_guardar(
    settings: Settings, engine: Engine, queue: FakeQueue, ids: dict[str, int]
) -> None:
    # ADR-0110: la IA es de mentira; la búsqueda no corre (cola falsa).
    proposal = TermSuggestionResult(
        "Prueba API rápida",
        ("cobro de piso", "extorsión comerciantes"),
        ("simulacro",),
        LLMUsage(1000, 250),
        "gpt-6-luna",
        "terms_v3",
        place="Iztapalapa",
        place_state="Ciudad de México",
    )
    with make_client(settings, queue) as client:
        app = cast(FastAPI, client.app)
        repo = app.state.concept_repository
        app.dependency_overrides[get_term_suggester] = lambda: SuggestConceptTerms(
            FakeSuggester(proposal), PRICES, repo
        )
        text_ = "extorsión a comerciantes en Iztapalapa"
        response = client.post(
            f"{URL}/quick", json={"text": text_, "region_id": ids["cdmx"], "days": 7}
        )
        listed = client.get("/api/v1/concepts").json()["items"]
        searched = client.get(f"{URL}/{response.json()['search_id']}").json()
        concept_id = response.json()["concept"]["id"]
        kept = client.post(f"/api/v1/concepts/{concept_id}/keep")
        listed_after = client.get("/api/v1/concepts").json()["items"]

    assert response.status_code == 202
    data = response.json()
    assert data["concept"]["is_quick"] is True
    assert data["concept"]["description"] == text_
    assert data["concept"]["query_mode"] == "open"
    # ADR-0113: lo escrito, sin el lugar, es el nombre y la primera frase.
    assert data["concept"]["name"] == "extorsión a comerciantes"
    assert data["concept"]["keywords"] == [
        "extorsión a comerciantes",
        "cobro de piso",
        "extorsión comerciantes",
    ]
    assert data["concept"]["required_terms"] == []
    assert data["suggestion_cost_usd"] == pytest.approx(0.002)
    assert queue.sent == [UUID(data["search_id"])]
    # El texto nombra Iztapalapa: se busca ahí y no en la CDMX elegida.
    assert data["place_region"]["code"] == "09007"
    assert searched["region_code"] == "09007"
    # Oculto en la lista hasta guardarlo.
    assert concept_id not in [c["id"] for c in listed]
    assert kept.status_code == 200
    assert kept.json()["is_quick"] is False
    assert concept_id in [c["id"] for c in listed_after]


def test_cancelar_la_busqueda_que_corre(
    client: TestClient, ids: dict[str, int], engine: Engine, filled: tuple[str, dict[str, int]]
) -> None:
    # Benji, 19/11/2026: «por si me equivoqué en algo o necesito regresar y editar».
    search_id = client.post(URL, json=body(ids)).json()["search_id"]

    cancelled = client.post(f"{URL}/{search_id}/cancel")

    assert cancelled.status_code == 204
    assert client.get(f"{URL}/{search_id}").json()["status"] == "cancelled"
    with engine.connect() as conn:
        action = conn.execute(
            text(
                "SELECT action FROM audit_log WHERE entity_type = 'search' "
                "AND entity_id = :id ORDER BY id DESC LIMIT 1"
            ),
            {"id": search_id},
        ).scalar_one()
    assert action == "search.cancelled"
    # Ya no corre: cancelarla otra vez, o una que ya terminó, es 409.
    again = client.post(f"{URL}/{search_id}/cancel")
    assert again.status_code == 409
    assert again.json()["error"]["code"] == "search_already_finished"
    finished_id, _ = filled
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE searches SET user_id = 'analista-prueba' WHERE id = :id"),
            {"id": finished_id},
        )
    assert client.post(f"{URL}/{finished_id}/cancel").status_code == 409


def test_no_se_cancela_la_de_otra_persona_ni_la_automatica(
    client: TestClient, ids: dict[str, int], engine: Engine
) -> None:
    search_id = client.post(URL, json=body(ids)).json()["search_id"]
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE searches SET user_id = 'otra-analista' WHERE id = :id"), {"id": search_id}
        )

    response = client.post(f"{URL}/{search_id}/cancel")

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "search_forbidden"
    with engine.begin() as conn:
        conn.execute(
            text(
                "UPDATE searches SET user_id = 'analista-prueba', trigger = 'automatic' "
                "WHERE id = :id"
            ),
            {"id": search_id},
        )
    assert client.post(f"{URL}/{search_id}/cancel").status_code == 403
    assert client.post(f"{URL}/{uuid4()}/cancel").status_code == 404
