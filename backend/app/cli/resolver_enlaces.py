"""Comando ``make resolver-enlaces``: links ``google.com/goto`` que siguen sin resolver (ADR-0129).

Para qué: Google web (ADR-0115) a veces contesta «Verificando tu solicitud» y
la nota se guarda con su link de Google, sin medio, sin logo y sin texto. La
tarea del reloj los resuelve sola, despacio; este comando deja ver cuántos
quedan y probar a mano.

Uso:
    ``make resolver-enlaces``: **no guarda nada**. Cuenta las notas con link
    de Google por intentos fallidos y le pregunta a Google por hasta 5 (con la
    pausa de ``GOOGLE_LINKS_PAUSE_SECONDS`` entre cada una) para mostrar el
    antes y el después: título, link de Google, link real y dominio. Se
    detiene si Google pide verificar.
    ``make resolver-enlaces ARGS=--aplicar``: muestra los conteos, pide
    escribir "si" y corre **una tanda** que sí guarda (link real y texto, sin
    IA), con el antes y el después de cada nota. Sin muestra previa: serían
    las mismas peticiones dos veces seguidas.

Cada petición a Google es gratis (0 créditos, 0 tokens).

No hace: no llama a la IA, no borra notas ni intenta pasar la verificación.
"""

import argparse
import asyncio
import logging
from collections.abc import Callable, Sequence
from contextlib import AbstractAsyncContextManager

from app.application.ports.google_links import GoogleLinkCounts
from app.application.use_cases.google_links import BatchReport, LinkResult, ResolveGoogleLinks
from app.cli.buscar import CONFIRMATION
from app.core.config import Settings, get_settings
from app.domain.google_links import LinkCheck
from app.geodata.consola import configure_cli_logging, heading
from app.worker.google_link_jobs import google_links_use_case

logger = logging.getLogger(__name__)

# Ejemplos reales antes de guardar (CLAUDE.md §2.6).
SAMPLE_SIZE = 5
TITLE_CHARS = 80
# El link de Google es largo y todos empiezan igual (mismo gsessionid en una
# búsqueda): se muestra el inicio y el final del token, que es lo que cambia.
GOOGLE_LINK_HEAD = 40
GOOGLE_LINK_TAIL = 24
_CHECK_LABELS: dict[LinkCheck, str] = {
    LinkCheck.RESOLVED: "resuelto",
    LinkCheck.BLOCKED: "Google pidió verificar",
    LinkCheck.UNRESOLVED: "lleva a otra página de Google",
    LinkCheck.FAILED: "Google no respondió",
}

UseCaseFactory = Callable[[Settings], AbstractAsyncContextManager[ResolveGoogleLinks]]


def _short(url: str) -> str:
    if len(url) <= GOOGLE_LINK_HEAD + GOOGLE_LINK_TAIL:
        return url
    return f"{url[:GOOGLE_LINK_HEAD]}…{url[-GOOGLE_LINK_TAIL:]}"


def show_counts(counts: GoogleLinkCounts, settings: Settings) -> None:
    """Muestra cuántas notas siguen con link de Google.

    Args:
        counts: Conteos del repositorio.
        settings: Configuración (máximo de intentos, antigüedad, tanda).
    """
    pending = sum(counts.by_attempts.values())
    heading(logger, f"Notas con link de Google: {pending + counts.too_old}")
    maximum = settings.google_links_max_attempts
    for attempts, total in sorted(counts.by_attempts.items()):
        note = " (ya no se intentan)" if attempts >= maximum else ""
        logger.info(f"{attempts} intentos fallidos: {total}{note}")
    logger.info(
        f"más viejas que {settings.google_links_max_age_days} días: {counts.too_old} "
        "(ya no se intentan)"
    )
    logger.info(
        f"tocan ahora: {counts.due_now} (el reloj toma {settings.google_links_batch_size} "
        f"cada {settings.google_links_interval_minutes} minutos)"
    )


def show_result(result: LinkResult) -> None:
    """Muestra el antes y después de una nota.

    Args:
        result: Lo que contestó Google (y si se guardó).
    """
    lines = [
        f"#{result.article_id} {result.title[:TITLE_CHARS]}",
        f"   Google: {_short(result.google_url)}",
    ]
    if result.real_url:
        lines.append(f"   real:   {result.real_url}")
        lines.append(f"   medio:  {result.source_domain or '?'}")
    else:
        lines.append(f"   ({_CHECK_LABELS[result.check]})")
    if result.collision:
        lines.append("   otra nota ya tiene ese link: esta se queda como está")
    elif result.saved:
        text = result.extraction.value if result.extraction else "no se pudo leer"
        lines.append(f"   guardado · texto: {text}")
    logger.info("\n".join(lines))


def show_report(report: BatchReport) -> None:
    """Muestra cada nota y el cierre de la tanda o la muestra.

    Args:
        report: Resultado de ``preview`` o ``run_batch``.
    """
    for result in report.results:
        show_result(result)
    if report.stopped_by_google:
        logger.warning("Google pidió verificar: se detuvo aquí (no se intenta pasar).")


def parse_args(argv: Sequence[str] | None) -> argparse.Namespace:
    """Lee las opciones del comando.

    Args:
        argv: Argumentos (por defecto, los de la línea de comandos).

    Returns:
        Las opciones.
    """
    parser = argparse.ArgumentParser(
        description="Links de Google sin resolver: conteos y muestra (ADR-0129)."
    )
    parser.add_argument(
        "--aplicar", action="store_true", help='correr una tanda que guarda (pide escribir "si")'
    )
    return parser.parse_args(argv)


async def run(
    args: argparse.Namespace,
    settings: Settings,
    ask: Callable[[str], str] = input,
    build: UseCaseFactory = google_links_use_case,
) -> int:
    """Flujo completo del comando.

    Args:
        args: Opciones.
        settings: Configuración.
        ask: Función para pedir confirmación (solo con ``--aplicar``).
        build: Arma el caso de uso; las pruebas pasan uno falso.

    Returns:
        Código de salida: 0 bien; 1 si se canceló.
    """
    async with build(settings) as use_case:
        counts = await use_case.counts()
        show_counts(counts, settings)
        if counts.due_now == 0:
            logger.info("No hay links de Google que toquen ahora.")
            return 0
        pause = f"{settings.google_links_pause_seconds:.0f} s entre cada uno"
        if not args.aplicar:
            heading(logger, f"Muestra real: hasta {SAMPLE_SIZE} links, sin guardar ({pause})")
            show_report(await use_case.preview(SAMPLE_SIZE))
            logger.info(
                'No se guardó nada. Para correr una tanda: make resolver-enlaces ARGS="--aplicar"'
            )
            return 0
        # Con --aplicar no se hace la muestra: serían las mismas peticiones dos
        # veces seguidas, justo lo que dispara la verificación de Google.
        batch = settings.google_links_batch_size
        answer = ask(f'Escribe "{CONFIRMATION}" para resolver y guardar hasta {batch} links: ')
        if answer.strip().lower() != CONFIRMATION:
            logger.warning("Cancelado: no se guardó nada.")
            return 1
        heading(logger, f"Tanda: hasta {batch} links ({pause})")
        report = await use_case.run_batch()
        show_report(report)
        logger.info(
            f"{report.saved} guardadas · {report.collisions} ya existían con ese link · "
            f"{len(report.results) - report.saved - report.collisions} sin resolver"
        )
        return 0


def main(argv: Sequence[str] | None = None) -> None:
    """Punto de entrada de la línea de comandos.

    Args:
        argv: Argumentos (por defecto, los de la línea de comandos).
    """
    args = parse_args(argv)
    configure_cli_logging()
    raise SystemExit(asyncio.run(run(args, get_settings())))


if __name__ == "__main__":
    main()
