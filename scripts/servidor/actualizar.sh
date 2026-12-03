#!/usr/bin/env bash
# Actualiza el monitor en el servidor con lo último de GitHub (rama develop),
# sin dejarlo sin servicio.
#
# Quién lo usa: el temporizador de systemd monitor-noticias-actualizar, cada
# 5 minutos (lo instala `make instalar-servicio`). También se puede correr a
# mano: bash scripts/servidor/actualizar.sh
#
# Qué hace, solo si hay commits nuevos:
#   1. espera si hay una corrida o búsqueda en marcha (no la corta);
#   2. baja el código (git merge --ff-only, nunca reescribe nada);
#   3. instala dependencias si cambiaron (uv.lock, package-lock.json);
#   4. compila la pantalla en su propia carpeta (frontend/dist.versiones/),
#      sin tocar la que se está sirviendo;
#   5. aplica migraciones;
#   6. releva la API y el worker sin cortar (servicios.sh relevo: la nueva
#      arranca en el otro puerto y nginx cambia con un reload cuando /health
#      ya da 200). Este script corre dentro del servicio del temporizador y
#      systemd mata lo que arranca al terminar; por eso el relevo lo hace el
#      vigilante que vive dentro de monitor-noticias (ADR-0126);
#   7. publica la pantalla nueva cambiando el enlace frontend/dist de golpe.
# Antes (hasta el 03/12/2026) reiniciaba todo con systemctl y nginx daba 502
# durante ~1.5 min en cada actualización.
#
# Si algo falla antes del relevo, o la versión nueva no responde, nginx nunca
# deja de mandar a la anterior: se regresa el código y se reporta el error.
#
# Qué NO hace: no instala programas del sistema (eso pide contraseña:
# make bootstrap), no deshace migraciones al regresar ni reinicia nginx,
# PostgreSQL o Redis.

set -euo pipefail

# shellcheck source=scripts/dev/comun.sh
source "$(dirname "${BASH_SOURCE[0]}")/../dev/comun.sh"

# Rama que se publica en el servidor (decisión de Benji, 07/11/2026: lo que
# entra a develop se ve en la VM). Se puede cambiar con DEPLOY_BRANCH en .env.
readonly DEFAULT_BRANCH="develop"
readonly STATE_DIR="${XDG_STATE_HOME:-${HOME}/.local/state}/monitor-noticias"
readonly LOCK_FILE="${STATE_DIR}/actualizar.lock"
# Se revisa a través de nginx: es lo que ve Oráculo.
readonly HEALTH_URL="http://127.0.0.1:8080/api/v1/health"
readonly FRONTEND_DIR="${ROOT_DIR}/frontend"
# Cada compilación vive en su carpeta; frontend/dist es un enlace a la activa.
readonly VERSIONES_DIR="${FRONTEND_DIR}/dist.versiones"
# Se guardan la activa y la anterior (para regresar a mano si hiciera falta).
readonly VERSIONES_A_GUARDAR=2

marca() { printf '[%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

corrida_en_marcha() {
  # Una búsqueda en cola o corriendo (manual o automática) se cortaría al
  # relevar el worker: se deja para la siguiente revisión.
  local n
  n="$(PGPASSWORD="${POSTGRES_PASSWORD}" psql -X -qtA -h "${POSTGRES_HOST}" -p "${POSTGRES_PORT}" \
    -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" \
    -c "SELECT count(*) FROM searches WHERE status IN ('queued', 'running')" 2>/dev/null || echo 0)"
  [[ "${n}" != "0" ]]
}

compilar_frontend() {
  # Compila en una carpeta nueva; la que sirve nginx no se toca hasta
  # publicar_frontend.
  local destino="$1"
  rm -rf "${destino}"
  mkdir -p "${VERSIONES_DIR}"
  (cd "${FRONTEND_DIR}" && npm run build -- --outDir "${destino}" --emptyOutDir >/dev/null) || return 1
  # Quien ya tiene la pantalla abierta pide los archivos con hash de la
  # versión anterior (al cambiar de sección se cargan por partes): se copian
  # sin pisar los nuevos para que no le den 404.
  if [[ -d "${FRONTEND_DIR}/dist/assets" ]]; then
    cp -rn "${FRONTEND_DIR}/dist/assets/." "${destino}/assets/" 2>/dev/null || true
  fi
}

publicar_frontend() {
  # Cambia frontend/dist al enlace nuevo con un rename (atómico): nginx ve la
  # carpeta vieja o la nueva, nunca una a medias ni ninguna.
  local destino="$1" tmp="${FRONTEND_DIR}/dist.enlace-nuevo"
  ln -sfn "dist.versiones/$(basename "${destino}")" "${tmp}"
  if [[ -d "${FRONTEND_DIR}/dist" && ! -L "${FRONTEND_DIR}/dist" ]]; then
    # Solo la primera vez: dist era una carpeta y un rename no puede pisarla.
    rm -rf "${FRONTEND_DIR}/dist.viejo"
    mv "${FRONTEND_DIR}/dist" "${FRONTEND_DIR}/dist.viejo"
  fi
  mv -T "${tmp}" "${FRONTEND_DIR}/dist"
  # Restos del esquema anterior y versiones viejas.
  rm -rf "${FRONTEND_DIR}/dist.nuevo"
  [[ -L "${FRONTEND_DIR}/dist" ]] && rm -rf "${FRONTEND_DIR}/dist.viejo"
  local viejas
  viejas="$(ls -1t "${VERSIONES_DIR}" | tail -n +$((VERSIONES_A_GUARDAR + 1)))"
  local v
  for v in ${viejas}; do rm -rf "${VERSIONES_DIR:?}/${v}"; done
}

main() {
  mkdir -p "${STATE_DIR}"
  exec 9>"${LOCK_FILE}"
  flock -n 9 || exit 0   # otra actualización sigue en curso
  cargar_env >/dev/null
  local branch="${DEPLOY_BRANCH:-${DEFAULT_BRANCH}}"
  cd "${ROOT_DIR}"

  git fetch -q origin "${branch}"
  local viejo nuevo
  viejo="$(git rev-parse HEAD)"
  nuevo="$(git rev-parse "origin/${branch}")"
  [[ "${viejo}" != "${nuevo}" ]] || exit 0

  if corrida_en_marcha; then
    marca "Hay commits nuevos, pero una búsqueda está en marcha: se actualiza en la siguiente revisión."
    exit 0
  fi

  marca "Actualizando ${viejo:0:7} → ${nuevo:0:7} ($(git log -1 --format=%s "${nuevo}"))"
  git merge -q --ff-only "origin/${branch}"
  local cambios
  cambios="$(git diff --name-only "${viejo}" "${nuevo}")"
  local frontend_nuevo=""
  grep -q '^frontend/' <<<"${cambios}" && frontend_nuevo="${VERSIONES_DIR}/${nuevo:0:12}"

  # Si algo falla antes de que nginx cambie, la versión anterior sigue
  # atendiendo: se regresa el código para que la siguiente revisión lo
  # vuelva a intentar en vez de quedarse a medias.
  # 9>&-: la API y el worker nuevos no deben heredar el candado; si lo
  # heredan, lo retienen mientras vivan y ninguna actualización vuelve a
  # correr (pasó el 03/12/2026 al correr este script a mano).
  if ! preparar "${cambios}" "${frontend_nuevo}" || ! bash scripts/dev/servicios.sh relevo 9>&-; then
    marca "ERROR: la versión ${nuevo:0:7} no quedó lista; sigue atendiendo ${viejo:0:7} (nginx no cambió)."
    git reset -q --hard "${viejo}"
    if grep -q '^backend/uv.lock$' <<<"${cambios}"; then
      (cd backend && "${UV_BIN}" sync --frozen --quiet) || true
    fi
    [[ -z "${frontend_nuevo}" ]] || rm -rf "${frontend_nuevo}"
    # Con el relevo nginx no cambió y la anterior sigue; solo el reinicio
    # completo (si no había vigilante del relevo) puede haberla bajado.
    if ! curl -fsS --max-time 10 "${HEALTH_URL}" >/dev/null 2>&1; then
      marca "El monitor no responde: se reinicia con ${viejo:0:7}."
      sudo -n /usr/bin/systemctl restart monitor-noticias || marca "ERROR: tampoco arrancó; revisar a mano."
    fi
    exit 1
  fi

  if [[ -n "${frontend_nuevo}" ]]; then
    publicar_frontend "${frontend_nuevo}"
    marca "Pantalla nueva publicada"
  fi

  if curl -fsS --max-time 10 "${HEALTH_URL}" 2>/dev/null | grep -q '"status": *"ok"'; then
    marca "Listo: el monitor corre ${nuevo:0:7}, sin cortar el servicio."
  else
    marca "AVISO: corre ${nuevo:0:7}, pero /health por nginx no dio ok; revisar make status."
  fi
}

# Dependencias, pantalla y migraciones: todo lo que se hace antes del relevo,
# con la versión anterior todavía atendiendo.
preparar() {
  local cambios="$1" frontend_nuevo="$2"
  if grep -q '^backend/uv.lock$' <<<"${cambios}"; then
    marca "Dependencias de Python nuevas"
    (cd backend && "${UV_BIN}" sync --frozen --quiet) || return 1
  fi
  if grep -q '^frontend/package-lock.json$' <<<"${cambios}"; then
    marca "Dependencias del frontend nuevas"
    (cd frontend && npm ci --no-fund --no-audit --silent) || return 1
  fi
  if [[ -n "${frontend_nuevo}" ]]; then
    marca "Compilando la pantalla"
    compilar_frontend "${frontend_nuevo}" || return 1
  fi
  (cd backend && "${UV_BIN}" run --frozen alembic upgrade head >/dev/null) || return 1
}

main "$@"
