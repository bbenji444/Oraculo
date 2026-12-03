# ADR-0126: El relevo de la API en la VM lo hace un vigilante dentro del servicio, sin sudo con contraseña

- **Estado:** propuesto (03/12/2026).
- **Fase:** F12.
- **Relacionadas:** ADR-0006 (WSL sin systemd), `docs/migracion-proxmox.md` (la VM y su actualización automática).

## Contexto

El 03/12/2026 la actualización automática de la VM pasó de reiniciar todo (~1.5 min de 502 en Oráculo) a un relevo sin corte: la API nueva arranca en el otro puerto (8000/8001) y nginx cambia con un `reload` cuando `/health` ya da 200 (`servicios.sh relevo`).

Corrido a mano por SSH no tuvo errores. Corrido por el temporizador (`monitor-noticias-actualizar.service`) dejó 12.7 s de 502: al terminar ese servicio, systemd mata todos los procesos de su cgroup, y ahí habían nacido la API y el worker nuevos.

La salida que se dejó (`ExecReload` en `monitor-noticias.service` y el permiso `systemctl reload` en sudoers) necesita `make instalar-servicio`, que pide la contraseña de administrador de la VM. Claude no la tiene ni debe pedirla.

Lo que el usuario `noticias` puede hacer sin contraseña (`sudo -n -l`, 03/12/2026): `service` de PostgreSQL, Redis y nginx; escribir el sitio de nginx del monitor; `nginx -t`; y `systemctl start|stop|restart monitor-noticias`. Sin `reload`.

## Decisión

1. **`make up` deja un vigilante dentro del servicio.** En la VM (con systemd), `up` arranca un bucle de bash (`servicios.sh vigilante`) junto a la API. Como `up` lo corre `monitor-noticias.service` al encender, el vigilante vive en el cgroup de ese servicio.
2. **El temporizador le pide el relevo.** `servicios.sh relevo`, llamado desde otro servicio, deja un pedido en `~/.local/state/monitor-noticias/relevo.pedido` y espera `relevo.resultado`. El vigilante corre el relevo y lo que arranca queda dentro de `monitor-noticias`. La salida del relevo se imprime en el journal de la actualización. Después, el vigilante se vuelve a cargar a sí mismo (`exec`, mismo PID) para correr el código nuevo.
3. **Si no hay vigilante**, en este orden: `systemctl reload` (si algún día se instala); si la API se arrancó a mano por SSH, **adoptarla** sin cortar (`servicios.sh adoptar`: una marca de traspaso hace que `down` no detenga nada, `systemctl restart` arranca solo el vigilante dentro del servicio y este releva); si nada aplica, el reinicio completo de antes.
4. **Entorno limpio.** El vigilante arranca con `env -i` (HOME, PATH, LANG, USER, LOGNAME), como el temporizador, para no heredar variables que luego se quiten del `.env`.

## Alternativas consideradas

- **`make instalar-servicio` (ExecReload + sudoers).** Funciona y queda como segunda opción, pero pide contraseña: no resuelve el problema mientras Benji no esté.
- **Unidades de usuario de systemd con *linger*.** `Linger=no` en la VM, pero `loginctl enable-linger` sí estaría permitido sin contraseña (`pkcheck` de `org.freedesktop.login1.set-self-linger` dio permitido). Descartada: habría dos dueños del monitor (el servicio del sistema que arranca al encender y el systemd del usuario), sin orden garantizado al encender entre ellos (no se puede agregar `After=user@1000.service` sin root), y cambiaba cómo se manejan la API, el worker y el reloj. Sin *linger*, el systemd del usuario se apaga al cerrar la última sesión y se llevaría todo.
- **`systemd-run --user` o `--scope` desde el temporizador.** Sin *linger* tiene el mismo problema; con `--scope`, el systemd del usuario no puede mover un proceso que está en un cgroup del sistema.
- **cron del usuario (`@reboot` y cada 5 min).** Los procesos sobrevivirían (cron no limpia a sus hijos), pero el temporizador de systemd seguiría corriendo (no se puede deshabilitar sin root) y el monitor quedaría repartido entre cron y systemd.
- **Que la API o el worker de Celery hagan el relevo.** Mezcla el despliegue con la aplicación y abre una tarea que reinicia el servidor.

## Consecuencias

- Las actualizaciones del temporizador no cortan el servicio y no hace falta la contraseña.
- Hay un proceso más en la VM (un bucle con `sleep 1`). `make status` lo muestra y dice en qué unidad corre cada proceso.
- El formato del pedido (`<id>` / `<id> <código>`) lo lee un vigilante de la versión anterior: si cambia, el viejo tiene que entenderlo.
- Si el vigilante muere, la siguiente actualización cae al reinicio completo (con corte), que lo vuelve a arrancar. Queda en el journal.
- En WSL (sin systemd) no cambia nada: no hay vigilante y el relevo corre donde se pida.
