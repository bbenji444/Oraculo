"""Endpoint ``GET /api/v1/logos/{domain}``: el logo (favicon) de un medio (ADR-0128).

La pantalla lo pone en un ``<img src>`` junto a cada nota, con el
``source_domain`` de la nota. Pide sesión como el resto de ``/api/v1`` (el
candado de ``app.api.auth``); basta un usuario normal.

- ``200``: los bytes de la imagen con su tipo real (PNG, ICO, JPEG, GIF o
  WEBP; nunca SVG), ``Cache-Control: private, max-age=604800`` y
  ``X-Content-Type-Options: nosniff``.
- ``404`` (``logo_not_found``): dominio inválido o medio sin logo que
  sirva; la pantalla pinta la inicial del medio. También se guarda un día en
  el navegador, igual que en la caché del servidor.

No hace: no busca ni valida el logo (``GetSourceLogo``); solo arma la
respuesta.
"""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Path, Request, Response, status

from app.api.errors import ERROR_RESPONSES, error_response, error_responses
from app.application.use_cases.source_logo import GetSourceLogo
from app.domain.errors import LogoNotFoundError
from app.domain.source_logos import DOMAIN_MAX_CHARS, IMAGE_TYPES, LOGO_MISS_TTL_SECONDS

router = APIRouter(prefix="/logos", tags=["logos"], responses=ERROR_RESPONSES)

_SECONDS_PER_DAY = 24 * 3600
# El navegador guarda el logo 7 días: así una lista con 200 notas del mismo
# medio no vuelve a pedirlo. «private»: va con la sesión de la persona.
LOGO_BROWSER_MAX_AGE_DAYS = 7
LOGO_BROWSER_MAX_AGE_SECONDS = LOGO_BROWSER_MAX_AGE_DAYS * _SECONDS_PER_DAY
LOGO_CACHE_CONTROL = f"private, max-age={LOGO_BROWSER_MAX_AGE_SECONDS}"
# «No tiene logo» dura en el navegador lo mismo que en Redis (24 h).
MISS_CACHE_CONTROL = f"private, max-age={LOGO_MISS_TTL_SECONDS}"
# Que el navegador no adivine otro tipo (por ejemplo, HTML) por el contenido.
NOSNIFF = {"X-Content-Type-Options": "nosniff"}
_NOT_FOUND_MESSAGE = "Este medio no tiene un logo que se pueda mostrar."

_IMAGE_CONTENT: dict[str, Any] = {media_type: {} for media_type in sorted(IMAGE_TYPES)}


def get_source_logo(request: Request) -> GetSourceLogo:
    """Caso de uso creado al arrancar la aplicación.

    Args:
        request: Petición actual.

    Returns:
        El caso de uso compartido.
    """
    use_case: GetSourceLogo = request.app.state.source_logo
    return use_case


SourceLogos = Annotated[GetSourceLogo, Depends(get_source_logo)]


@router.get(
    "/{domain}",
    summary="Logo de un medio",
    response_class=Response,
    responses={
        status.HTTP_200_OK: {
            "content": _IMAGE_CONTENT,
            "description": "La imagen del logo (PNG, ICO, JPEG, GIF o WEBP).",
        },
        **error_responses(status.HTTP_404_NOT_FOUND),
    },
)
async def get_logo(
    domain: Annotated[
        str,
        # Sin max_length: uno demasiado largo es 404 (``normalize_domain``), no 422.
        Path(
            examples=["eluniversal.com.mx"],
            description="Dominio del medio (``source_domain`` de la nota); acepta ``www.``.",
        ),
    ],
    logos: SourceLogos,
) -> Response:
    """Devuelve el logo de un medio, buscado en su propio sitio y guardado en caché.

    Args:
        domain: Dominio del medio.
        logos: Caso de uso.

    Returns:
        La imagen, o un 404 uniforme (``logo_not_found``) si no hay logo.
    """
    logo = await logos.get(domain)
    if logo is None:
        error = LogoNotFoundError(_NOT_FOUND_MESSAGE, {"domain": domain[:DOMAIN_MAX_CHARS]})
        response = error_response(
            status.HTTP_404_NOT_FOUND, error.code, error.message, error.details
        )
        response.headers.update({"Cache-Control": MISS_CACHE_CONTROL, **NOSNIFF})
        return response
    return Response(
        content=logo.content,
        media_type=logo.content_type,
        headers={"Cache-Control": LOGO_CACHE_CONTROL, **NOSNIFF},
    )
