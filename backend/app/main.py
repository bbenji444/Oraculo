"""Punto de entrada de la API FastAPI.

Arma la aplicación: configura logs, crea las conexiones compartidas (base de
datos, Redis, Celery) al arrancar y las cierra al apagar, y conecta los
adaptadores con los casos de uso (raíz de composición).

Se arranca con ``uvicorn app.main:app`` (lo hace ``make up``).
No hace: no contiene lógica de negocio ni rutas propias; las rutas están en
``app.api.v1``.
"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime

from fastapi import FastAPI
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncEngine

from app.adapters.cache.redis_logo_cache import RedisLogoCache
from app.adapters.cache.redis_sessions import (
    RedisLoginLimiter,
    RedisLoginTicketStore,
    RedisSessionStore,
)
from app.adapters.delivery.factory import build_connector, build_senders
from app.adapters.health.app_probe import AppHealthProbe
from app.adapters.health.celery_probe import CeleryWorkerHealthProbe
from app.adapters.health.postgres_probe import PostgresHealthProbe
from app.adapters.health.redis_probe import RedisHealthProbe
from app.adapters.llm.factory import (
    MissingLLMKeyError,
    SummarizerSetup,
    TermSuggesterSetup,
    build_summarizer,
    build_term_suggester,
    llm_info,
)
from app.adapters.logos.site_logo_fetcher import SiteLogoFetcher
from app.adapters.persistence.access_repository import PostgresAccessStore
from app.adapters.persistence.access_scope import create_api_engine
from app.adapters.persistence.audit_trail_repository import PostgresAuditTrail
from app.adapters.persistence.case_graph_repository import PostgresCaseGraphRepository
from app.adapters.persistence.cases_repository import PostgresCaseRepository
from app.adapters.persistence.categories_repository import PostgresCategoryStore
from app.adapters.persistence.concepts_repository import PostgresConceptRepository
from app.adapters.persistence.deliveries_repository import PostgresDeliveryStore
from app.adapters.persistence.delivery_reports import PostgresRunReports
from app.adapters.persistence.delivery_schedules_repository import (
    PostgresDeliveryScheduleStore,
)
from app.adapters.persistence.entities_repository import PostgresEntityRepository
from app.adapters.persistence.provider_queries_repository import PostgresProviderQueryLog
from app.adapters.persistence.regions_repository import PostgresRegionRepository
from app.adapters.persistence.relationships_repository import PostgresRelationshipRepository
from app.adapters.persistence.reports_repository import PostgresReportStore
from app.adapters.persistence.schedule_repository import PostgresScheduleStore
from app.adapters.persistence.search_repository import PostgresArticleStore, PostgresSearchStore
from app.adapters.providers.searchapi_account import build_searchapi_balance
from app.adapters.queue.celery_queue import CeleryEntityQueue, CelerySearchQueue
from app.adapters.reports.render import ReportRenderer
from app.adapters.reports.static_map import PostgisStaticMap
from app.adapters.security.qr import SegnoQrRenderer
from app.adapters.security.secret_box import AesGcmSecretBox
from app.api.auth import dev_user, install_auth
from app.api.errors import register_error_handlers
from app.api.v1 import OPENAPI_TAGS, api_router
from app.api.v1.app_config import AppConfigOut
from app.api.v1.deliveries import OverviewOut, SourceOut
from app.application.use_cases.access import AccessAdmin, Authenticator, SessionPolicy
from app.application.use_cases.audit_trail import ReadAuditTrail
from app.application.use_cases.check_health import CheckSystemHealth
from app.application.use_cases.deliveries import SendDeliveries
from app.application.use_cases.delivery_schedules import StarterSchedule, StarterTemplate
from app.application.use_cases.entities import QueueExtraction
from app.application.use_cases.login import PasswordLogin
from app.application.use_cases.plan_search import PlanSearch
from app.application.use_cases.reports import BuildReport, ExportSearch, LLMPrices
from app.application.use_cases.source_logo import GetSourceLogo
from app.application.use_cases.suggest_terms import SuggestConceptTerms
from app.core.config import APP_VERSION, Settings, get_settings
from app.core.logging import configure_logging
from app.domain.deliveries import SOURCES
from app.domain.schedule import RunSchedule, parse_run_hours
from app.domain.sources import parse_sources
from app.worker.celery_app import create_celery_app
from app.worker.search_jobs import build_providers

API_PREFIX = "/api/v1"

# El ping al worker usa la mitad del tiempo total por componente para que,
# si nadie responde, el mensaje sea "ningún worker respondió" y no un timeout.
_WORKER_PING_FRACTION = 0.5


def _utc_now() -> datetime:
    return datetime.now(UTC)


def _summarizer(settings: Settings) -> SummarizerSetup | None:
    # Sin la llave de la IA, el reporte sale igual, con un aviso en lugar del
    # resumen ejecutivo (ADR-0018).
    try:
        return build_summarizer(settings)
    except MissingLLMKeyError:
        return None


def _term_suggester(settings: Settings) -> TermSuggesterSetup | None:
    # Sin la llave de la IA, el formulario sigue sirviendo a mano: la ruta
    # de propuestas responde 503 con un aviso (ADR-0109).
    try:
        return build_term_suggester(settings)
    except MissingLLMKeyError:
        return None


def _wire_term_suggester(app: FastAPI, settings: Settings) -> TermSuggesterSetup | None:
    """Frases de un concepto «como en Google» que propone la IA (ADR-0109).

    Args:
        app: Aplicación (deja el caso de uso en ``app.state.term_suggester``).
        settings: Configuración (``LLM_PROVIDER`` y su llave).

    Returns:
        La IA con sus precios, para cerrarla al apagar; ``None`` sin llave.
    """
    setup = _term_suggester(settings)
    app.state.term_suggester = (
        SuggestConceptTerms(
            setup.suggester,
            LLMPrices(
                setup.provider, setup.price_input_per_million, setup.price_output_per_million
            ),
            app.state.concept_repository,
        )
        if setup
        else None
    )
    return setup


def _wire_deliveries(app: FastAPI, settings: Settings, engine: AsyncEngine) -> None:
    """Envíos (F12.11, ADR-0039) y el horario único de las corridas (ADR-0040)."""
    delivery_store = PostgresDeliveryStore(engine)
    delivery_reports = PostgresRunReports(engine)
    app.state.delivery_store = delivery_store
    app.state.delivery_reports = delivery_reports
    app.state.delivery_connector = build_connector(settings)
    app.state.delivery_sender = SendDeliveries(
        delivery_store, delivery_reports, build_senders(settings)
    )
    app.state.delivery_overview = OverviewOut(
        enabled=settings.deliveries_enabled,
        email_configured=settings.composio_api_key is not None,
        whatsapp_available=False,
        sources=[SourceOut(id=k, label=v) for k, v in SOURCES.items()],
    )
    app.state.delivery_schedule_store = PostgresDeliveryScheduleStore(engine)
    app.state.schedule_store = PostgresScheduleStore(engine)
    app.state.schedule_default = RunSchedule.from_hours(
        parse_run_hours(settings.automatic_run_hours)
    )
    app.state.automatic_runs_enabled = settings.automatic_runs_enabled
    app.state.app_config = AppConfigOut(
        oraculo_url=settings.oraculo_url,
        password_login=settings.auth_mode == "keys" and settings.password_login,
    )


def _wire_search_planner(app: FastAPI, settings: Settings, engine: AsyncEngine) -> None:
    """Planeación de búsquedas y fuentes por defecto de la manual y la rápida (ADR-0115)."""
    app.state.search_planner = PlanSearch(
        concepts=app.state.concept_repository,
        regions=app.state.region_repository,
        providers=build_providers(settings, engine),
        log=PostgresProviderQueryLog(engine),
        llm=llm_info(settings),
        llm_max_articles=settings.llm_max_articles_per_search,
        credits_limit=settings.searchapi_monthly_credit_limit,
        default_sources=parse_sources(settings.manual_default_sources),
        quick_default_sources=parse_sources(settings.quick_default_sources),
        # Saldo real de SearchApi (GET /me, ADR-0115): Google web solo sale
        # encendido y solo se lanza si la cuenta tiene saldo.
        balance=build_searchapi_balance(settings),
    )
    # La búsqueda rápida tiene sus propias fuentes por defecto (QUICK_DEFAULT_SOURCES).
    app.state.quick_default_sources = parse_sources(settings.quick_default_sources)


# Pimienta del modo dev cuando el .env no trae una: las llaves que se creen en
# la PC no sirven en el servidor (allá la pimienta es otra y secreta).
_DEV_PEPPER = b"solo-desarrollo-no-usar-en-servidor"
_SECONDS_PER_HOUR = 3600
# Nombre del envío con que empieza cada persona nueva (Benji, 11/11/2026).
STARTER_SCHEDULE_NAME = "Monitor FGR"
_SECONDS_PER_MINUTE = 60


def _wire_access(app: FastAPI, settings: Settings, engine: AsyncEngine, redis: Redis) -> None:
    """Entrar con contraseña y código, sesiones, llaves y «Accesos» (ADR-0042/43)."""
    pepper = (
        settings.auth_key_pepper.get_secret_value().encode()
        if settings.auth_key_pepper
        else _DEV_PEPPER
    )
    store = PostgresAccessStore(engine)
    sessions = RedisSessionStore(redis)
    starter = StarterSchedule(
        PostgresDeliveryScheduleStore(engine),
        PostgresConceptRepository(engine),
        PostgresRegionRepository(engine),
        StarterTemplate(
            name=STARTER_SCHEDULE_NAME,
            concept=settings.automatic_concept,
            region_code=settings.automatic_region_code,
            schedule=RunSchedule.from_hours(parse_run_hours(settings.automatic_run_hours)),
        ),
    )
    app.state.access_admin = AccessAdmin(store, sessions, pepper, _utc_now, starter.give)
    app.state.audit_trail = ReadAuditTrail(PostgresAuditTrail(engine))
    if settings.auth_mode == "keys":
        limiter = RedisLoginLimiter(
            redis,
            settings.auth_login_max_failures,
            settings.auth_login_window_minutes * _SECONDS_PER_MINUTE,
        )
        policy = SessionPolicy(
            max_seconds=int(settings.auth_session_hours * _SECONDS_PER_HOUR),
            idle_seconds=settings.auth_session_idle_minutes * _SECONDS_PER_MINUTE,
            recheck_seconds=settings.auth_session_recheck_seconds,
        )
        app.state.authenticator = Authenticator(
            store=store,
            sessions=sessions,
            limiter=limiter,
            pepper=pepper,
            policy=policy,
            clock=_utc_now,
        )
    # Sin PASSWORD_LOGIN no se arma: entrar solo con la llave que manda
    # Oráculo (ADR-0121).
    if settings.auth_mode == "keys" and settings.password_login:
        app.state.password_login = PasswordLogin(
            store=store,
            sessions=sessions,
            tickets=RedisLoginTicketStore(redis),
            limiter=limiter,
            box=AesGcmSecretBox(pepper),
            qr=SegnoQrRenderer(),
            policy=policy,
            clock=_utc_now,
        )


def _wire_source_logo(app: FastAPI, redis: Redis) -> SiteLogoFetcher:
    """Logo de cada medio, buscado en su propio sitio y guardado en Redis (ADR-0128).

    Args:
        app: Aplicación (deja el caso de uso en ``app.state.source_logo``).
        redis: Cliente de Redis compartido.

    Returns:
        El buscador, para cerrarlo al apagar.
    """
    fetcher = SiteLogoFetcher()
    app.state.source_logo = GetSourceLogo(fetcher, RedisLogoCache(redis))
    return fetcher


async def _close_http_clients(
    summarizer: SummarizerSetup | None,
    suggester: TermSuggesterSetup | None,
    logo_fetcher: SiteLogoFetcher,
) -> None:
    """Cierra al apagar las conexiones HTTP de la IA y del buscador de logos."""
    if summarizer:
        await summarizer.summarizer.aclose()
    if suggester:
        await suggester.suggester.aclose()
    await logo_fetcher.aclose()


def create_app(settings: Settings | None = None) -> FastAPI:
    """Crea la aplicación FastAPI.

    Args:
        settings: Configuración a usar. Si es ``None`` se lee del entorno.

    Returns:
        La aplicación lista para uvicorn.
    """
    settings = settings or get_settings()
    configure_logging(settings.log_level)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        # pool_pre_ping descarta conexiones muertas (por ejemplo, si
        # PostgreSQL se reinició) antes de usarlas.
        # Cada transacción lleva quién pide, para la seguridad por filas (0039).
        engine = create_api_engine(settings.database_url(), pool_pre_ping=True)
        redis_client = Redis.from_url(
            settings.redis_url,
            socket_timeout=settings.health_check_timeout_seconds,
            socket_connect_timeout=settings.health_check_timeout_seconds,
        )
        celery_app = create_celery_app(settings)
        app.state.check_health = CheckSystemHealth(
            probes=[
                AppHealthProbe(version=APP_VERSION, environment=settings.app_env),
                PostgresHealthProbe(engine),
                RedisHealthProbe(redis_client),
                CeleryWorkerHealthProbe(
                    celery_app,
                    reply_timeout_seconds=settings.health_check_timeout_seconds
                    * _WORKER_PING_FRACTION,
                ),
            ],
            timeout_seconds=settings.health_check_timeout_seconds,
        )
        app.state.region_repository = PostgresRegionRepository(engine)
        app.state.concept_repository = PostgresConceptRepository(engine)
        # Casos de investigación (Fase 9.3): acceso por caso y bitácora.
        app.state.case_repository = PostgresCaseRepository(engine)
        # Entidades de los casos (Fase 9.4): la IA lee cada nota nueva en el worker.
        app.state.entity_repository = PostgresEntityRepository(engine)
        app.state.extraction_queue = QueueExtraction(
            app.state.entity_repository, CeleryEntityQueue(celery_app)
        )
        # Vínculos de los casos (Fase 9.5): la coocurrencia se calcula al leer.
        app.state.relationship_repository = PostgresRelationshipRepository(engine)
        # Muro de los casos sobre el globo (Fase 9.6).
        app.state.case_graph_repository = PostgresCaseGraphRepository(engine)
        app.state.case_max_visible_nodes = settings.case_max_visible_nodes
        info = llm_info(settings)
        app.state.llm_prices = LLMPrices(
            info.provider, info.price_input_per_million, info.price_output_per_million
        )
        # Búsquedas (F5): la misma planeación que make buscar y la cola del worker.
        _wire_search_planner(app, settings, engine)
        app.state.search_store = PostgresSearchStore(engine)
        # Catálogo de categorías de noticias (F12.4, ADR-0029).
        app.state.category_store = PostgresCategoryStore(engine)
        app.state.article_store = PostgresArticleStore(engine)
        app.state.search_queue = CelerySearchQueue(celery_app)
        app.state.query_caps = settings.query_caps
        # Reportes (F7, ADR-0018): resumen ejecutivo, mapa estático y archivos.
        report_store = PostgresReportStore(engine)
        summarizer = _summarizer(settings)
        app.state.report_builder = BuildReport(
            searches=app.state.search_store,
            articles=app.state.article_store,
            regions=app.state.region_repository,
            store=report_store,
            static_map=PostgisStaticMap(engine),
            summarizer=summarizer.summarizer if summarizer else None,
            prices=(
                LLMPrices(
                    summarizer.provider,
                    summarizer.price_input_per_million,
                    summarizer.price_output_per_million,
                )
                if summarizer
                else None
            ),
            clock=_utc_now,
            previous_runs=app.state.search_store,
        )
        app.state.search_exporter = ExportSearch(
            app.state.search_store,
            app.state.article_store,
            app.state.region_repository,
            report_store,
            _utc_now,
        )
        app.state.report_documents = ReportRenderer()
        suggester = _wire_term_suggester(app, settings)
        _wire_deliveries(app, settings, engine)
        _wire_access(app, settings, engine, redis_client)
        logo_fetcher = _wire_source_logo(app, redis_client)
        try:
            yield
        finally:
            await _close_http_clients(summarizer, suggester, logo_fetcher)
            await redis_client.aclose()
            await engine.dispose()

    app = FastAPI(
        title="Monitor de Noticias",
        description=(
            "API del monitor de noticias geolocalizadas sobre México. Errores con la forma "
            '{"error": {"code", "message", "details"}} y mensajes en español; '
            "listas con paginación por cursor. Ejemplos con curl en docs/api.md."
        ),
        openapi_tags=OPENAPI_TAGS,
        version=APP_VERSION,
        lifespan=lifespan,
        docs_url=f"{API_PREFIX}/docs",
        openapi_url=f"{API_PREFIX}/openapi.json",
    )
    register_error_handlers(app)
    # Fuera del lifespan: el candado debe existir aunque las pruebas no lo corran.
    app.state.auth_mode = settings.auth_mode
    app.state.auth_cookie_secure = settings.auth_cookie_secure
    app.state.dev_auth_user = dev_user(settings.dev_user)
    install_auth(app)
    app.include_router(api_router, prefix=API_PREFIX)
    return app


app = create_app()
