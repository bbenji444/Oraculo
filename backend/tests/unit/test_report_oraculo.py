"""Secciones del reporte Oráculo (F12.10, ADR-0033): sin base, sin IA, sin red."""

from dataclasses import replace
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from app.adapters.reports.oraculo import (
    NO_CATEGORY,
    NO_STATE,
    OTHER_COLOR,
    Novelty,
    badges,
    build_oraculo,
    category_cards,
    clean,
    expediente,
    network_svg,
    new_facts_only,
    novelty,
    state_groups,
    state_stacks,
    timeline,
)
from app.application.ports.search_reads import (
    ArticleItem,
    CategoryView,
    JudgementView,
    PreviousRun,
)
from app.domain.authority import Authority
from tests.unit.application.test_reports_use_case import item, place, search

ARMAS = CategoryView(6, "Armas y explosivos")
OTROS = CategoryView(14, "Otros")


def note(
    article_id: int,
    code: str | None,
    category: CategoryView | None,
    published: datetime,
    **extra: Any,
) -> ArticleItem:
    base = item(article_id, primary=place(code, "municipality", "Lugar") if code else None)
    return replace(base, category=category, published_at=published, **extra)


AT_15 = datetime(2026, 10, 25, 21, 10, tzinfo=UTC)  # 15:10 CDMX
NOTES = (
    note(1, "08019", ARMAS, AT_15, category_raw="tráfico de armas", authority=Authority.FGR),
    note(2, "08037", OTROS, AT_15.replace(minute=40), category_raw="Traición a la patria"),
    note(
        3,
        "19039",
        ARMAS,
        datetime(2026, 10, 25, 23, 5, tzinfo=UTC),
        category_raw="tráfico de armas",
    ),
    note(4, None, None, datetime(2026, 10, 26, 2, 0, tzinfo=UTC)),
)


def test_quita_emojis_y_simbolos_que_la_fuente_no_tiene() -> None:
    assert clean("¡Llegaron a la FGR! 👉 Local") == "¡Llegaron a la FGR! Local"
    assert clean("Chihuahua🎦") == "Chihuahua"
    assert clean("Peñón «N» – 3 %") == "Peñón «N» – 3 %"
    assert clean(None) == ""


def test_el_expediente_de_una_corrida_lleva_su_hora_programada() -> None:
    manual = search()
    automatic = replace(manual, scheduled_for=datetime(2026, 10, 26, 5, 0, tzinfo=UTC))

    assert expediente(manual) == "EXP-20261017-1400"
    assert expediente(automatic) == "EXP-FGR-20261025-2300"


def test_tarjetas_por_categoria_con_su_estado_y_etiquetas() -> None:
    cards = category_cards(NOTES)

    assert [(c.name, c.count, c.percent) for c in cards] == [
        ("Armas y explosivos", 2, 50),
        ("Otros", 1, 25),
        (NO_CATEGORY, 1, 25),
    ]
    assert cards[0].top_state in {"Chihuahua", "Nuevo León"}
    assert cards[0].labels == ("tráfico de armas",)
    assert cards[1].color == OTHER_COLOR


def test_barras_apiladas_por_estado() -> None:
    stacks = state_stacks(NOTES)

    assert [(s.name, s.count) for s in stacks] == [("Chihuahua", 2), ("Nuevo León", 1)]
    assert [(seg.category, seg.count) for seg in stacks[0].segments] == [
        ("Armas y explosivos", 1),
        ("Otros", 1),
    ]
    # El estado con más notas llena la barra completa.
    assert sum(seg.share for seg in stacks[0].segments) == 1


def test_linea_del_tiempo_por_hora_con_picos() -> None:
    line = timeline(NOTES)

    assert line.unit == "hora"
    # 15:00, 16:00, 17:00 … 20:00 de la CDMX.
    assert [b.count for b in line.bars][:3] == [2, 0, 1]
    assert line.bars[0].label == "15 h"
    assert line.peaks[0].when == "25 OCT, 15:00–16:00"
    assert line.peaks[0].count == 2


def test_noticias_por_estado_y_categoria_numeradas_de_corrido() -> None:
    groups = state_groups(NOTES)

    assert [g.name for g in groups] == ["Chihuahua", "Nuevo León", NO_STATE]
    assert [c.name for c in groups[0].categories] == ["Armas y explosivos", "Otros"]
    numbers = [n.number for g in groups for c in g.categories for n in c.notes]
    assert numbers == [1, 2, 3, 4]


def test_el_mismo_hecho_en_varios_medios_es_una_sola_ficha() -> None:
    # Corrida FGR del 26/10/2026: «Estoy bien y muy fuerte» salía en varias
    # fichas con resúmenes casi iguales.
    first = note(10, "08019", OTROS, AT_15, story_id=10, source_name="La Opción")
    second = note(11, "08019", OTROS, AT_15.replace(minute=50), story_id=10, source_name="Calibre")
    alone = note(12, "08019", OTROS, AT_15.replace(minute=55))

    groups = state_groups((alone, second, first))

    notes = groups[0].categories[0].notes
    assert [n.article.article_id for n in notes] == [12, 10]
    assert notes[1].also == (second,)
    assert (groups[0].count, groups[0].facts, groups[0].percent) == (3, 2, 100)


def test_insignias_sin_confianza_de_la_ia() -> None:
    # Benji, 11/12/2026: el reporte no habla de cómo se hizo; la insignia
    # «CONFIANZA ALTA/MEDIA/BAJA» era la seguridad de la IA y se quitó.
    sure = replace(NOTES[0], judgements=(JudgementView(1, "FGR", True, 0.95, "Actúa la FGR."),))
    doubtful = replace(NOTES[1], judgements=(JudgementView(1, "FGR", True, 0.35, None),))

    assert [b.text for b in badges(sure)] == ["ARMAS Y EXPLOSIVOS", "FGR FEDERAL"]
    # Sin saber quién actúa, esa insignia no aparece.
    assert [b.kind for b in badges(doubtful)] == ["category"]
    assert not any("CONFIANZA" in b.text for b in badges(sure) + badges(doubtful))


def test_la_red_de_la_portada_es_la_misma_para_el_mismo_expediente() -> None:
    assert network_svg("EXP-1") == network_svg("EXP-1")
    assert network_svg("EXP-1") != network_svg("EXP-2")
    assert network_svg("EXP-1").startswith("<svg")


def test_todo_junto() -> None:
    view = build_oraculo(search(), NOTES, datetime(2026, 10, 26, 10, tzinfo=UTC))

    assert view.code == "EXP-20261017-1400"
    assert view.issued == "26 OCT 2026"
    assert (view.states_with_notes, view.top_category, view.automatic) == (
        2,
        "Armas y explosivos",
        False,
    )


def test_corrida_automatica_lista_solo_los_hechos_nuevos() -> None:
    # Benji, 27/10/2026: «solo hechos nuevos cada corrida». El hecho 20 ya
    # salió en la corrida anterior: no se lista, ni con el medio nuevo (21).
    known = note(20, "08019", OTROS, AT_15, story_id=20, source_name="La Opción")
    known_new_outlet = note(21, "08019", OTROS, AT_15.replace(minute=30), story_id=20)
    fresh = note(30, "08019", OTROS, AT_15.replace(minute=50))
    previous = PreviousRun(uuid4(), datetime(2026, 10, 25, 21, tzinfo=UTC), frozenset({20, 99}))

    view = build_oraculo(search(), (known, known_new_outlet, fresh), AT_15, previous)

    listed = [n.article.article_id for g in view.groups for c in g.categories for n in c.notes]
    assert listed == [30]
    assert view.groups[0].count == 1
    assert view.novelty == Novelty(previous.scheduled_for, 1, 1, 1)
    # Las gráficas siguen cubriendo toda la ventana.
    assert sum(c.count for c in view.cards) == 3


def test_sin_corrida_anterior_se_listan_todas() -> None:
    view = build_oraculo(search(), NOTES, AT_15)

    assert view.novelty is None
    listed = [n.article.article_id for g in view.groups for c in g.categories for n in c.notes]
    assert sorted(listed) == [1, 2, 3, 4]


def test_sin_nada_nuevo_no_se_lista_nada() -> None:
    previous = PreviousRun(uuid4(), None, frozenset(n.article_id for n in NOTES))

    assert novelty(NOTES, previous) == Novelty(None, 0, 4, 0)
    assert new_facts_only(NOTES, previous.article_ids) == []
    assert build_oraculo(search(), NOTES, AT_15, previous).groups == ()
