"""Intentos para resolver después los links ``google.com/goto`` (13/12/2026, ADR-0129).

Benji aprobó la opción A («haz la A»): las notas de Google web que se
guardaron con su link de Google (98 en la VM ese día) se resuelven después,
con calma. Para no insistir con Google, cada nota lleva sus intentos:

- ``articles.link_check_attempts``: intentos fallidos (red, redirección a otra
  página de Google). La verificación de Google no suma: no es culpa del link.
  Con ``GOOGLE_LINKS_MAX_ATTEMPTS`` se deja de intentar; también se pone así
  cuando el link real ya lo tiene otra nota (no se junta ni se borra nada).
- ``articles.link_checked_at``: última vez que se le preguntó a Google. Ordena
  la fila (la revisada hace más tiempo primero) y marca la espera entre
  intentos.

Índice en la misma migración (CLAUDE.md §6.3): parcial, solo de las notas con
link de Google (``url_canonical LIKE 'https://google.com/goto?%'``, el mismo
texto que usa la consulta, ``GOOGLE_GOTO_CANONICAL_PREFIX``), por
(``link_checked_at``, ``id``): la tarea del reloj las busca cada 10 minutos sin
recorrer todas las notas.

Agregar columnas con valor fijo no reescribe la tabla (PostgreSQL 11+). Bajar
quita el índice y las columnas; solo se pierde la cuenta de intentos.

Revisión: 0052
Anterior: 0051
Fecha: 2026-12-13
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0052"
down_revision: str | None = "0051"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Agrega las columnas y el índice parcial."""
    op.execute(
        "ALTER TABLE articles "
        "ADD COLUMN link_check_attempts smallint NOT NULL DEFAULT 0 "
        "CONSTRAINT articles_link_check_attempts_positive CHECK (link_check_attempts >= 0), "
        "ADD COLUMN link_checked_at timestamptz"
    )
    op.execute(
        "CREATE INDEX articles_google_goto_pending ON articles (link_checked_at, id) "
        "WHERE url_canonical LIKE 'https://google.com/goto?%'"
    )


def downgrade() -> None:
    """Quita el índice y las columnas."""
    op.execute("DROP INDEX articles_google_goto_pending")
    op.execute("ALTER TABLE articles DROP COLUMN link_checked_at, DROP COLUMN link_check_attempts")
