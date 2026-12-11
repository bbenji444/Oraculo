"""Lanzar una búsqueda: validar, crearla en ``pending`` y mandarla al worker (§9, §13).

Lo usa ``POST /searches``. Antes de crear nada revisa que se pueda correr:

- que la IA elegida tenga su llave (si no, ``503 llm_not_configured``);
- que haya al menos un proveedor disponible;
- que no pase los topes de consultas por búsqueda: de pago
  (``MAX_QUERIES_PER_SEARCH``) y gratuitas (``MAX_FREE_QUERIES_PER_SEARCH``);
- que no haga pasar el tope mensual de créditos (``409 credit_limit_reached``).

Si algo falla no se crea la búsqueda ni se gasta nada.

No hace: no corre la búsqueda (eso lo hace el worker con ``RunSearch``).
"""

from dataclasses import dataclass
from uuid import UUID

from app.application.ports.search_queue import SearchQueuePort
from app.application.ports.search_store import SearchStorePort
from app.application.use_cases.plan_search import PlanSearch, SearchEstimate, SearchRequest
from app.domain.budget import QueryCaps, check_query_count
from app.domain.errors import (
    CreditLimitReachedError,
    LLMNotConfiguredError,
    ServiceUnavailableError,
)


@dataclass(frozen=True, slots=True)
class StartedSearch:
    """Una búsqueda recién lanzada.

    Attributes:
        search_id: Id para consultar su avance.
        estimate: Lo que se planeó y su costo estimado.
    """

    search_id: UUID
    estimate: SearchEstimate


class StartSearch:
    """Crea la búsqueda y la encola si se puede correr."""

    def __init__(
        self,
        planner: PlanSearch,
        searches: SearchStorePort,
        queue: SearchQueuePort,
        query_caps: QueryCaps,
    ) -> None:
        """Recibe las piezas.

        Args:
            planner: Planeación y costo.
            searches: Búsquedas guardadas.
            queue: Cola del worker.
            query_caps: Topes de consultas por búsqueda (de pago y gratuitas).
        """
        self._planner = planner
        self._searches = searches
        self._queue = queue
        self._query_caps = query_caps

    async def execute(self, request: SearchRequest) -> StartedSearch:
        """Lanza la búsqueda.

        Args:
            request: Conceptos, región y fechas.

        Returns:
            El id de la búsqueda y lo planeado.

        Raises:
            LLMNotConfiguredError: Si falta la llave de la IA.
            ServiceUnavailableError: Si no hay ningún proveedor disponible.
            QueryBudgetExceededError: Si planea más consultas de las permitidas.
            CreditLimitReachedError: Si pasaría el tope mensual de créditos o si
                la cuenta de SearchApi no tiene saldo para la búsqueda.
            InvalidRequestError, ConceptNotFoundError, RegionNotFoundError:
                Ver ``PlanSearch.estimate``.
        """
        estimate = await self._planner.estimate(request)
        # Los mensajes los lee el analista: sin costos, créditos ni nombres de
        # proveedores (Benji, 11/12/2026, ADR-0127). El detalle va en los datos
        # del error y en la bitácora.
        if not estimate.llm.configured:
            raise LLMNotConfiguredError(
                "El servidor no está listo para buscar; avisa a quien administra el sistema.",
                {"proveedor": estimate.llm.provider},
            )
        if not estimate.queries:
            raise ServiceUnavailableError("No hay ningún proveedor de noticias disponible.")
        check_query_count([q.provider for q in estimate.queries], self._query_caps)
        if estimate.over_balance:
            # El saldo real de la cuenta (GET /me, ADR-0115) manda sobre el
            # tope local: la cuenta de prueba no se renueva cada mes.
            raise CreditLimitReachedError(
                "Una de las fuentes elegidas no está disponible por ahora; apaga "
                "Google web en «Fuente» y vuelve a intentar.",
                {"creditos": estimate.credits, "saldo_de_la_cuenta": estimate.credits_balance},
            )
        if estimate.over_limit:
            raise CreditLimitReachedError(
                "Se llegó al límite de búsquedas del mes; avisa a quien administra el sistema.",
                {
                    "creditos": estimate.credits,
                    "usados_en_el_mes": estimate.credits_month,
                    "tope": estimate.credits_limit,
                },
            )
        search_id = await self._searches.create(estimate.search)
        self._queue.enqueue(search_id)
        return StartedSearch(search_id, estimate)
