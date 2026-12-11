"""Preguntas del analista en el reporte (28/10/2026): sin base, sin IA, sin red."""

from dataclasses import replace
from datetime import timedelta

from app.adapters.reports.oraculo import timeline
from app.adapters.reports.questions import (
    OTHER_ACTION,
    action_of,
    build_questions,
    changes,
    reliability,
    state_cards,
    top_facts,
)
from tests.unit.test_report_oraculo import ARMAS, AT_15, NOTES, OTROS, note


def test_el_tipo_de_hecho_de_la_ia_manda_sobre_el_titulo() -> None:
    # «PAN exige a la FGR investigar…» es una denuncia, no una investigación.
    complaint = replace(
        NOTES[0], title="PAN exige a la FGR investigar a Taddei", event_type="denuncia"
    )
    assert action_of(complaint) == "Denuncias"


def test_sin_tipo_de_hecho_se_lee_el_titulo() -> None:
    assert action_of(replace(NOTES[0], title="FGR detiene a cinco", event_type=None)) == (
        "Detenciones"
    )
    assert action_of(replace(NOTES[0], title="Vinculan a proceso", event_type=None)) == (
        "Procesos judiciales"
    )
    assert action_of(replace(NOTES[0], title="Choque en la autopista", event_type=None)) == (
        OTHER_ACTION
    )


def test_que_cambio_desde_la_corrida_anterior() -> None:
    # Antes: 1 de armas en Chihuahua y 1 sin estado. Ahora: NOTES (2 de armas,
    # Chihuahua 2, Nuevo León 1). Nuevo León es foco nuevo.
    before = (NOTES[0], NOTES[3])

    view = changes(NOTES, before, AT_15)

    assert (view.before_total, view.now_total) == (2, 4)
    armas = next(c for c in view.crimes if c.name == "Armas y explosivos")
    assert (armas.before, armas.now, armas.delta) == (1, 2, 1)
    assert view.new_states == ("Nuevo León",)
    assert view.quiet_states == ()
    assert view.line.startswith("Esta corrida trae 4 notas (+2).")
    assert "Sube Armas y explosivos (+1)" in view.line
    assert "Focos nuevos: Nuevo León." in view.line


def test_lo_que_ya_no_aparece_y_lo_que_baja() -> None:
    view = changes(NOTES[:1], NOTES, None)

    assert view.quiet_states == ("Nuevo León",)
    assert view.line.startswith("Esta corrida trae 1 nota (−3).")
    assert "Baja Armas y explosivos (−1)" in view.line
    # Las barras se miden contra el mayor de las dos corridas.
    assert max(c.share_before for c in view.crimes) == 1.0


def test_sin_corrida_anterior_no_hay_comparacion() -> None:
    assert build_questions(NOTES, timeline(NOTES)).changes is None
    assert build_questions(NOTES, timeline(NOTES), (), None).changes is not None


def test_lo_mas_importante_es_lo_que_mas_medios_publicaron() -> None:
    lead = note(30, "08019", ARMAS, AT_15, story_id=30)
    echo = note(31, "08019", ARMAS, AT_15 + timedelta(minutes=5), story_id=30)

    [first, second] = top_facts((*NOTES, lead, echo), limit=2)

    assert (first.rank, first.article.article_id, first.outlets) == (1, 30, 2)
    assert first.state == "Chihuahua"
    assert second.outlets == 1


def test_una_ficha_por_estado_con_su_delito_y_su_hecho() -> None:
    cards = state_cards(NOTES)

    assert [c.name for c in cards] == ["Chihuahua", "Nuevo León"]
    chihuahua = cards[0]
    assert (chihuahua.count, chihuahua.percent) == (2, 50)
    assert sum(s.share for s in chihuahua.segments) == 1.0
    assert chihuahua.main_category in {"Armas y explosivos", "Otros"}


def test_la_precision_suma_el_total_y_no_hay_confianza_de_la_ia() -> None:
    trust = reliability(NOTES)

    # Sin la confianza de la IA: el reporte no dice cómo se hizo (Benji, 11/12/2026).
    assert not hasattr(trust, "confidence")
    assert [b.name for b in trust.precision] == [
        "Lugar preciso",
        "Solo estado",
        "Solo país",
        "Sin ubicación",
    ]
    assert sum(b.count for b in trust.precision) == len(NOTES)
    # La nota sin lugar cuenta como «Sin ubicación».
    assert trust.precision[-1].count == 1


def test_cada_pregunta_lleva_su_conclusion() -> None:
    view = build_questions(NOTES, timeline(NOTES))

    assert "concentra" in view.lines.crimes
    assert view.lines.places.startswith("Chihuahua encabeza con 2 notas")
    assert "momento con más notas" in view.lines.timing
    precise = view.trust.precision[0].count
    assert view.lines.trust == (
        f"{precise} de 4 notas con lugar preciso; {view.trust.outlets} medios distintos."
    )
    assert view.no_state_percent == 25


def test_sin_notas_no_hay_conclusiones() -> None:
    view = build_questions((), timeline(()))

    assert view.lines.crimes == view.lines.places == view.lines.trust == ""
    assert view.top == view.states == ()
    assert view.changes is None
    assert OTROS.name == "Otros"
