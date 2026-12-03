# scripts/servidor

Lo que solo se usa en el servidor (la VM de Proxmox), no en WSL. La guía completa está en [docs/migracion-proxmox.md](../../docs/migracion-proxmox.md).

| Archivo | Para qué |
|---|---|
| `monitor-noticias.service.template` | Servicio de systemd: levanta el monitor (`make up`) al encender la VM y lo baja al apagarla. `make up` deja ahí el **vigilante del relevo**, que es quien releva la API cuando lo pide `actualizar.sh` (ADR-0126). Tras cambiar la plantilla, correr `make instalar-servicio` (pide contraseña). |
| `sudoers-monitor-noticias.template` | Permisos mínimos de administrador: solo lo que necesitan `make up` y el servicio. |
| `actualizar.sh` | Baja lo nuevo de `develop`, instala, compila, migra y releva la API y el worker sin cortar (`servicios.sh relevo`: la nueva arranca en el otro puerto y nginx cambia con un reload; lo hace el vigilante, dentro de `monitor-noticias`). Si la nueva no responde, nginx sigue con la anterior y se regresa el código. No corta una corrida en marcha. |
| `monitor-noticias-actualizar.service.template` y `.timer` | Corren `actualizar.sh` cada 5 minutos. |
| `instalar_servicio.sh` | Instala el servicio y los permisos, y deja que nginx lea la carpeta. Se corre una vez con `make instalar-servicio`. |

Para ver qué actualizó y quién maneja cada proceso:

```bash
journalctl -u monitor-noticias-actualizar --since today
make status    # cada proceso dice «en monitor-noticias.service» o «en session-N.scope» (a mano)
```

Para manejarlo después:

```bash
sudo systemctl status monitor-noticias
sudo systemctl restart monitor-noticias        # reinicio completo (con corte)
bash scripts/dev/servicios.sh adoptar          # si se arrancó a mano por SSH: lo pasa al servicio sin cortar
```
