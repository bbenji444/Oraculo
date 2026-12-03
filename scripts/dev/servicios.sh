#!/usr/bin/env bash
# Arranca, detiene y muestra el estado de los servicios en WSL o en el servidor
# (la VM de Proxmox, docs/migracion-proxmox.md): PostgreSQL, Redis, la API
# (uvicorn), el worker y el reloj de Celery, y nginx.
#
# Estas variables del .env cambian el comportamiento en el servidor:
# - API_RELOAD=false: la API no se reinicia sola al cambiar el código.
# - NGINX_LISTEN: dónde escucha nginx (en WSL, solo 127.0.0.1:8080).
# - NGINX_SENDFILE=on: nginx manda los archivos sin copiarlos (en WSL, off).
# - ORACULO_GATEWAY_IPS: IP del gateway de Oráculo, en quien nginx confía.
# - GATEWAY_ONLY=si: solo el gateway (y la propia máquina) pueden entrar.
#
# Quién lo usa: `make up`, `make down`, `make status` y `make logs`.
# Uso directo: bash scripts/dev/servicios.sh {up|down|status|logs|relevo}
# (relevo: cambia la API y el worker por los del código actual sin cortar;
# lo usa scripts/servidor/actualizar.sh en el servidor).
#
# Sin systemd (ADR-0006), PostgreSQL, Redis y nginx se manejan con `service`,
# y la API, el worker y el reloj con archivos de PID (y sus logs) en RUN_DIR.
#
# Qué NO hace: no instala nada (eso es `make bootstrap`) ni aplica
# migraciones (eso es `make migrate`).

set -euo pipefail

# shellcheck source=scripts/dev/comun.sh
source "$(dirname "${BASH_SOURCE[0]}")/comun.sh"

# PIDs y logs van en el disco de Linux y no en /mnt/d: leer un archivo de
# /mnt/d justo después de escribirlo llegó a devolver basura binaria (medido
# con el kernel 5.10 de WSL), y entonces un proceso vivo parecía detenido.
readonly RUN_DIR="${XDG_STATE_HOME:-${HOME}/.local/state}/monitor-noticias"
readonly BACKEND_DIR="${ROOT_DIR}/backend"
readonly NGINX_SITE="/etc/nginx/sites-available/monitor-noticias"
readonly NGINX_SITE_LINK="/etc/nginx/sites-enabled/monitor-noticias"
readonly NGINX_DEFAULT_LINK="/etc/nginx/sites-enabled/default"

# Puertos de desarrollo. La API escucha solo en localhost; nginx la expone en
# 8080 junto con el frontend (nginx/monitor-noticias.conf.template).
# La API usa uno de dos puertos: al actualizar en el servidor, la nueva
# arranca en el que está libre y nginx cambia a ella sin cortar (cmd_relevo).
# El que está activo se guarda en RUN_DIR/api.port; sin ese archivo, 8000
# (el de siempre, al que apunta también el proxy de Vite en desarrollo).
readonly API_PORTS=(8000 8001)
readonly API_PORT_FILE="${RUN_DIR}/api.port"
API_PORT="$(cat "${API_PORT_FILE}" 2>/dev/null || echo "${API_PORTS[0]}")"
[[ " ${API_PORTS[*]} " == *" ${API_PORT} "* ]] || API_PORT="${API_PORTS[0]}"
readonly NGINX_PORT=8080
# Procesos del worker: dos bastan en desarrollo; en F4 se ajusta según el
# límite de concurrencia por proveedor.
readonly WORKER_CONCURRENCY=2
# La API y el worker tardan más en arrancar cuando Ubuntu acaba de encender
# (Python lee sus librerías por primera vez): 15 s no alcanzaron tras un
# `wsl --shutdown`. Se les da más margen que a los servicios del sistema.
readonly APP_READY_TIMEOUT_SECONDS=90
# Segundos que se espera a que un proceso termine con SIGTERM antes de forzarlo.
readonly STOP_GRACE_SECONDS=10
# Al relevar la API, la vieja termina sola lo que tenga en curso (uvicorn
# espera sus peticiones al recibir SIGTERM). El reporte puede tardar hasta
# 240 s (proxy_read_timeout de nginx), pero lo normal es mucho menos: se le
# da un minuto antes de forzarla.
readonly API_DRAIN_SECONDS=60
# Tras arrancar la API nueva se espera a que /health dé 200: tras un reinicio
# completo tardó ~1.5 min en la VM (journal del 03/12/2026 UTC).
readonly RELEVO_TIMEOUT_SECONDS=240

# Por defecto, lo de desarrollo: nginx solo escucha en la propia máquina.
readonly DEFAULT_NGINX_LISTEN="127.0.0.1:${NGINX_PORT}"

# --- Procesos propios (API, worker y reloj) ------------------------------------

pid_vivo() {
  local pid_file="$1"
  [[ -f "${pid_file}" ]] && kill -0 "$(cat "${pid_file}")" 2>/dev/null
}

arrancar_proceso() {
  local nombre="$1"; shift
  local pid_file="${RUN_DIR}/${nombre}.pid"
  local log_file="${RUN_DIR}/${nombre}.log"
  if pid_vivo "${pid_file}"; then
    ok "${nombre} ya estaba corriendo (PID $(cat "${pid_file}"))"
    return
  fi
  rm -f "${pid_file}"
  # setsid crea una sesión nueva: el proceso sigue vivo aunque se cierre la
  # terminal y queda como líder de su grupo, para detenerlo junto con sus
  # hijos. No se usa $! porque setsid puede hacer fork y $! apuntaría a un
  # proceso intermedio que termina de inmediato (pasó: PID guardado 10869,
  # real 10871). Por eso el propio proceso escribe su PID ($$) y luego se
  # reemplaza (exec) por el comando real, conservando ese PID.
  # Las redirecciones van sobre todo el subproceso y este se reemplaza con
  # exec: si quedara un bash intermedio con la salida original abierta,
  # `make up | ...` nunca terminaría (pasó al guardar la salida en un tubo).
  (
    cd "${BACKEND_DIR}" || exit 1
    exec setsid bash -c 'echo $$ > "$0"; exec "$@"' "${pid_file}" "$@"
  ) >"${log_file}" 2>&1 </dev/null &
  esperar_listo "El PID de ${nombre}" test -s "${pid_file}"
  ok "${nombre} arrancado (PID $(cat "${pid_file}"), log en ${log_file})"
}

detener_proceso() {
  local nombre="$1"
  local gracia="${2:-${STOP_GRACE_SECONDS}}"
  local pid_file="${RUN_DIR}/${nombre}.pid"
  if ! pid_vivo "${pid_file}"; then
    rm -f "${pid_file}"
    ok "${nombre} no estaba corriendo"
    return
  fi
  local pid
  pid="$(cat "${pid_file}")"
  # El PID es líder de su propio grupo (setsid): se detiene el grupo completo
  # para incluir los procesos hijos (recargador de uvicorn, hijos de Celery).
  kill -TERM -- "-${pid}" 2>/dev/null || true
  local i
  for ((i = 0; i < gracia * 2; i++)); do
    kill -0 "${pid}" 2>/dev/null || break
    sleep 0.5
  done
  if kill -0 "${pid}" 2>/dev/null; then
    kill -KILL -- "-${pid}" 2>/dev/null || true
    aviso "${nombre} no terminó a tiempo; se forzó el cierre"
  fi
  rm -f "${pid_file}"
  ok "${nombre} detenido"
}

# Arranca la API en un puerto. Uso: arrancar_api <nombre> <puerto>
# El nombre es el de su PID y su log en RUN_DIR (api, o api-nuevo al relevar).
arrancar_api() {
  local nombre="$1" puerto="$2"
  # En desarrollo, --reload reinicia la API al guardar código. En /mnt/d no
  # llegan avisos de cambios de archivos desde Windows, así que watchfiles
  # revisa por sondeo. En el servidor (API_RELOAD=false) la API queda fija.
  local reload_args=()
  if [[ "${API_RELOAD:-true}" == "true" ]]; then
    reload_args=(--reload --reload-dir app)
  fi
  arrancar_proceso "${nombre}" env WATCHFILES_FORCE_POLLING=true \
    "${UV_BIN}" run --frozen uvicorn app.main:app \
    --host 127.0.0.1 --port "${puerto}" "${reload_args[@]}" --no-access-log
}

# Arranca un worker de Celery. Uso: arrancar_worker <nombre> <nodo de Celery>
arrancar_worker() {
  arrancar_proceso "$1" "${UV_BIN}" run --frozen celery -A app.worker.celery_app worker \
    --loglevel=INFO --concurrency="${WORKER_CONCURRENCY}" --hostname="$2"
}

# El reloj (celery beat) encola la ingesta al índice local cada
# INGEST_INTERVAL_MINUTES y la limpieza diaria (ADR-0013). Guarda cuándo
# corrió cada tarea en RUN_DIR, no en el repositorio.
arrancar_beat() {
  arrancar_proceso beat "${UV_BIN}" run --frozen celery -A app.worker.celery_app beat \
    --loglevel=INFO --schedule="${RUN_DIR}/celerybeat-schedule"
}

# Como esperar_listo, pero sin terminar el script al acabarse el tiempo: el
# relevo tiene que apagar lo que arrancó antes de reportar el fallo.
# Uso: intentar_hasta <segundos> comando args...
intentar_hasta() {
  local limite="$1"; shift
  local i
  for ((i = 0; i < limite * 2; i++)); do
    if "$@" >/dev/null 2>&1; then return 0; fi
    sleep 0.5
  done
  return 1
}

# 200 y "status": "ok" en /health de la API de ese puerto (base, Redis y
# worker bien).
api_sana() {
  curl -fsS --max-time 10 "http://127.0.0.1:$1/api/v1/health" | grep -q '"status": *"ok"'
}

# --- nginx ---------------------------------------------------------------------

# Una IP o red (IPv4 o IPv6, con /máscara opcional). Se valida antes de
# meterla a la configuración de nginx para que un error en el .env no la
# rompa ni le agregue directivas.
readonly IP_O_RED_RE='^[0-9A-Fa-f:.]+(/[0-9]{1,3})?$'

instalar_sitio_nginx() {
  # Se regenera en cada arranque para que los cambios a la plantilla apliquen.
  # NGINX_LISTEN admite varias direcciones separadas por espacio; cada una se
  # vuelve una línea `listen` en lugar de __LISTEN__.
  local listen_lines="" direccion
  for direccion in ${NGINX_LISTEN:-${DEFAULT_NGINX_LISTEN}}; do
    listen_lines+="    listen ${direccion};"$'\n'
  done
  # Gateway de Oráculo (ADR-0119): cada IP de ORACULO_GATEWAY_IPS se vuelve
  # una entrada de las listas de confianza y un set_real_ip_from. Sin IP, no
  # se confía en ningún X-Forwarded-For ni en ningún X-Oraculo-*.
  # Los valores ya los validó revisar_gateway al empezar make up.
  local geo_lines="" real_ip_lines="" ip
  for ip in ${ORACULO_GATEWAY_IPS:-}; do
    geo_lines+="    ${ip} 1;"$'\n'
    real_ip_lines+="    set_real_ip_from ${ip};"$'\n'
  done
  if [[ -n "${real_ip_lines}" ]]; then
    real_ip_lines+="    real_ip_header X-Forwarded-For;"$'\n'
  fi
  local gateway_only="${GATEWAY_ONLY:-no}"
  LISTEN_LINES="${listen_lines}" GEO_LINES="${geo_lines}" REAL_IP_LINES="${real_ip_lines}" \
    awk -v root="${ROOT_DIR}" -v sendfile="${NGINX_SENDFILE:-off}" -v only="${gateway_only}" \
      -v api_port="${API_PORT}" '
    /^[[:space:]]*__LISTEN__[[:space:]]*$/ { printf "%s", ENVIRON["LISTEN_LINES"]; next }
    /^[[:space:]]*__GATEWAY_GEO__[[:space:]]*$/ { printf "%s", ENVIRON["GEO_LINES"]; next }
    /^[[:space:]]*__GATEWAY_REAL_IP__[[:space:]]*$/ { printf "%s", ENVIRON["REAL_IP_LINES"]; next }
    { gsub(/__PROJECT_ROOT__/, root); gsub(/__SENDFILE__/, sendfile); gsub(/__GATEWAY_ONLY__/, only); gsub(/__API_PORT__/, api_port); print }
  ' "${ROOT_DIR}/nginx/monitor-noticias.conf.template" \
    | como_root tee "${NGINX_SITE}" >/dev/null
  como_root ln -sf "${NGINX_SITE}" "${NGINX_SITE_LINK}"
  # El sitio de ejemplo de nginx ocupa el puerto 80, que no usamos.
  como_root rm -f "${NGINX_DEFAULT_LINK}"
  como_root nginx -t -q || fallo "La configuración de nginx tiene errores (ver arriba)."
}

# --- Comandos ------------------------------------------------------------------

# Las variables del gateway se revisan antes de arrancar nada: si fallaran
# hasta instalar nginx, la API y el worker ya estarían corriendo y nginx
# seguiría con la configuración anterior (ADR-0119).
revisar_gateway() {
  local ip hay_ip=no
  for ip in ${ORACULO_GATEWAY_IPS:-}; do
    [[ "${ip}" =~ ${IP_O_RED_RE} ]] || fallo "ORACULO_GATEWAY_IPS tiene un valor que no es IP: ${ip}"
    hay_ip=si
  done
  case "${GATEWAY_ONLY:-no}" in
    si) [[ "${hay_ip}" == si ]] || fallo "GATEWAY_ONLY=si necesita ORACULO_GATEWAY_IPS: sin ellas nadie podría entrar." ;;
    no) ;;
    *) fallo "GATEWAY_ONLY debe ser 'si' o 'no' (vale '${GATEWAY_ONLY}')." ;;
  esac
}

# Si nginx escucha fuera de la propia máquina, la API no puede quedar en
# AUTH_MODE=dev: ahí entra cualquiera como superusuario, sin llave. Pasaría
# si al .env de la VM le falta AUTH_MODE=keys (ADR-0119).
revisar_candado() {
  local direccion
  [[ "${AUTH_MODE:-keys}" == "dev" ]] || return 0
  for direccion in ${NGINX_LISTEN:-${DEFAULT_NGINX_LISTEN}}; do
    case "${direccion}" in
      127.0.0.1:* | localhost:* | "[::1]:"*) ;;
      *) fallo "AUTH_MODE=dev deja entrar a cualquiera sin llave y nginx escucha en ${direccion}. Pon AUTH_MODE=keys en .env (o NGINX_LISTEN=127.0.0.1:${NGINX_PORT})." ;;
    esac
  done
}

cmd_up() {
  cargar_env
  revisar_candado
  revisar_gateway
  mkdir -p "${RUN_DIR}"
  [[ -x "${UV_BIN}" ]] || fallo "No se encontró uv. Ejecuta primero: wsl make bootstrap"

  paso "Base de datos y Redis"
  como_root service postgresql start >/dev/null
  esperar_listo "PostgreSQL" pg_isready -q -h "${POSTGRES_HOST}" -p "${POSTGRES_PORT}"
  ok "PostgreSQL listo"
  como_root service redis-server start >/dev/null
  esperar_listo "Redis" redis-cli ping
  ok "Redis listo"

  paso "API, worker y reloj de Celery"
  arrancar_api api "${API_PORT}"
  arrancar_worker worker "worker@%h"
  # /app-config es pública y ligera (openapi.json pide llave desde ADR-0042).
  LIMITE_ESPERA="${APP_READY_TIMEOUT_SECONDS}" esperar_listo "La API" curl -fsS -o /dev/null "http://127.0.0.1:${API_PORT}/api/v1/app-config"
  ok "API respondiendo en el puerto ${API_PORT}"
  # Celery escribe "ready" un poco antes de contestar pings; se espera a que
  # /health ya lo vea para no reportar un falso error recién arrancado.
  LIMITE_ESPERA="${APP_READY_TIMEOUT_SECONDS}" esperar_listo "El worker" bash -c \
    "curl -s http://127.0.0.1:${API_PORT}/api/v1/health | grep -q '\"workers\"'"
  ok "Worker respondiendo"
  arrancar_beat

  paso "nginx"
  if [[ ! -f "${ROOT_DIR}/frontend/dist/index.html" ]]; then
    aviso "No existe frontend/dist: se compila el frontend."
    (cd "${ROOT_DIR}/frontend" && npm_cmd run build >/dev/null) \
      || fallo "No se pudo compilar el frontend. ¿Corriste 'npm install' en frontend/?"
  fi
  instalar_sitio_nginx
  if como_root service nginx status >/dev/null 2>&1; then
    como_root service nginx reload >/dev/null
  else
    como_root service nginx start >/dev/null
  fi
  esperar_listo "nginx" curl -fsS -o /dev/null "http://127.0.0.1:${NGINX_PORT}/"
  ok "nginx sirviendo en ${NGINX_LISTEN:-${DEFAULT_NGINX_LISTEN}}"

  cmd_status
}

cmd_down() {
  paso "Deteniendo servicios"
  detener_proceso beat
  detener_proceso worker
  detener_proceso api
  # Restos de un relevo que se interrumpió (apagaron la VM a la mitad).
  detener_proceso worker-nuevo >/dev/null
  detener_proceso api-nuevo >/dev/null
  como_root service nginx stop >/dev/null 2>&1 || true
  ok "nginx detenido"
  como_root service redis-server stop >/dev/null 2>&1 || true
  ok "Redis detenido"
  como_root service postgresql stop >/dev/null 2>&1 || true
  ok "PostgreSQL detenido"
}

# Cambia la API y el worker por los del código actual sin cortar el servicio
# (azul/verde). Lo usa scripts/servidor/actualizar.sh en vez de reiniciar todo:
# `systemctl restart monitor-noticias` bajaba nginx, la base y Redis y dejaba
# ~1.5 min de 502 (journal del 03/12/2026 UTC).
#   1. Arranca la API nueva en el puerto libre (8000 u 8001) y un worker nuevo
#      junto al viejo, y espera a que /health de la nueva dé 200.
#   2. Reescribe el sitio de nginx con el puerto nuevo y hace reload: nginx
#      no se apaga; lo que está en curso termina con la API vieja.
#   3. Apaga la API y el worker viejos y reinicia el reloj (no atiende a nadie).
# Si la nueva no responde, la apaga y termina con error SIN tocar nginx: la
# versión anterior sigue atendiendo. PostgreSQL y Redis no se tocan.
cmd_relevo() {
  # Dentro de otro servicio de systemd (el temporizador de actualizar.sh), lo
  # que se arranque aquí muere cuando ese servicio termina: systemd mata todo
  # su grupo de procesos (pasó el 03/12/2026: 13 s de 502 tras el primer
  # relevo). Se le pide a monitor-noticias que releve él mismo (ExecReload),
  # para que la API y el worker nuevos queden dentro de su servicio.
  if grep -qE '\.service$' /proc/self/cgroup 2>/dev/null \
    && ! grep -qE '/monitor-noticias\.service$' /proc/self/cgroup; then
    if systemctl show -p ExecReload monitor-noticias 2>/dev/null | grep -q 'relevo' \
      && sudo -n -l 2>/dev/null | grep -q 'systemctl reload monitor-noticias'; then
      paso "Relevo sin corte dentro de monitor-noticias (systemctl reload)"
      exec sudo -n /usr/bin/systemctl reload monitor-noticias
    fi
    # Servidor instalado antes de este cambio: falta `make instalar-servicio`
    # (pide contraseña). Mientras, el reinicio completo de antes (con corte).
    aviso "Falta 'make instalar-servicio' para relevar sin corte: se reinicia todo el monitor."
    exec sudo -n /usr/bin/systemctl restart monitor-noticias
  fi
  cargar_env >/dev/null
  revisar_candado
  revisar_gateway
  mkdir -p "${RUN_DIR}"
  [[ -x "${UV_BIN}" ]] || fallo "No se encontró uv."
  local viejo="${API_PORT}" nuevo="${API_PORTS[0]}"
  [[ "${viejo}" != "${API_PORTS[0]}" ]] || nuevo="${API_PORTS[1]}"

  paso "Versión nueva junto a la que atiende (API en el puerto ${nuevo})"
  # Restos de un relevo anterior que no terminó.
  detener_proceso worker-nuevo >/dev/null
  detener_proceso api-nuevo >/dev/null
  if ss -ltnH "( sport = :${nuevo} )" | grep -q .; then
    fallo "El puerto ${nuevo} está ocupado por otro proceso: no se puede relevar la API."
  fi
  arrancar_api api-nuevo "${nuevo}"
  # Viejo y nuevo conviven unos segundos: cada uno con su nombre de nodo, para
  # que Celery no los confunda (DuplicateNodenameWarning).
  arrancar_worker worker-nuevo "worker-${nuevo}@%h"
  if ! intentar_hasta "${RELEVO_TIMEOUT_SECONDS}" api_sana "${nuevo}" \
    || ! intentar_hasta "${APP_READY_TIMEOUT_SECONDS}" grep -q ' ready\.' "${RUN_DIR}/worker-nuevo.log"; then
    detener_proceso worker-nuevo
    detener_proceso api-nuevo
    fallo "La versión nueva no respondió: nginx sigue con la anterior (puerto ${viejo}). Ver ${RUN_DIR}/api-nuevo.log y worker-nuevo.log"
  fi
  ok "La API nueva responde /health en el puerto ${nuevo}"

  paso "nginx pasa a la versión nueva"
  # En un subproceso: si `nginx -t` falla, fallo() solo termina el subproceso
  # y aquí se regresa el sitio al puerto viejo antes de rendirse.
  if ! (API_PORT="${nuevo}" && instalar_sitio_nginx); then
    (instalar_sitio_nginx) || true
    detener_proceso worker-nuevo
    detener_proceso api-nuevo
    fallo "La configuración nueva de nginx no pasó nginx -t: sigue la versión anterior."
  fi
  como_root service nginx reload >/dev/null
  echo "${nuevo}" > "${API_PORT_FILE}"
  API_PORT="${nuevo}"
  ok "nginx manda /api al puerto ${nuevo} (reload, sin cortar)"

  # Desde aquí la versión nueva ya atiende: un tropiezo al apagar la vieja o
  # al arrancar el reloj se avisa, pero el relevo no se da por fallido.
  paso "Se apaga la versión anterior"
  # Los procesos de nginx de antes del reload siguen con sus peticiones a la
  # API vieja; la API vieja las termina antes de salir (SIGTERM).
  sleep 1
  detener_proceso api "${API_DRAIN_SECONDS}"
  detener_proceso worker "${API_DRAIN_SECONDS}"
  local archivo
  for archivo in api.pid api.log worker.pid worker.log; do
    mv -f "${RUN_DIR}/${archivo/./-nuevo.}" "${RUN_DIR}/${archivo}"
  done
  detener_proceso beat
  (arrancar_beat) || aviso "El reloj (beat) no arrancó: revisar ${RUN_DIR}/beat.log"
  ok "Relevo listo: la API corre en el puerto ${nuevo}"
}

linea_estado() {
  local nombre="$1" vivo="$2" extra="$3"
  if [[ "${vivo}" == "si" ]]; then ok "${nombre}: corriendo ${extra}"; else aviso "${nombre}: detenido"; fi
}

cmd_status() {
  cargar_env
  mkdir -p "${RUN_DIR}"
  paso "Estado de los servicios"
  linea_estado "PostgreSQL" "$(pg_isready -q -h "${POSTGRES_HOST}" -p "${POSTGRES_PORT}" && echo si || echo no)" "(puerto ${POSTGRES_PORT})"
  linea_estado "Redis" "$(redis-cli ping >/dev/null 2>&1 && echo si || echo no)" "(puerto 6379)"
  linea_estado "API" "$(pid_vivo "${RUN_DIR}/api.pid" && echo si || echo no)" "(PID $(cat "${RUN_DIR}/api.pid" 2>/dev/null || echo -), puerto ${API_PORT})"
  linea_estado "Worker" "$(pid_vivo "${RUN_DIR}/worker.pid" && echo si || echo no)" "(PID $(cat "${RUN_DIR}/worker.pid" 2>/dev/null || echo -))"
  linea_estado "Reloj (beat)" "$(pid_vivo "${RUN_DIR}/beat.pid" && echo si || echo no)" "(PID $(cat "${RUN_DIR}/beat.pid" 2>/dev/null || echo -), ingesta cada ${INGEST_INTERVAL_MINUTES:-15} min)"
  linea_estado "nginx" "$(como_root service nginx status >/dev/null 2>&1 && echo si || echo no)" "(puerto ${NGINX_PORT})"

  paso "Puertos escuchando"
  ss -ltnH "( sport = :5432 or sport = :6379 or sport = :${API_PORTS[0]} or sport = :${API_PORTS[1]} or sport = :${NGINX_PORT} )" \
    | awk '{print "    " $4}' | sort -u

  paso "GET /api/v1/health (a través de nginx)"
  local codigo
  # Se borra la respuesta anterior: si esta petición falla, no debe mostrarse
  # un estado viejo como si fuera el actual.
  rm -f "${RUN_DIR}/health.json"
  codigo="$(curl -s -o "${RUN_DIR}/health.json" -w '%{http_code}' "http://127.0.0.1:${NGINX_PORT}/api/v1/health" || true)"
  echo "    HTTP ${codigo}"
  if [[ -s "${RUN_DIR}/health.json" ]]; then
    "${UV_BIN}" run --frozen --project "${BACKEND_DIR}" python -m json.tool --no-ensure-ascii \
      "${RUN_DIR}/health.json" | sed 's/^/    /'
  fi
}

cmd_logs() {
  mkdir -p "${RUN_DIR}"
  tail -n 30 -F "${RUN_DIR}"/api.log "${RUN_DIR}"/worker.log "${RUN_DIR}"/beat.log
}

case "${1:-}" in
  up) cmd_up ;;
  down) cmd_down ;;
  relevo) cmd_relevo ;;
  status) cmd_status ;;
  logs) cmd_logs ;;
  *) echo "Uso: $0 {up|down|status|logs|relevo}" >&2; exit 2 ;;
esac
