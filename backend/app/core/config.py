"""Configuración de la aplicación, leída solo de variables de entorno.

Lee las variables del entorno y, si existe, del archivo ``.env`` en la raíz
del repositorio (ver ``.env.example`` para la lista documentada). Lo usan
``app.main``, el worker y las migraciones de Alembic.

No hace: no tiene valores secretos por defecto. Si falta una variable
obligatoria, la aplicación no arranca y pydantic dice cuál falta.
"""

from functools import lru_cache
from pathlib import Path
from typing import Literal, Self

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import URL

from app.domain.budget import QueryCaps
from app.domain.schedule import parse_run_hours
from app.domain.sources import parse_sources

# backend/app/core/config.py → la raíz del repositorio está 3 niveles arriba.
_REPO_ROOT = Path(__file__).resolve().parents[3]

# Tiempo máximo por componente en /health. 2 s es suficiente para servicios
# locales y evita que el endpoint se cuelgue si uno no responde.
_DEFAULT_HEALTH_TIMEOUT_SECONDS = 2.0

# Puerto estándar de PostgreSQL.
_DEFAULT_POSTGRES_PORT = 5432

# Carpeta de trabajo del pipeline de geodatos, en el disco de Linux. GDAL no
# lee directamente de /mnt/d: en WSL con kernel 5.10 llegó a recibir bytes
# basura de un archivo que Python y `head` leían bien (ADR-0008).
_DEFAULT_GEODATA_WORK_DIR = Path.home() / ".cache" / "monitor-noticias" / "geodata"

# Usuario con el que se entra en AUTH_MODE=dev (sin llave): el superusuario
# que crea la migración 0038, para que en la PC todo siga a nombre de Benji.
_DEFAULT_DEV_USER = "benji"

# Acceso (ADR-0042 y ADR-0043):
# - una sesión dura hasta que la persona da «Salir», con un tope de 30 días
#   (Benji, 10/11/2026: «como Oráculo, que no me saque»); el tope evita
#   sesiones eternas en una compu olvidada. Sin cierre por inactividad;
# - 10 intentos fallidos por IP en 15 min bloquean esa IP hasta que pase la
#   ventana (adivinar una llave de 238 bits es imposible; esto frena ruido);
# - cada 5 min la sesión vuelve a revisar en la base que la llave y la persona
#   sigan activas (revocar también borra las sesiones al instante);
# - la pimienta mide al menos 32 caracteres (≥ 190 bits con base64).
_DEFAULT_SESSION_HOURS = 30 * 24.0
_MAX_SESSION_HOURS = 30 * 24.0
_DEFAULT_SESSION_IDLE_MINUTES = 30 * 24 * 60
_DEFAULT_LOGIN_MAX_FAILURES = 10
_DEFAULT_LOGIN_WINDOW_MINUTES = 15
_DEFAULT_SESSION_RECHECK_SECONDS = 300
_MIN_PEPPER_CHARS = 32

# Proveedores de noticias (plan aprobado de F3):
# - 20 s por petición; SearchApi 30 s porque link=resolved sigue redirecciones.
_DEFAULT_PROVIDER_TIMEOUT_SECONDS = 20.0
_DEFAULT_SEARCHAPI_TIMEOUT_SECONDS = 30.0
# - 3 intentos en total (esperas de 1 s y 2 s entre ellos).
_DEFAULT_PROVIDER_MAX_ATTEMPTS = 3
# - 2 peticiones simultáneas por proveedor: suficiente para pocas consultas
#   por búsqueda sin parecer un ataque.
_DEFAULT_PROVIDER_MAX_CONCURRENCY = 2
# - GDELT: una petición cada 5 s. No está en la página de DOC 2.0, pero lo
#   dice el propio GDELT en su respuesta 429: "Please limit requests to one
#   every 5 seconds" (medido el 16/10/2026).
_DEFAULT_GDELT_MIN_INTERVAL_SECONDS = 5.0
# - GDELT: tras un 429, esperar al menos 15 s antes de reintentar. Medido el
#   16/10/2026: reintentos a 1-5 s recibían 429 de nuevo (plan aprobado).
_DEFAULT_GDELT_RATE_LIMIT_WAIT_SECONDS = 15.0
# - Especificación §7.2: máximo 10 consultas de pago por búsqueda; caché de 6 h.
_DEFAULT_MAX_QUERIES_PER_SEARCH = 10
# - ADR-0109: las consultas gratuitas a buscadores de afuera tienen su propio
#   tope. 24 alcanzan para dos conceptos «como en Google» (12 frases cada uno)
#   en Google News RSS, que frenó con 429 tras ~90 consultas seguidas
#   (medido el 17/11/2026).
_DEFAULT_MAX_FREE_QUERIES_PER_SEARCH = 24
# - Plan de fases §9.5 (rendimiento del muro): 150 nodos visibles; la 9.1
#   midió que hasta ahí el muro cuesta de 0.5 a 2 ms de GPU por cuadro.
_DEFAULT_CASE_MAX_VISIBLE_NODES = 150
_DEFAULT_QUERY_CACHE_TTL_HOURS = 6.0
# - Tope mensual de créditos de SearchApi: las 100 búsquedas de la prueba
#   gratuita. Red de seguridad contra gastos por error.
_DEFAULT_SEARCHAPI_MONTHLY_LIMIT = 100
# Páginas de Google News por consulta (10 notas cada una, 1 crédito cada una;
# se piden solo mientras vengan llenas). Medido el 21/10/2026 (ADR-0019).
_DEFAULT_SEARCHAPI_MAX_PAGES = 3
_MAX_SEARCHAPI_PAGES = 10
# Páginas de Google web por consulta (ADR-0115): 10 resultados y 1 crédito
# cada una. Una sola por defecto: la cuenta de prueba tenía 47 créditos que no
# se renuevan (18/11/2026).
_DEFAULT_SEARCHAPI_WEB_MAX_PAGES = 1

# Ingesta al índice local (ADR-0013):
# - 90 días de notas, igual que la ventana que cubre la API de GDELT.
_DEFAULT_NEWS_INDEX_RETENTION_DAYS = 90
# - GDELT publica un GKG cada 15 minutos; correr más seguido no trae nada nuevo.
_DEFAULT_INGEST_INTERVAL_MINUTES = 15
# - Frases del cuerpo (ngramas, ADR-0014): 30 días; son lo que más ocupa.
_DEFAULT_NEWS_BODY_RETENTION_DAYS = 30
# - Ngramas: cada corrida revisa los últimos 35 minutos (el intervalo de 15
#   más margen por retrasos de GDELT) y deja los 3 más recientes para la
#   siguiente: GDELT recomienda pedir el archivo de hace unos minutos.
_DEFAULT_NGRAMS_LOOKBACK_MINUTES = 35
_DEFAULT_NGRAMS_DELAY_MINUTES = 3

# Monitor automático FGR (F12.8): horarios de Benji, el concepto que creó el
# 24/10/2026, el país completo (clave ISO-A3 del catálogo) y la firma de las
# corridas en la bitácora.
_DEFAULT_AUTOMATIC_RUN_HOURS = "7,15,23"
_DEFAULT_AUTOMATIC_CONCEPT = "Fiscalia General de la Republica"
_DEFAULT_AUTOMATIC_REGION_CODE = "MEX"
_DEFAULT_AUTOMATIC_USER = "monitor-automatico"
# Tope de notas nuevas que la IA lee en cada corrida automática. La de las 15:00
# del 27/10/2026 llegó al tope general de 150 y 10 notas esperaron a la
# siguiente corrida. Benji lo subió a 250: ~0.00024 USD por nota, unos 0.025 USD
# más por corrida en el peor caso. Las búsquedas manuales siguen con el general.
_DEFAULT_AUTOMATIC_LLM_MAX_ARTICLES = 250
_DEFAULT_REPORTS_DIR = _REPO_ROOT / "data" / "reportes"
# Nombre con que el monitor aparece en Composio como dueño de las cuentas de
# envío (ADR-0039). Es el que se usó al conectar Ovitech el 06/11/2026.
_DEFAULT_COMPOSIO_USER_ID = "oraculo-monitor"

# Pipeline de búsqueda (F4, ADR-0015):
# - 15 s por página: en la muestra real del 16/10/2026 la más lenta tardó 1.6 s.
_DEFAULT_EXTRACTION_TIMEOUT_SECONDS = 15.0
# - 4 páginas a la vez: rápido sin saturar a un mismo medio.
_DEFAULT_EXTRACTION_CONCURRENCY = 4
# - El texto extraído se borra a los 30 días (solo sirve para procesar).
_DEFAULT_ARTICLE_TEXT_RETENTION_DAYS = 30
# - IA (ADR-0016): OpenAI gpt-6-luna por defecto; Gemini 2.5 Flash elegible.
#   Precios por millón de tokens: OpenAI al 17/10/2026
#   (https://developers.openai.com/api/docs/pricing): 0.10 entrada, 0.50
#   salida; Gemini al 16/10/2026 (https://ai.google.dev/gemini-api/docs/pricing):
#   0.30 entrada, 2.50 salida.
_DEFAULT_LLM_PROVIDER: Literal["openai", "gemini"] = "openai"
_DEFAULT_OPENAI_MODEL = "gpt-6-luna"
_DEFAULT_OPENAI_PRICE_INPUT = 0.10
_DEFAULT_OPENAI_PRICE_OUTPUT = 0.50
_DEFAULT_GEMINI_MODEL = "gemini-2.5-flash"
_DEFAULT_GEMINI_PRICE_INPUT = 0.30
_DEFAULT_GEMINI_PRICE_OUTPUT = 2.50
# - 60 s por nota: una respuesta de ~300 tokens tarda unos segundos; el margen
#   cubre horas pico.
_DEFAULT_LLM_TIMEOUT_SECONDS = 60.0
# - 4 notas a la vez: rápido sin tocar los límites por minuto del nivel gratis.
_DEFAULT_LLM_CONCURRENCY = 4
# - Tope por búsqueda (ADR-0015): ~0.20 USD como máximo.
_DEFAULT_LLM_MAX_ARTICLES = 150
# BrowserWork (ADR-0028). Su API acepta de 1 a 10 páginas (SearchRequest de
# BrowserWork); 240 s < CAPTCHA_WAIT_S (600 s) de su servidor; preguntar cada
# 3 s no carga su API y avisa pronto.
_DEFAULT_BROWSERWORK_PAGES = 1
_MAX_BROWSERWORK_PAGES = 10
_DEFAULT_BROWSERWORK_TIMEOUT_SECONDS = 240.0
_DEFAULT_BROWSERWORK_POLL_SECONDS = 3.0
# - Confianza mínima de la ubicación principal (§11).
_DEFAULT_GEO_MIN_CONFIDENCE = 0.6

# Links google.com/goto que se quedaron sin resolver (ADR-0129), con calma:
# - Una tanda cada 10 minutos: 98 links en la VM (13/12/2026) se revisan en
#   unas horas sin ser una ráfaga para Google.
_DEFAULT_GOOGLE_LINKS_INTERVAL_MINUTES = 10
# - 5 por tanda: con 20 s entre peticiones, ~1.5 minutos de uno de los dos
#   procesos del worker; una búsqueda del analista no se queda esperando.
_DEFAULT_GOOGLE_LINKS_BATCH_SIZE = 5
# - 20 s entre peticiones: pedirlas seguidas es lo que disparó la verificación
#   de Google al buscar (18/11/2026: 4 a la vez, 8 de 10 bloqueadas).
_DEFAULT_GOOGLE_LINKS_PAUSE_SECONDS = 20.0
# - 6 intentos fallidos con espera que se duplica desde 1 h (1, 2, 4, 8 y
#   16 h): poco más de un día de intentos por link.
_DEFAULT_GOOGLE_LINKS_MAX_ATTEMPTS = 6
# Tope de lo que se puede configurar: más ya sería insistir contra Google (y la
# columna link_check_attempts es smallint).
_MAX_GOOGLE_LINKS_ATTEMPTS = 100
_DEFAULT_GOOGLE_LINKS_RETRY_BASE_MINUTES = 60
# - 30 días: los links del 09/12 seguían sirviendo el 13/12, pero Google no
#   documenta cuánto duran (ADR-0115, # VERIFICAR); más viejos ya no se piden.
_DEFAULT_GOOGLE_LINKS_MAX_AGE_DAYS = 30

# Versión de la API que se reporta en /health y en OpenAPI. Sube con cada fase
# (CLAUDE.md §4.3: tag v0.<N>.0 al cerrar la fase N).
APP_VERSION = "0.7.0"


class Settings(BaseSettings):
    """Variables de entorno del backend.

    Cada atributo corresponde a una variable en mayúsculas (``postgres_host``
    → ``POSTGRES_HOST``). La descripción de cada una está en ``.env.example``.
    """

    model_config = SettingsConfigDict(
        env_file=_REPO_ROOT / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: Literal["development", "test", "production"] = "development"
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"

    postgres_host: str
    postgres_port: int = _DEFAULT_POSTGRES_PORT
    postgres_user: str
    postgres_password: SecretStr
    postgres_db: str
    postgres_test_db: str

    redis_url: str
    redis_test_url: str

    health_check_timeout_seconds: float = Field(default=_DEFAULT_HEALTH_TIMEOUT_SECONDS, gt=0)

    geodata_work_dir: Path = _DEFAULT_GEODATA_WORK_DIR

    # --- Acceso con llave (ADR-0042) ---
    # keys: se entra con usuario, contraseña y código de Microsoft
    # Authenticator; los sistemas, con llave orc_live_… (servidor).
    # dev: sin llave, todo a nombre de DEV_USER como superusuario (PC y pruebas).
    auth_mode: Literal["dev", "keys"] = "keys"
    # Secreto del servidor: huella de las llaves y llave que cifra el secreto
    # del código de 6 dígitos. Sin él, en modo keys la API no arranca. Si
    # cambia, dejan de servir las llaves y todos los Authenticators.
    auth_key_pepper: SecretStr | None = None
    auth_session_hours: float = Field(default=_DEFAULT_SESSION_HOURS, gt=0, le=_MAX_SESSION_HOURS)
    auth_session_idle_minutes: int = Field(default=_DEFAULT_SESSION_IDLE_MINUTES, ge=5)
    auth_session_recheck_seconds: int = Field(default=_DEFAULT_SESSION_RECHECK_SECONDS, ge=0)
    auth_login_max_failures: int = Field(default=_DEFAULT_LOGIN_MAX_FAILURES, ge=1)
    auth_login_window_minutes: int = Field(default=_DEFAULT_LOGIN_WINDOW_MINUTES, ge=1)
    # Solo true cuando el monitor se sirva por HTTPS: con true el navegador no
    # manda la cookie por http://.
    auth_cookie_secure: bool = False
    # Entrar a la pantalla con usuario y contraseña (ADR-0121). Apagado: el
    # monitor solo se abre por el gateway de Oráculo, que manda la llave de
    # API de cada persona; las rutas de contraseña y código responden 409.
    password_login: bool = False
    # Usuario con el que se entra en AUTH_MODE=dev (y que firma en la bitácora).
    dev_user: str = Field(default=_DEFAULT_DEV_USER, min_length=1)

    # --- Proveedores de noticias (F3, especificación §7.2 y §8) ---
    # Sin llave, SearchApi se salta con un aviso; GDELT y RSS no la necesitan.
    searchapi_api_key: SecretStr | None = None
    provider_timeout_seconds: float = Field(default=_DEFAULT_PROVIDER_TIMEOUT_SECONDS, gt=0)
    searchapi_timeout_seconds: float = Field(default=_DEFAULT_SEARCHAPI_TIMEOUT_SECONDS, gt=0)
    provider_max_attempts: int = Field(default=_DEFAULT_PROVIDER_MAX_ATTEMPTS, ge=1)
    provider_max_concurrency: int = Field(default=_DEFAULT_PROVIDER_MAX_CONCURRENCY, ge=1)
    gdelt_min_interval_seconds: float = Field(default=_DEFAULT_GDELT_MIN_INTERVAL_SECONDS, ge=0)
    gdelt_rate_limit_wait_seconds: float = Field(
        default=_DEFAULT_GDELT_RATE_LIMIT_WAIT_SECONDS, ge=0
    )
    max_queries_per_search: int = Field(default=_DEFAULT_MAX_QUERIES_PER_SEARCH, ge=1)
    max_free_queries_per_search: int = Field(default=_DEFAULT_MAX_FREE_QUERIES_PER_SEARCH, ge=1)
    case_max_visible_nodes: int = Field(default=_DEFAULT_CASE_MAX_VISIBLE_NODES, ge=1)
    query_cache_ttl_hours: float = Field(default=_DEFAULT_QUERY_CACHE_TTL_HOURS, ge=0)
    searchapi_monthly_credit_limit: int = Field(default=_DEFAULT_SEARCHAPI_MONTHLY_LIMIT, ge=0)
    searchapi_max_pages: int = Field(
        default=_DEFAULT_SEARCHAPI_MAX_PAGES, ge=1, le=_MAX_SEARCHAPI_PAGES
    )
    # Google web por SearchApi (ADR-0115): misma llave y mismo tope mensual
    # (SEARCHAPI_MONTHLY_CREDIT_LIMIT cuenta los dos motores juntos).
    searchapi_web_max_pages: int = Field(
        default=_DEFAULT_SEARCHAPI_WEB_MAX_PAGES, ge=1, le=_MAX_SEARCHAPI_PAGES
    )
    # Google News RSS: activado por defecto desde el dictamen de la Dirección del
    # 24/10/2026 (ADR-0021, sustituye al 0011). NEWS_RSS_ENABLED=false lo apaga.
    news_rss_enabled: bool = True
    # Fuentes encendidas por defecto en la búsqueda manual (switches, F12.2,
    # ADR-0027). SearchApi (Google News) va apagado: en la medición del
    # 25/10/2026, 27 de sus 30 notas ya venían en el RSS (decisión de Benji).
    # Google web también va apagado aquí (ADR-0115): manda una consulta por
    # concepto, y una búsqueda de la FGR con sus subdivisiones gastaría
    # varios de los créditos que no se renuevan. Se enciende con el switch.
    # Las corridas automáticas no cambian (AUTOMATIC_SOURCES).
    manual_default_sources: str = "google_news_rss,indice_local"
    # Fuentes por defecto de la búsqueda rápida (ADR-0115): las de la manual
    # más Google web, que trae Facebook, X y YouTube «como en Google»
    # (1 crédito por búsqueda). Solo sale encendido si la cuenta tiene saldo
    # (``/sources``); si no alcanza, se busca sin él y la respuesta lo dice.
    quick_default_sources: str = "google_news_rss,indice_local,searchapi_web"
    # Leer el saldo real de la cuenta de SearchApi (GET /api/v1/me, no gasta
    # créditos) antes de ofrecer o lanzar Google web (ADR-0115). Con false
    # solo cuenta el tope mensual local; las pruebas lo apagan para no salir
    # a internet.
    searchapi_balance_check: bool = True
    # BrowserWork (ADR-0028): servicio del jefe de Benji que busca en Bing y en
    # Google 2 con un Chrome real. Sin dirección no se ofrece. No lleva llave.
    browserwork_base_url: str | None = None
    # Dirección del sistema principal de Oráculo (09/11/2026): el logo de
    # Oráculo del encabezado del monitor regresa ahí (ADR-0108). Sin dirección,
    # el logo no es un enlace. No es secreta: el navegador la abre directamente.
    oraculo_url: str | None = None
    # 1 página (unas 10 notas por motor): su navegador atiende una búsqueda a
    # la vez para todos sus usuarios, así que se pide lo mínimo.
    browserwork_pages: int = Field(
        default=_DEFAULT_BROWSERWORK_PAGES, ge=1, le=_MAX_BROWSERWORK_PAGES
    )
    # Tope de espera por búsqueda: menos que los 600 s que BrowserWork espera
    # a que una persona resuelva un captcha, para no colgar la búsqueda.
    browserwork_timeout_seconds: float = Field(default=_DEFAULT_BROWSERWORK_TIMEOUT_SECONDS, gt=0)
    browserwork_poll_seconds: float = Field(default=_DEFAULT_BROWSERWORK_POLL_SECONDS, gt=0)
    # GDELT: desactivado por defecto mientras responda 429 de forma persistente
    # (ADR-0012). Se propone reactivarlo con evidencia: make gdelt-diagnostico.
    gdelt_enabled: bool = False

    # --- Ingesta periódica al índice local (ADR-0013) ---
    # Archivos GKG de GDELT (solo títulos): apagados por defecto desde que los
    # ngramas funcionan (ADR-0014), para no sumar ~760 MB de descarga al día.
    gdelt_gkg_enabled: bool = False
    # RSS de medios: encendidos por Benji el 16/10/2026 (La Jornada, El Universal,
    # Infobae México). Cada medio se activa por separado en fuentes/medios_rss.csv.
    media_rss_enabled: bool = True
    news_index_retention_days: int = Field(default=_DEFAULT_NEWS_INDEX_RETENTION_DAYS, ge=1)
    ingest_interval_minutes: int = Field(default=_DEFAULT_INGEST_INTERVAL_MINUTES, ge=1)
    # Ngramas de GDELT (ADR-0014): texto completo, ~1 GB de descarga al día.
    # Encendidos por Benji el 16/10/2026 tras ver 5 ejemplos y el consumo medido.
    gdelt_ngrams_enabled: bool = True
    news_body_retention_days: int = Field(default=_DEFAULT_NEWS_BODY_RETENTION_DAYS, ge=1)
    ngrams_lookback_minutes: int = Field(default=_DEFAULT_NGRAMS_LOOKBACK_MINUTES, ge=1)
    ngrams_delay_minutes: int = Field(default=_DEFAULT_NGRAMS_DELAY_MINUTES, ge=0)

    # --- Pipeline de búsqueda (F4, ADR-0015) ---
    extraction_timeout_seconds: float = Field(default=_DEFAULT_EXTRACTION_TIMEOUT_SECONDS, gt=0)
    extraction_concurrency: int = Field(default=_DEFAULT_EXTRACTION_CONCURRENCY, ge=1)
    article_text_retention_days: int = Field(default=_DEFAULT_ARTICLE_TEXT_RETENTION_DAYS, ge=1)
    # IA (§10, ADR-0015 y ADR-0016). Sin la llave del proveedor elegido, las
    # notas no se enriquecen y la búsqueda lo avisa.
    llm_provider: Literal["openai", "gemini"] = _DEFAULT_LLM_PROVIDER
    openai_api_key: SecretStr | None = None
    openai_model: str = _DEFAULT_OPENAI_MODEL
    openai_price_input_per_million: float = Field(default=_DEFAULT_OPENAI_PRICE_INPUT, ge=0)
    openai_price_output_per_million: float = Field(default=_DEFAULT_OPENAI_PRICE_OUTPUT, ge=0)
    gemini_api_key: SecretStr | None = None
    gemini_model: str = _DEFAULT_GEMINI_MODEL
    gemini_price_input_per_million: float = Field(default=_DEFAULT_GEMINI_PRICE_INPUT, ge=0)
    gemini_price_output_per_million: float = Field(default=_DEFAULT_GEMINI_PRICE_OUTPUT, ge=0)
    llm_timeout_seconds: float = Field(default=_DEFAULT_LLM_TIMEOUT_SECONDS, gt=0)
    llm_concurrency: int = Field(default=_DEFAULT_LLM_CONCURRENCY, ge=1)
    llm_max_articles_per_search: int = Field(default=_DEFAULT_LLM_MAX_ARTICLES, ge=1)
    geo_min_confidence: float = Field(default=_DEFAULT_GEO_MIN_CONFIDENCE, ge=0, le=1)

    # --- Links de Google sin resolver (ADR-0129) ---
    # La tarea del reloj vuelve a preguntarle a Google, despacio, por las notas
    # que se quedaron con su link google.com/goto. Sin IA y sin créditos.
    google_links_enabled: bool = True
    google_links_interval_minutes: int = Field(default=_DEFAULT_GOOGLE_LINKS_INTERVAL_MINUTES, ge=1)
    google_links_batch_size: int = Field(default=_DEFAULT_GOOGLE_LINKS_BATCH_SIZE, ge=1)
    google_links_pause_seconds: float = Field(default=_DEFAULT_GOOGLE_LINKS_PAUSE_SECONDS, ge=0)
    google_links_max_attempts: int = Field(
        default=_DEFAULT_GOOGLE_LINKS_MAX_ATTEMPTS, ge=1, le=_MAX_GOOGLE_LINKS_ATTEMPTS
    )
    google_links_retry_base_minutes: int = Field(
        default=_DEFAULT_GOOGLE_LINKS_RETRY_BASE_MINUTES, ge=1
    )
    google_links_max_age_days: int = Field(default=_DEFAULT_GOOGLE_LINKS_MAX_AGE_DAYS, ge=1)

    # --- Monitor automático FGR (F12.8, ADR-0031) ---
    # Una búsqueda nacional por corrida, a las 07:00, 15:00 y 23:00 de la CDMX
    # (decisión de Benji, plan F12 §9.1), solo con fuentes gratis: el RSS de
    # Google News y el índice local (GDELT y RSS de medios). 0 créditos.
    automatic_runs_enabled: bool = True
    automatic_run_hours: str = _DEFAULT_AUTOMATIC_RUN_HOURS
    automatic_concept: str = _DEFAULT_AUTOMATIC_CONCEPT
    automatic_region_code: str = _DEFAULT_AUTOMATIC_REGION_CODE
    automatic_sources: str = "google_news_rss,indice_local"
    # Minutos extra antes del inicio, para notas que los buscadores muestran
    # tarde. 0 = estricto, lo que pidió Benji.
    automatic_window_margin_minutes: int = Field(default=0, ge=0, le=120)
    automatic_user: str = Field(default=_DEFAULT_AUTOMATIC_USER, min_length=1)
    # Notas nuevas que la IA lee por corrida (en lugar de LLM_MAX_ARTICLES_PER_SEARCH).
    automatic_llm_max_articles: int = Field(default=_DEFAULT_AUTOMATIC_LLM_MAX_ARTICLES, ge=1)
    # Carpeta donde cada corrida deja su reporte en PDF (en el disco del servidor).
    reports_dir: Path = _DEFAULT_REPORTS_DIR

    # --- Envíos (F12.11, ADR-0039) ---
    # Llave de PROYECTO de Composio (empieza con ak_). Sin ella, los envíos por
    # correo quedan «sin configurar» y no se intentan.
    composio_api_key: SecretStr | None = None
    # «Usuario» de Composio dueño de las cuentas conectadas: el monitor.
    composio_user_id: str = Field(default=_DEFAULT_COMPOSIO_USER_ID, min_length=1)
    # Interruptor general: las corridas automáticas solo mandan con true. La
    # prueba manual («Mandar prueba») funciona aunque esté apagado.
    deliveries_enabled: bool = False

    @field_validator("manual_default_sources", "automatic_sources", "quick_default_sources")
    @classmethod
    def _known_sources(cls, value: str) -> str:
        """Falla al arrancar si las fuentes nombran una que no existe."""
        parse_sources(value)
        return value

    @field_validator("automatic_run_hours")
    @classmethod
    def _valid_hours(cls, value: str) -> str:
        """Falla al arrancar si ``AUTOMATIC_RUN_HOURS`` no son horas de 0 a 23."""
        parse_run_hours(value)
        return value

    @model_validator(mode="after")
    def _pepper_for_keys(self) -> Self:
        """En modo ``keys`` exige la pimienta: sin ella nadie podría entrar."""
        pepper = self.auth_key_pepper.get_secret_value() if self.auth_key_pepper else ""
        if self.auth_mode == "keys" and len(pepper) < _MIN_PEPPER_CHARS:
            msg = (
                f"AUTH_MODE=keys necesita AUTH_KEY_PEPPER de al menos {_MIN_PEPPER_CHARS} "
                "caracteres (ver .env.example)."
            )
            raise ValueError(msg)
        return self

    @property
    def query_caps(self) -> QueryCaps:
        """Los dos topes de consultas por búsqueda: de pago y gratuitas (ADR-0109).

        Returns:
            ``MAX_QUERIES_PER_SEARCH`` y ``MAX_FREE_QUERIES_PER_SEARCH``.
        """
        return QueryCaps(self.max_queries_per_search, self.max_free_queries_per_search)

    def database_url(self, *, test: bool = False) -> URL:
        """Construye la URL de conexión de SQLAlchemy con el driver psycopg 3.

        Se arma con ``URL.create`` en lugar de concatenar texto para que una
        contraseña con caracteres especiales (``@``, ``/``) no rompa la URL.

        Args:
            test: Si es ``True``, apunta a la base de pruebas
                (``POSTGRES_TEST_DB``) en lugar de la de desarrollo.

        Returns:
            La URL lista para ``create_engine`` o ``create_async_engine``.
        """
        return URL.create(
            drivername="postgresql+psycopg",
            username=self.postgres_user,
            password=self.postgres_password.get_secret_value(),
            host=self.postgres_host,
            port=self.postgres_port,
            database=self.postgres_test_db if test else self.postgres_db,
        )


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Devuelve la configuración, leída una sola vez por proceso.

    Returns:
        La instancia compartida de ``Settings``.

    Raises:
        pydantic.ValidationError: Si falta una variable obligatoria o tiene
            un valor inválido.
    """
    # pydantic-settings llena los campos obligatorios desde el entorno.
    return Settings()
