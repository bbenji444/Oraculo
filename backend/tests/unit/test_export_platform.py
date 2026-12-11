"""Columnas del CSV («plataforma», ADR-0115) y ``platform`` de la API."""

import csv
import io
from dataclasses import replace

from app.adapters.reports.exports import CSV_COLUMNS, to_csv, to_geojson
from app.api.v1.schemas.articles import ArticleOut
from app.application.use_cases.reports import ExportData
from tests.unit.application.test_reports_use_case import NOW, item, search

NEWS_NOTE = item(1)
FACEBOOK_POST = replace(
    item(2),
    source_name="Facebook · Ignacio Gómez Villaseñor",
    source_domain="facebook.com",
    url="https://www.facebook.com/ignacio.gomez/posts/123",
    providers=("searchapi_web",),
)
OTHER_SITE = replace(
    item(3),
    source_name="Quinta Fuerza",
    source_domain="quintafuerza.mx",
    url="https://quintafuerza.mx/nota",
    providers=("searchapi_web",),
)


def rows() -> list[dict[str, str]]:
    data = ExportData(search(), "México", (NEWS_NOTE, FACEBOOK_POST, OTHER_SITE), NOW)
    raw = to_csv(data)
    header, *body = list(csv.reader(io.StringIO(raw.decode("utf-8-sig"))))
    return [dict(zip(header, row, strict=True)) for row in body]


def test_el_csv_dice_en_que_plataforma_se_publico_cada_nota() -> None:
    assert CSV_COLUMNS.index("plataforma") == CSV_COLUMNS.index("medio") + 1
    assert [r["plataforma"] for r in rows()] == ["Noticias", "Facebook", "Otros sitios"]


def test_las_exportaciones_no_dicen_por_que_proveedor_llego_cada_nota() -> None:
    # Benji, 11/12/2026: «quita también la columna de fuente del CSV» (ADR-0127).
    assert "proveedores" not in CSV_COLUMNS
    assert "resumen_automatico" not in CSV_COLUMNS
    assert "resumen" in CSV_COLUMNS
    data = ExportData(search(), "México", (NEWS_NOTE, FACEBOOK_POST, OTHER_SITE), NOW)
    for raw in (to_csv(data), to_geojson(data)):
        text = raw.decode("utf-8-sig")
        assert "SearchApi" not in text
        assert "proveedores" not in text


def test_la_api_entrega_la_plataforma_calculada_al_leer() -> None:
    assert [ArticleOut.from_item(n).platform for n in (NEWS_NOTE, FACEBOOK_POST, OTHER_SITE)] == [
        "news",
        "facebook",
        "web",
    ]
