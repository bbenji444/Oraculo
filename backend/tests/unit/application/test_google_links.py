"""Resolver con calma los links ``google.com/goto`` sin resolver (ADR-0129), con dobles.

Sin red ni base: Google, la base y el extractor son falsos y la pausa entre
peticiones no espera (se anota), así que las pruebas son instantáneas.
"""

from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, timedelta

import pytest

from app.application.ports.extraction import Extraction
from app.application.ports.google_links import (
    ApplyOutcome,
    GoogleLinkCounts,
    PendingGoogleLink,
)
from app.application.use_cases.extraction import SOCIAL_FALLBACK_REASON, ExtractTexts
from app.application.use_cases.google_links import GoogleLinkLimits, ResolveGoogleLinks
from app.domain.dedupe import canonical_url
from app.domain.extraction import ExtractionStatus, ProcessingText
from app.domain.google_links import (
    GotoResolution,
    LinkCheck,
    ResolvedLink,
    RetryPlan,
    is_due,
)

pytestmark = pytest.mark.anyio

NOW = datetime(2026, 12, 13, 18, 0, tzinfo=UTC)
LIMITS = GoogleLinkLimits(
    batch_size=5,
    pause_seconds=20.0,
    max_attempts=6,
    retry_base=timedelta(hours=1),
    max_age=timedelta(days=30),
)
BODY = "Forrester analiza la ciberseguridad de 2027 en empresas de México. " * 10
TITLE = "Forrester analiza la ciberseguridad de 2027"


def goto(token: str) -> str:
    return canonical_url(f"https://www.google.com/goto?gsessionid=s&url={token}")


@dataclass
class Row:
    article_id: int
    url: str
    title: str = TITLE
    snippet: str | None = "Fragmento de Google."
    source_name: str | None = "Forrester"
    source_domain: str | None = "google.com"
    attempts: int = 0
    checked_at: datetime | None = None
    first_seen_at: datetime = NOW - timedelta(days=4)


@dataclass
class FakeStore:
    """``GoogleLinkStorePort`` en memoria, con la regla de ``is_due``."""

    rows: dict[int, Row] = field(default_factory=dict)
    texts: dict[int, ProcessingText] = field(default_factory=dict)
    writes: int = 0

    def add(self, row: Row) -> None:
        self.rows[row.article_id] = row

    async def due(self, plan: RetryPlan, limit: int) -> list[PendingGoogleLink]:
        pending = [
            r
            for r in self.rows.values()
            if r.url.startswith("https://google.com/goto?")
            and is_due(plan, r.attempts, r.checked_at, r.first_seen_at)
        ]
        pending.sort(key=lambda r: (r.checked_at is not None, r.checked_at or NOW, r.article_id))
        return [
            PendingGoogleLink(
                r.article_id,
                r.url,
                r.title,
                r.snippet,
                r.source_name,
                r.attempts,
                r.checked_at,
                r.first_seen_at,
            )
            for r in pending[:limit]
        ]

    async def counts(self, plan: RetryPlan) -> GoogleLinkCounts:
        due = await self.due(plan, len(self.rows))
        return GoogleLinkCounts({0: len(self.rows)}, 0, len(due))

    async def record_failure(self, article_id: int, now: datetime) -> None:
        self.writes += 1
        row = self.rows[article_id]
        row.attempts += 1
        row.checked_at = now

    async def record_blocked(self, article_id: int, now: datetime) -> None:
        self.writes += 1
        self.rows[article_id].checked_at = now

    async def give_up(self, article_id: int, attempts: int, now: datetime) -> None:
        self.writes += 1
        row = self.rows[article_id]
        row.attempts = max(row.attempts, attempts)
        row.checked_at = now

    async def apply(self, article_id: int, link: ResolvedLink, now: datetime) -> ApplyOutcome:
        self.writes += 1
        if any(r.url == link.url_canonical for r in self.rows.values()):
            return ApplyOutcome.COLLISION
        row = self.rows[article_id]
        row.url, row.source_domain, row.checked_at = link.url_canonical, link.source_domain, now
        return ApplyOutcome.APPLIED

    async def save_text(self, article_id: int, text: ProcessingText) -> None:
        self.writes += 1
        self.texts[article_id] = text


class FakeGoogle:
    """Contesta por link: un destino, la verificación, otra página de Google o un error."""

    def __init__(self, answers: dict[str, GotoResolution]) -> None:
        self.answers = answers
        self.asked: list[str] = []

    async def resolve(self, link: str) -> GotoResolution:
        self.asked.append(link)
        return self.answers.get(link, GotoResolution(LinkCheck.FAILED, detail="sin respuesta"))


class FakeExtractor:
    def __init__(self, body: str | None = BODY, explode: bool = False) -> None:
        self.urls: list[str] = []
        self.body = body
        self.explode = explode

    async def extract(self, url: str) -> Extraction:
        self.urls.append(url)
        if self.explode:
            raise RuntimeError("trafilatura tronó")
        return Extraction(self.body, None if self.body else "HTTP 403")


def resolved(url: str) -> GotoResolution:
    return GotoResolution(LinkCheck.RESOLVED, url=url)


BLOCKED = GotoResolution(LinkCheck.BLOCKED, detail="HTTP 200 sin redirección")


@dataclass
class World:
    store: FakeStore
    google: FakeGoogle
    extractor: FakeExtractor
    sleeps: list[float]
    use_case: ResolveGoogleLinks


def world(
    rows: list[Row],
    answers: dict[str, GotoResolution],
    extractor: FakeExtractor | None = None,
    limits: GoogleLinkLimits = LIMITS,
) -> World:
    store = FakeStore()
    for row in rows:
        store.add(row)
    google = FakeGoogle(answers)
    reader = extractor or FakeExtractor()
    sleeps: list[float] = []

    async def fake_sleep(seconds: float) -> None:
        sleeps.append(seconds)

    use_case = ResolveGoogleLinks(
        store,
        google,
        ExtractTexts(reader, concurrency=1),
        store,
        limits,
        sleep=fake_sleep,
        now=lambda: NOW,
    )
    return World(store, google, reader, sleeps, use_case)


# --- Éxito ---


async def test_guarda_el_link_real_su_dominio_y_el_texto_sin_ia() -> None:
    real = "https://www.forrester.com/blogs/ciberseguridad-2027/?utm_source=google"
    w = world([Row(1, goto("a"))], {goto("a"): resolved(real)})

    report = await w.use_case.run_batch()

    row = w.store.rows[1]
    assert row.url == "https://forrester.com/blogs/ciberseguridad-2027"
    assert row.source_domain == "forrester.com"
    # El nombre del medio se queda como lo dio Google.
    assert row.source_name == "Forrester"
    # El texto se lee del link real tal como lo dio Google (no del canónico).
    assert w.extractor.urls == [real]
    assert w.store.texts[1].status is ExtractionStatus.OK
    assert (report.saved, report.collisions, report.stopped_by_google) == (1, 0, False)
    assert report.results[0].extraction is ExtractionStatus.OK
    assert report.results[0].source_domain == "forrester.com"


async def test_si_la_lectura_falla_queda_el_link_real_con_titulo_y_fragmento() -> None:
    real = "https://fortiguard.fortinet.com/threat-signal-report/1"
    w = world([Row(1, goto("a"))], {goto("a"): resolved(real)}, FakeExtractor(body=None))

    report = await w.use_case.run_batch()

    assert w.store.rows[1].url == "https://fortiguard.fortinet.com/threat-signal-report/1"
    assert w.store.texts[1].status is ExtractionStatus.FALLBACK
    assert w.store.texts[1].reason == "HTTP 403"
    assert report.saved == 1


async def test_si_el_extractor_truena_el_link_real_se_queda_y_la_tanda_sigue() -> None:
    w = world(
        [Row(1, goto("a")), Row(2, goto("b"))],
        {goto("a"): resolved("https://medio.mx/1"), goto("b"): resolved("https://medio.mx/2")},
        FakeExtractor(explode=True),
    )

    report = await w.use_case.run_batch()

    assert [w.store.rows[i].url for i in (1, 2)] == ["https://medio.mx/1", "https://medio.mx/2"]
    assert w.store.texts == {}
    assert report.saved == 2
    assert all(r.extraction is None for r in report.results)


async def test_una_publicacion_de_red_no_se_descarga() -> None:
    real = "https://m.facebook.com/pagina/posts/pfbid01"
    w = world([Row(1, goto("a"), source_name="Facebook · Página")], {goto("a"): resolved(real)})

    await w.use_case.run_batch()

    assert w.store.rows[1].source_domain == "m.facebook.com"
    assert w.extractor.urls == []
    assert w.store.texts[1].reason == SOCIAL_FALLBACK_REASON


# --- Choque con otra nota ---


async def test_si_otra_nota_ya_tiene_el_link_real_no_se_toca_y_ya_no_se_intenta() -> None:
    w = world(
        [Row(1, goto("a")), Row(2, "https://forrester.com/blogs/nota")],
        {goto("a"): resolved("https://www.forrester.com/blogs/nota/")},
    )

    report = await w.use_case.run_batch()

    row = w.store.rows[1]
    assert row.url == goto("a")
    assert row.source_domain == "google.com"
    assert row.attempts == LIMITS.max_attempts
    assert w.store.texts == {}
    assert (report.saved, report.collisions) == (0, 1)
    # Ya no vuelve a salir en ninguna tanda.
    assert await w.store.due(w.use_case._plan(), 10) == []


# --- Calma con Google ---


async def test_pregunta_una_por_una_con_pausa_entre_peticiones() -> None:
    rows = [Row(i, goto(str(i))) for i in range(1, 4)]
    answers = {goto(str(i)): resolved(f"https://medio.mx/{i}") for i in range(1, 4)}
    w = world(rows, answers)

    await w.use_case.run_batch()

    assert w.google.asked == [goto("1"), goto("2"), goto("3")]
    # Pausa entre peticiones, no antes de la primera.
    assert w.sleeps == [20.0, 20.0]


async def test_la_verificacion_de_google_detiene_la_tanda_sin_sumar_intento() -> None:
    rows = [Row(i, goto(str(i))) for i in range(1, 4)]
    answers = {goto("1"): resolved("https://medio.mx/1"), goto("2"): BLOCKED}
    w = world(rows, answers)

    report = await w.use_case.run_batch()

    assert w.google.asked == [goto("1"), goto("2")]
    assert report.stopped_by_google
    blocked = w.store.rows[2]
    assert (blocked.attempts, blocked.checked_at) == (0, NOW)
    # La tercera ni se pidió ni se tocó.
    assert (w.store.rows[3].attempts, w.store.rows[3].checked_at) == (0, None)


async def test_la_bloqueada_pasa_al_final_de_la_fila() -> None:
    w = world([Row(1, goto("1")), Row(2, goto("2"))], {goto("1"): BLOCKED})

    await w.use_case.run_batch()
    pending = await w.store.due(w.use_case._plan(), 10)

    assert [p.article_id for p in pending] == [2, 1]


async def test_toma_solo_el_tamano_de_tanda() -> None:
    rows = [Row(i, goto(str(i))) for i in range(1, 9)]
    w = world(rows, {}, limits=replace(LIMITS, batch_size=3))

    report = await w.use_case.run_batch()

    assert len(report.results) == 3


# --- Fallas e intentos ---


@pytest.mark.parametrize(
    "answer",
    [
        GotoResolution(LinkCheck.FAILED, detail="ProviderUnavailableError"),
        GotoResolution(LinkCheck.UNRESOLVED, detail="redirige a otra página de Google"),
    ],
)
async def test_una_falla_suma_un_intento_y_la_tanda_sigue(answer: GotoResolution) -> None:
    w = world(
        [Row(1, goto("1")), Row(2, goto("2"))],
        {goto("1"): answer, goto("2"): resolved("https://medio.mx/2")},
    )

    report = await w.use_case.run_batch()

    assert (w.store.rows[1].attempts, w.store.rows[1].checked_at) == (1, NOW)
    assert w.store.rows[1].url == goto("1")
    assert report.saved == 1
    assert not report.stopped_by_google


async def test_tras_una_falla_espera_antes_de_volver_a_intentar() -> None:
    w = world([Row(1, goto("1"), attempts=2, checked_at=NOW - timedelta(hours=1))], {})

    report = await w.use_case.run_batch()

    # Con 2 fallas la espera es de 2 h: todavía no toca.
    assert report.results == []
    assert w.google.asked == []


async def test_deja_de_intentar_al_llegar_al_maximo() -> None:
    long_ago = NOW - timedelta(days=3)
    w = world(
        [
            Row(1, goto("1"), attempts=5, checked_at=long_ago),
            Row(2, goto("2"), attempts=6, checked_at=long_ago),
        ],
        {},
    )

    first = await w.use_case.run_batch()
    second = await w.use_case.run_batch()

    # La de 5 intentos falla una vez más (llega a 6) y ya no se pide; la de 6 nunca.
    assert w.google.asked == [goto("1")]
    assert w.store.rows[1].attempts == 6
    assert (len(first.results), len(second.results)) == (1, 0)


async def test_no_intenta_links_muy_viejos() -> None:
    w = world([Row(1, goto("1"), first_seen_at=NOW - timedelta(days=31))], {})

    report = await w.use_case.run_batch()

    assert report.results == []


# --- Muestra de solo lectura ---


async def test_la_muestra_no_guarda_nada() -> None:
    rows = [Row(i, goto(str(i))) for i in range(1, 4)]
    answers = {
        goto("1"): resolved("https://www.microsofters.com/nota"),
        goto("2"): GotoResolution(LinkCheck.FAILED),
        goto("3"): BLOCKED,
    }
    w = world(rows, answers)

    report = await w.use_case.preview(5)

    assert w.store.writes == 0
    assert w.extractor.urls == []
    assert [r.check for r in report.results] == [
        LinkCheck.RESOLVED,
        LinkCheck.FAILED,
        LinkCheck.BLOCKED,
    ]
    assert report.results[0].real_url == "https://www.microsofters.com/nota"
    assert report.results[0].source_domain == "microsofters.com"
    assert not report.results[0].saved
    assert report.stopped_by_google
    assert w.sleeps == [20.0, 20.0]


async def test_cuenta_las_que_tocan() -> None:
    w = world([Row(1, goto("1")), Row(2, goto("2"), attempts=6)], {})

    counts = await w.use_case.counts()

    assert counts.due_now == 1


async def test_sin_pendientes_no_pregunta_nada() -> None:
    w = world([], {})

    report = await w.use_case.run_batch()

    assert (report.results, w.google.asked, w.sleeps) == ([], [], [])
