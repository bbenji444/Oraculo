# API REST del monitor de noticias (`/api/v1`)

Guía para usar la API desde la pantalla, desde el sistema mayor o desde la terminal. Todas las respuestas de ejemplo son **reales**: salen de la API local del 17/10/2026, con la búsqueda real "Extorsión · Jalisco · últimos 7 días". Las listas largas se recortaron con `…` para que se lean.

- **Documentación interactiva:** <http://localhost:8080/api/v1/docs>. Ahí se ven todas las rutas, sus parámetros y sus errores posibles, y se pueden probar.
- **Dónde correr los ejemplos:** en Ubuntu (WSL). Desde PowerShell, entra primero con `wsl`.
- **Acceso (ADR-0043):** en el servidor se entra con usuario, contraseña y código de 6 dígitos (ver «Acceso»); los sistemas, con llave `orc_live_…`. En la PC de desarrollo (`AUTH_MODE=dev`) se entra sin nada como `DEV_USER`, superusuario.

## Reglas comunes

**Errores.** Siempre tienen la misma forma, con el mensaje en español y un `code` estable para que otros sistemas reaccionen sin leer el texto:

```json
{ "error": { "code": "search_not_found", "message": "No existe esa búsqueda.", "details": { "id": "…" } } }
```

| HTTP | Cuándo | Ejemplos de `code` |
|---|---|---|
| 401 | Falta la sesión, terminó, o la contraseña, el código o la llave no sirven | `auth_required` |
| 403 | Tu rol no permite la acción (por ejemplo, un lector que edita un caso), o una petición con cookie sin `Origin` del mismo servidor | `case_forbidden`, `forbidden` |
| 404 | Lo pedido no existe (o es un caso del que no eres miembro) | `search_not_found`, `article_not_found`, `concept_not_found`, `region_not_found`, `case_not_found`, `logo_not_found` |
| 409 | Choca con algo que ya existe, con un tope, con una búsqueda que aún corre o con un caso cerrado | `credit_limit_reached`, `concept_name_taken`, `search_not_finished`, `case_closed`, `username_taken`, `access_rule` |
| 422 | Parámetros inválidos | `invalid_request`, `query_budget_exceeded`, `invalid_case` |
| 429 | Demasiados intentos fallidos de entrar desde la misma IP (espera 15 min) | `too_many_attempts` |
| 500 | Falla inesperada (el detalle queda en el registro, nunca en la respuesta) | `internal_error` |
| 503 | Falta configurar el sistema | `llm_not_configured`, `service_unavailable` |

**Paginación por cursor.** Las listas devuelven `items` y `next_cursor`. Para la siguiente página manda `?cursor=<next_cursor>`. Cuando `next_cursor` es `null`, ya no hay más. Nunca se usan números de página (CLAUDE.md §6.3).

**Fechas.** Se guardan en UTC y se entregan con su zona horaria (`-06:00` = Ciudad de México).

## Acceso

Se entra con usuario y contraseña y, si el superusuario lo prende en «Accesos», el código de 6 dígitos de Microsoft Authenticator (ADR-0043, ADR-0047). Al terminar, la API deja el **token interno** en la cookie `monitor_sesion`, que identifica a la persona en cada petición. Los roles y la seguridad por filas son de ADR-0042.

Rutas públicas (sin sesión): `GET /health`, `GET /app-config`, los pasos de `POST /auth/login…` y `POST /auth/logout`. Todas las demás, también `/docs` y `/openapi.json`, piden sesión o llave de sistema.

**Por el gateway de Oráculo** (ADR-0119, [gateway-oraculo.md](gateway-oraculo.md)): Oráculo manda la llave de la persona en `Authorization: Bearer` y agrega `X-Oraculo-User`, `X-Oraculo-User-Id` y `X-Oraculo-Module`. Esos encabezados nunca cambian quién es la persona (lo dice la llave). Sin llave válida, el 401 dice «Oráculo no mandó una llave válida para el monitor…» en lugar de pedir usuario y contraseña, y si la llave es de otra persona queda una advertencia en el log.

**Entrar, en pasos.** Cada paso responde un `ticket` (vence en 10 min) que va en el siguiente, y `next` dice qué sigue: `code`, `change_password`, `enroll` o `done`. Con el código apagado (lo normal desde ADR-0047), `POST /auth/login` ya responde `{"ticket": "", "next": "done", "me": {...}}` y deja la sesión en la cookie; solo una contraseña temporal pide antes `change_password`.

```bash
curl -s -c sesion.txt -X POST http://localhost:8080/api/v1/auth/login \
  -H 'Content-Type: application/json' -d '{"username":"benji","password":"…"}'
# {"ticket": "…", "next": "code"}
curl -s -c sesion.txt -X POST http://localhost:8080/api/v1/auth/login/code \
  -H 'Content-Type: application/json' -d '{"ticket":"…","code":"123456"}'
curl -s -b sesion.txt http://localhost:8080/api/v1/auth/me
```

| Ruta | Qué hace |
|---|---|
| `POST /auth/login` | Usuario y contraseña. 5 fallos seguidos bloquean la cuenta 15 min; 10 por IP, la IP (`429`) |
| `POST /auth/login/password` | Primer ingreso: `{"ticket", "new_password"}`; al menos 12 caracteres, con letras y números, sin el usuario |
| `POST /auth/login/enroll` | Primer ingreso: `{"ticket"}` → `{"qr_svg", "secret", "uri"}` para Microsoft Authenticator |
| `POST /auth/login/enroll/confirm` | Primer ingreso: `{"ticket", "code"}`; confirma el celular y abre la sesión |
| `POST /auth/login/code` | `{"ticket", "code"}`; abre la sesión (hasta «Salir» o 30 días). Un código no sirve dos veces; 5 errores cancelan el ingreso |
| `GET /auth/me` | Quién soy y qué pestañas puedo abrir (`sections`) |
| `POST /auth/password` | Cambiar mi contraseña: `{"current_password", "new_password"}`; cierra mis demás sesiones |
| `POST /auth/logout` | Salir |
| `POST /auth/introspect` | Para otros módulos: `{"token"}` → `{"active", "username", "display_name", "role"}`. Pide llave de sistema de un superusuario |

**Desde otro sistema (llave de API de cada persona o llave de sistema).** La llave en cada petición, sin cookie; actúa como su dueño. Guía completa: `docs/guia-integracion-api.md`.

```bash
curl -s -H 'Authorization: Bearer orc_live_…' 'http://localhost:8080/api/v1/searches?limit=1'
```

**Roles.**
- `user`: Explorar, Casos, Conceptos (solo verlos) e Historial (solo las suyas).
- `superuser`: además, Envíos, horario, Estado del sistema y Accesos; cambia conceptos y subdivisiones; ve el historial de todos con `?scope=all`.

La base aplica la separación con seguridad por filas (RLS): una búsqueda ajena responde `404`, como si no existiera.

**Administrar personas y llaves (solo superusuarios).**

| Ruta | Qué hace |
|---|---|
| `GET /access/users` | Personas: rol, si está activa, si su contraseña es temporal (`must_change_password`), si conectó su Authenticator (`totp_enrolled`), bloqueo y llaves de sistema vigentes (`active_keys`, sin contar la llave de API) |
| `POST /access/users` | Alta: `{"username": "ana.lopez", "display_name": "Ana López", "email": null, "role": "user"}` → `{"user", "temporary_password"}` (**única vez que sale**) |
| `PATCH /access/users/{id}` | Cambia `display_name`, `email` (`""` lo borra), `role` o `is_active`. Desactivar o cambiar el rol cierra sus sesiones |
| `GET /access/settings` · `PUT /access/settings` | `{"totp_required": true \| false}`: si al entrar se pide el código de 6 dígitos. Aplica desde el siguiente ingreso; queda en la bitácora (ADR-0047) |
| (ADR-0121) | Con `PASSWORD_LOGIN` apagado (el valor por defecto), `POST /auth/login…`, `POST /auth/password`, `reset-password`, `reset-totp` y `PUT /access/settings` responden `409`: solo se entra con llave |
| `POST /access/users/{id}/api-key` | Genera su **llave de API** (`201`, `{"key", "info"}`, `Cache-Control: no-store`); la anterior deja de servir al instante. **Es la única vez que sale completa**: no hay ruta para volver a leerla (ADR-0120). La persona nueva nace sin llave. En `GET /access/users` cada persona trae `api_key` enmascarada |
| `DELETE /access/users/{id}` | Borra a la persona (`204`, borrado lógico): sale de la lista, ya no entra, se revocan sus llaves, se apagan sus envíos programados (la bitácora dice cuáles en `envios_apagados`) y se cierran sus sesiones. Sus búsquedas y la bitácora se quedan y su usuario queda reservado. No te puedes borrar a ti mismo ni al último superusuario (`409`) |
| `POST /access/users/{id}/reset-password` | Contraseña temporal nueva (`{"temporary_password"}`); cierra sus sesiones |
| `POST /access/users/{id}/reset-totp` | Borra su Authenticator (`204`); escaneará un QR nuevo. Cierra sus sesiones |
| `GET /access/users/{id}/keys` | Sus llaves de sistema, sin secretos (`masked`: `orc_live_a1b2c3d4…`). No trae la llave de API, que tiene su propia ruta |
| `POST /access/users/{id}/keys` | Crea una llave de sistema: `{"label", "days"}` → `{"key", "info"}` (**única vez que sale**) |
| `DELETE /access/keys/{id}` | Revoca al instante y cierra las sesiones que entraron con ella |
| `GET /access/audit` | La **bitácora**, de lo más nuevo a lo más viejo: `{"items": [{"id", "created_at", "actor", "actor_name", "action", "entity_type", "entity_id", "details", "ip"}], "next_before"}`. Filtros: `group` (`all`, `access`, `searches`, `reports`, `cases`, `concepts`), `actor` (usuario), `limit` (1 a 200, 50 por omisión) y `before` (el `next_before` de la página anterior; `null` = ya no hay más). Las llaves vienen enmascaradas. Respuesta `no-store` |

Reglas (`409 access_rule`):
- nadie se quita su propio rol ni se desactiva;
- siempre queda un superusuario activo;
- nadie revoca su única llave vigente.

Cada persona tiene **una sola llave vigente**: crear una (`POST /access/users/{id}/keys`, `POST /access/users/{id}/api-key` o `make crear-llave`) revoca todas las anteriores y cierra sus sesiones (ADR-0124).

**Bitácora:** cada alta, cambio, restablecimiento, entrada y entrada fallida queda registrada (`user.created`, `user.updated`, `user.deleted`, `user.password_reset`, `user.password_changed`, `user.totp_enrolled`, `user.totp_reset`, `access_key.created`, `access_key.revoked`, `auth.login`, `auth.login_failed`).

## Flujo de una búsqueda

0. `GET /sources`: las fuentes para los switches (cuáles hay, cuáles cuestan, cuáles van encendidas).
1. `POST /searches/estimate`: muestra cuánto costaría. **No gasta.**
2. `POST /searches`: la lanza (`202`). **Gasta** créditos de SearchApi y tokens de la IA.
3. `GET /searches/{id}`: su avance (consúltala cada 2 s hasta que `status` sea `completed`, `partial`, `failed` o `cancelled`). Mientras corre, `POST /searches/{id}/cancel` la detiene.
4. `GET /searches/{id}/articles`: las notas, y `GET /searches/{id}/aggregates`: el mapa de calor.
5. `GET /articles/{id}`: el detalle de una nota.
6. `POST /searches/{id}/report` y `GET /searches/{id}/export`: el reporte en PDF o HTML y las notas en CSV o GeoJSON.

## Categorías de noticias

`GET /categories`. El catálogo con que la IA clasifica cada nota por delito (F12.4, ADR-0029), en su orden, con «Otros» (`is_other: true`) al final. Son también las **subdivisiones** de la FGR (ADR-0038):

- `topic_concept_id` es su tema general, el concepto con sus palabras clave para buscarla (`/concepts`); «Otros» no tiene;
- `?include_inactive=true` trae también las apagadas (`is_active: false`), para el editor.

`symbol` sigue en `null`.

```json
{
  "items": [
    { "id": 1, "name": "Narcotráfico y delitos contra la salud", "description": "Producción, transporte o venta de drogas…", "is_other": false, "color": "#2CF5A0", "symbol": null, "is_active": true, "topic_concept_id": 15 },
    { "id": 14, "name": "Otros", "description": "Cualquier tema que no encaje…", "is_other": true, "color": "#94A3B8", "symbol": null, "is_active": true, "topic_concept_id": null }
  ]
}
```

`PATCH /categories/{id}` edita una subdivisión. Lo que no se manda queda igual:

| Campo | Qué es |
|---|---|
| `name` | Nombre; su tema general toma el mismo |
| `description` | Lo que debe entender la IA por ella (máx. 400 caracteres) |
| `color` | `#RRGGBB` |
| `is_active` | Prenderla o apagarla, junto con su tema; «Otros» no se apaga |

Responde la subdivisión como quedó. Si no existe, `404 category_not_found`. Si no cumple las reglas, `422 invalid_category`, con `details.problemas`. Si otra subdivisión o concepto ya usa el nombre, `409 category_name_taken`. Cada cambio queda en la bitácora (`category.updated`). Lo editado vale para las notas que se clasifiquen después.

```bash
curl -s -X PATCH http://localhost:8080/api/v1/categories/5 -H 'Content-Type: application/json' -d '{"color":"#FF4D6D"}'
```

`POST /categories` (09/11/2026) agrega una subdivisión antes de «Otros», con su tema general: `{name, description, color, is_active, keywords, exclude_terms}`. Pide nombre, color (`#RRGGBB`) y al menos una palabra clave. Responde `201` con la subdivisión, que trae `topic_concept_id`. Errores: `422 invalid_category`/`invalid_concept` con `details.problemas`, o `409 category_name_taken`. La IA la usa con las notas que se clasifiquen después. Queda en la bitácora (`category.created`).

`DELETE /categories/{id}` borra una subdivisión. Sus notas pasan a «Otros» y su tema general se retira (borrado lógico: las búsquedas pasadas conservan su nombre). Responde `{notes_moved_to_other}`. «Otros» no se borra (`422 invalid_category`). Queda en la bitácora (`category.deleted`, con cuántas notas se movieron).

```bash
curl -s -X POST http://localhost:8080/api/v1/categories -H 'Content-Type: application/json' -d '{"name":"Feminicidio","description":"Asesinato de mujeres por razón de género","color":"#FF4D6D","keywords":["feminicidio","feminicidios"]}'
```

## Fuentes de la búsqueda (switches)

`GET /sources`. Una por fuente, en el orden de pantalla. Las que no están configuradas (`configured: false`) se muestran apagadas y no se pueden encender. `slow: true` = abre un navegador real (BrowserWork, ADR-0028): tarda más y, si pide captcha, esa fuente se omite y la búsqueda queda `partial`. BrowserWork está programado pero **oculto** desde el 25/10/2026 hasta que corrija sus links; mientras tanto no aparece aquí y pedirlo responde `422`.

```json
{
  "items": [
    { "id": "google_news_rss", "label": "Google News RSS", "paid": false, "slow": false, "configured": true, "default_on": true, "quick_default_on": true, "credits_remaining": null },
    { "id": "indice_local", "label": "Índice local (GDELT + medios)", "paid": false, "slow": false, "configured": true, "default_on": true, "quick_default_on": true, "credits_remaining": null },
    { "id": "searchapi", "label": "SearchApi (Google News)", "paid": true, "slow": false, "configured": true, "default_on": false, "quick_default_on": false, "credits_remaining": 46 },
    { "id": "searchapi_web", "label": "Google web", "paid": true, "slow": false, "configured": true, "default_on": false, "quick_default_on": true, "credits_remaining": 46 }
  ]
}
```

(Forma; el ejemplo no se ejecutó contra la cuenta real.)

`searchapi_web` (ADR-0115) es la búsqueda web normal de Google, con la misma llave y los mismos créditos que `searchapi`: trae publicaciones de Facebook, X, YouTube e Instagram y sitios que no son de noticias. Manda **una** consulta por concepto (su primera palabra clave tal cual, más el lugar si la región es un estado o municipio) y 1 página (`SEARCHAPI_WEB_MAX_PAGES`). Va encendida por defecto solo en la búsqueda rápida (`QUICK_DEFAULT_SOURCES`, `quick_default_on: true`) y **solo si hay créditos**; en la manual se enciende con su switch (`default_on: false`) y las corridas automáticas no la usan.

`quick_default_on` dice si la fuente va encendida en la búsqueda rápida mientras el analista no toque los switches; `default_on`, lo mismo para la manual. Una de pago sale en `false` en los dos si no le quedan créditos.

`credits_remaining` (solo lectura, solo en las de pago configuradas; `null` en las gratuitas) dice cuántos créditos se pueden gastar: el menor entre el saldo real de la cuenta de SearchApi (`GET https://www.searchapi.io/api/v1/me`, que no gasta créditos y se guarda 5 minutos) y lo que deja el tope mensual (`SEARCHAPI_MONTHLY_CREDIT_LIMIT`). Si el saldo no se puede leer, o `SEARCHAPI_BALANCE_CHECK=false`, solo cuenta el tope. Con 0, la fuente de pago sale con `default_on: false`.

## Estimar una búsqueda (no gasta)

`POST /searches/estimate`. El cuerpo es el mismo que el de `POST /searches`:

| Campo | Qué es |
|---|---|
| `concept_ids` | Conceptos (al menos uno, activos, sin repetir) |
| `category_ids` | Subdivisiones (opcional, ADR-0038): a los conceptos que no son tema general, como la FGR, se les exige **además** una palabra del tema de cada subdivisión («FGR · Homicidio»), en el título o el resumen de la nota; en el cuerpo no cuenta. Sin un concepto así, o con una subdivisión sin tema activo, responde `422` |
| `region_id` | Región (de `/regions`) |
| `days` | Últimos N días (1 a 90; por defecto 7). Con más de 3 días se busca igual que en la vista previa: `when:Nd` en Google News RSS y `time_period` en SearchApi (7 o 30 días). Con 1 a 3 días se busca con fechas fijas, una consulta por día (ADR-0113) |
| `date_from` y `date_to` | Rango fijo, en lugar de `days`; deben ir los dos |
| `providers` | Fuentes encendidas (`id` de `/sources`). Sin mandar, las de por defecto (`MANUAL_DEFAULT_SOURCES`). Una lista vacía o una fuente sin configurar responde `422` (F12.2, ADR-0027) |

```bash
curl -s -X POST http://localhost:8080/api/v1/searches/estimate -H 'Content-Type: application/json' -d '{"concept_ids":[3],"region_id":272,"days":7}'
```

```json
{
  "concepts": [{ "id": 3, "name": "Extorsión", "subdivision_ids": [] }],
  "region_id": 272,
  "region": "México › Jalisco",
  "date_from": "2026-10-10",
  "date_to": "2026-10-17",
  "queries": [
    {
      "provider": "searchapi",
      "provider_label": "SearchApi (Google News)",
      "text": "(extorsión OR extorsionador OR \"cobro de piso\" OR \"derecho de piso\" OR \"extorsión telefónica\" OR montadeudas) Jalisco -simulacro",
      "keywords": ["extorsión", "extorsionador", "…"],
      "filters": { "country": "México", "language": "español", "period": "últimos 7 días" },
      "estimated_credits": 1
    },
    { "provider": "indice_local", "provider_label": "Índice local (GDELT + medios)", "…": "…", "estimated_credits": 0 }
  ],
  "credits": 1,
  "credits_month": 2,
  "credits_limit": 100,
  "over_limit": false,
  "llm": { "provider": "openai", "model": "gpt-6-luna", "configured": true, "max_articles": 150, "max_cost_usd": 0.0525 },
  "providers": ["searchapi", "indice_local"]
}
```

`providers` dice con qué fuentes se buscaría; `GET /searches/{id}` y el historial devuelven el mismo campo con las fuentes con que se hizo (vacío en las búsquedas de antes de F12.2, que usaron todas).

`GET /searches/{id}` y el historial traen además `trigger`, que es `manual` (la pidió una persona) o `automatic` (la lanzó el monitor FGR, ADR-0031), y `scheduled_for`, la hora programada de una corrida automática, en UTC. El historial de cada persona incluye sus búsquedas y **todas** las corridas automáticas.

`max_cost_usd` es el máximo: las notas ya procesadas en búsquedas anteriores no se vuelven a pagar.

## Lanzar una búsqueda (gasta)

`POST /searches` con el mismo cuerpo. Responde `202` y la manda al worker.

```bash
curl -s -X POST http://localhost:8080/api/v1/searches -H 'Content-Type: application/json' -d '{"concept_ids":[3],"region_id":272,"days":7}'
```

Respuesta (forma; este ejemplo no se ejecutó para no gastar):

```json
{ "search_id": "…", "status": "pending", "estimate": { "…": "lo mismo que /estimate" } }
```

Antes de crear nada revisa que se pueda correr. Si algo falla, **no se crea la búsqueda ni se gasta**:

- `409 credit_limit_reached`: pasaría el tope mensual de créditos, o la cuenta de SearchApi no tiene saldo para las consultas de pago (el mensaje dice «no tiene saldo» y `details.saldo_de_la_cuenta` trae el saldo). La estimación lo marca con `over_limit: true`;
- `503 llm_not_configured`: falta la llave de la IA en `.env`;
- `422`: los datos no son válidos. Ejemplo real, con solo una de las dos fechas:

```bash
curl -s -X POST http://localhost:8080/api/v1/searches -H 'Content-Type: application/json' -d '{"concept_ids":[3],"region_id":272,"date_from":"2026-10-01"}'
```

```json
{ "error": { "code": "invalid_request", "message": "Para un rango fijo manda date_from y date_to.", "details": {} } }
```

## Búsqueda rápida (gasta, ADR-0110)

`POST /searches/quick`: como el buscador de Google, sin concepto guardado. En lugar de `concept_ids` lleva `text`, lo que se busca en palabras del analista. Lo demás es igual (`region_id`, `days` o fechas, `providers`).

```bash
curl -s -X POST http://localhost:8080/api/v1/searches/quick -H 'Content-Type: application/json' -d '{"text":"robo de autos con violencia en Jalisco","region_id":15,"days":7}'
```

Se busca **lo que escribió el analista, tal cual** (ADR-0113). Al texto solo se le quitan el lugar que se buscará («en Jalisco»), «en todo el mundo», las frases de tiempo («en los últimos 7 días») y las comillas u operadores. Se respetan las mayúsculas, los acentos y el orden. Eso es el «literal».

- El literal es el nombre del concepto oculto y su primera palabra clave. «Hacker Eternal» se busca como «Hacker Eternal».
- La IA propone frases extra (~0.0001 USD, prompt `terms_v5`), que van después del literal, sin repetir y hasta 12 en total. La IA no le pone nombre a la búsqueda rápida.
- Si el texto nombra a alguien o algo (un grupo, una marca, unas siglas), la IA lo marca en `entities`. El código solo acepta los que están escritos igual en el texto y tira las frases de la IA que no los llevan. Un lugar no cuenta («Jalisco», «CDMX» o cualquier nombre o alias del lugar resuelto): ya va en la región.
- Esos nombres quedan en `concept.required_terms`, de solo lectura. Antes de la IA, una nota que no los nombra en el título o el fragmento solo sigue si la trajo un buscador de texto completo (Google News, SearchApi o un resultado orgánico de Google web) con una consulta que los llevaba; entonces va «por confirmar» y la IA solo la acepta si coincide con lo que dicen de ese nombre las demás notas de la búsqueda. Las demás se quedan fuera sin pagar a la IA (ADR-0114).
- `text` lleva al menos 2 letras o números: basta un nombre («Pemex», «LockBit», «IA»). El literal puede tener hasta 32 palabras (el tope de Google), siempre que quepa con el lugar, las exclusiones y las fechas en la consulta de cada fuente; si no, se buscan solo las frases de la IA.
- Si no queda nada que buscar, responde `422`.

Luego se lanza la búsqueda con los mismos topes de `POST /searches`. La IA también dice qué lugar nombra el texto: si está en el catálogo con ese nombre exacto, se busca ahí en vez de en `region_id` (con nombres repetidos gana el del estado que dio la IA). Responde `202` con lo mismo que `POST /searches`, más:

- `concept`, con `is_quick: true` y `required_terms`;
- `suggestion_cost_usd`;
- `place_region`: `{id, level, code, name}` del lugar del texto, o `null` si se buscó en `region_id`;
- `notice`.

Sin `providers`, la búsqueda rápida usa `QUICK_DEFAULT_SOURCES` (Google News RSS, índice local y Google web, ADR-0115). Si Google web no alcanza los créditos del mes (`SEARCHAPI_MONTHLY_CREDIT_LIMIT`, que es de toda la cuenta de SearchApi) o el saldo real de la cuenta, **no** responde `409`: se lanza sin Google web y `notice` dice «Sin créditos de Google web: se buscó en noticias». `notice` es `null` cuando no hubo que quitar nada.

Si SearchApi responde sin saldo (402 o 429, `# VERIFICAR`) o rechaza la llave (401/403) **a media búsqueda**, no se reintenta y la búsqueda sigue con las demás fuentes. Si alguna respondió, **no** queda `partial` por eso: `progress.notice` dice «Google web no pudo buscar: sin créditos de SearchApi» (o «…: SearchApi rechazó la llave»). Vale igual para las búsquedas manuales. `provider_queries` guarda el error real.

El concepto oculto no sale en `GET /concepts`. `POST /concepts/{id}/keep` lo vuelve normal. Si ya hay otro con ese nombre responde `409`: cámbialo antes con `PATCH /concepts/{id}`.

## Estado y avance de una búsqueda

`GET /searches/{id}`. Mientras corre, `progress.stage` dice en qué etapa va (`query`, `dedupe`, `extract`, `enrich`, `geocode`, `filter`, `close`) y los conteos crecen.

```bash
curl -s http://localhost:8080/api/v1/searches/b01afb0d-e78b-4257-8a14-5d2e98082d83
```

```json
{
  "search_id": "b01afb0d-e78b-4257-8a14-5d2e98082d83",
  "status": "completed",
  "region_id": 272,
  "region_code": "14",
  "region_name": "Jalisco",
  "date_from": "2026-10-10",
  "date_to": "2026-10-17",
  "concepts": [{ "id": 3, "name": "Extorsión", "subdivision_ids": [] }],
  "progress": {
    "stage": "close",
    "articles": 18, "reused": 0, "enriched": 18, "fallback": 5, "skipped_by_cap": 0,
    "in_region": 9, "out_of_region": 7, "unlocated": 2,
    "stages": { "query": { "total": 2, "failed": 0 }, "enrich": { "total": 18, "failed": 0 }, "…": "…" }
  },
  "queries_planned": 2,
  "credits_estimated": 1,
  "credits_used": 1,
  "llm_tokens_in": 52094,
  "llm_tokens_out": 15516,
  "llm_cost_usd": 0.0129,
  "results_count": 18,
  "error_summary": null,
  "created_at": "2026-10-17T09:00:48.189169-06:00",
  "started_at": "2026-10-17T09:00:48.369499-06:00",
  "finished_at": "2026-10-17T09:01:49.588868-06:00"
}
```

`progress.notice` (texto, opcional; ADR-0115) aparece cuando Google web no pudo buscar porque la cuenta de SearchApi no tiene saldo o rechazó la llave: «Google web no pudo buscar: sin créditos de SearchApi». Está durante la búsqueda (desde que terminan las consultas) y después. Sin aviso, el campo no viene.

`fallback` cuenta las notas que se procesaron solo con título y fragmento, porque el medio no dejó leer el texto. `llm_cost_usd` incluye lo gastado al reprocesar con `make reubicar --con-ia`.

En las búsquedas con un concepto «como en Google» o una búsqueda rápida, `progress` trae además (ADR-0114):

- `off_core`: notas distintas que se tiraron **antes de la IA** porque no hablan de lo pedido (no nombran la entidad obligatoria y no llegaron por un buscador de texto completo con ella, o no tienen ninguna palabra del tema). No se guardan ni se pagan. Una nota que también trajo un concepto exacto de la misma búsqueda se queda y no cuenta.
- `off_core_samples`: hasta 5 títulos de esas notas, para revisar a ojo qué se tiró.

Los conceptos exactos y el monitor FGR no llevan estos campos. `make revisar-relevancia ARGS="--busqueda <id>"` los muestra junto con la banda de cada nota, sin escribir nada.

## Historial

`GET /searches?limit=20&cursor=…`: las búsquedas de la persona, de la más reciente a la más vieja (ADR-0042).

- **Usuario normal:** solo las suyas.
- **Superusuario:** las suyas y las corridas automáticas; con `scope=all`, las de todos. Cada una trae `user_id` (quién la lanzó).

```bash
curl -s 'http://localhost:8080/api/v1/searches?limit=1'
```

```json
{ "items": [{ "search_id": "b01afb0d-…", "status": "completed", "…": "igual que GET /searches/{id}" }], "next_cursor": null }
```

**Quitar del historial (27/10/2026).** `DELETE /searches/{id}` responde `204` y es reversible: `POST /searches/{id}/restore` la devuelve, también con `204`.

- **Quién:** quien la lanzó. Las corridas automáticas las puede quitar un superusuario. La búsqueda de otra persona no se ve: responde `404`.
- **Después:** una búsqueda eliminada ya no sale en el historial y `GET /searches/{id}` responde `404`. Sus notas siguen en el índice y en los casos donde se agregaron.
- **Bitácora:** `search.deleted` y `search.restored`.

**Cancelar una búsqueda que corre (19/11/2026, ADR-0118).** `POST /searches/{id}/cancel` responde `204` y la pasa a `cancelled` en el momento.

- **Quién:** quien la lanzó, y solo búsquedas manuales. Una corrida automática, o la de otra persona que un superusuario alcanza a ver, responde `403` (`search_forbidden`). La de otra persona que no se ve responde `404`.
- **Si ya terminó:** `409` (`search_already_finished`).
- **Después:** el worker la revisa entre etapas y antes de cada nota de la IA, se detiene y guarda lo que alcanzó a gastar (`credits_used`, tokens y costo); al hacerlo pone `finished_at`. Mientras `finished_at` siga vacío, lo gastado todavía no está: sigue consultando `GET /searches/{id}`. `results_count` queda en 0 y no se liga ninguna nota: lo que la IA ya leyó se guarda en el índice y la siguiente búsqueda lo reutiliza sin pagar otra vez. Si se cancela cuando ya está cerrando, queda `cancelled` con las notas que encontró. Una consulta que ya salió al proveedor se cobra igual. `error_summary` dice «Cancelada por quien la lanzó.».
- **Bitácora:** `search.cancelled` (quién y desde dónde) y, al detenerse el worker, `search.finished` con `estado: cancelled` y lo gastado.

## Notas de una búsqueda

`GET /searches/{id}/articles`. Van de la más reciente a la más vieja (las que no tienen fecha, al final).

| Parámetro | Qué hace |
|---|---|
| `relevant` | `true` (por defecto): solo las relevantes para algún concepto; `all`: todas |
| `in_region` | `true`: dentro de la región; `false`: fuera; `none`: sin ubicación; `all`: todas. **Sin valor: dentro y sin ubicación**; las de fuera no cuentan (ADR-0041) |
| `precision` | `country`, `state`, `municipality`, `locality` o `unknown` (sin ubicación); se puede repetir |
| `concept_id` | Solo las de ese concepto |
| `limit` y `cursor` | Página (1 a 200, por defecto 50) |

```bash
curl -s 'http://localhost:8080/api/v1/searches/b01afb0d-e78b-4257-8a14-5d2e98082d83/articles?limit=1'
```

```json
{
  "items": [
    {
      "article_id": 11,
      "title": "Morelos en llamas y Sheinbaum pide \"un mes para consulta\", escribe Salvador García Soto",
      "source_name": null,
      "source_domain": "eluniversal.com.mx",
      "url": "https://eluniversal.com.mx/opinion/salvador-garcia-soto/morelos-en-llamas-y-sheinbaum-pide-un-mes-para-consulta",
      "published_at": "2026-10-17T06:32:00-06:00",
      "summary": "La columna describe una crisis de inseguridad en Morelos y cuestiona la respuesta de los gobiernos estatal y federal. Señala aumentos en las denuncias por extorsión, además de homicidios, secuestros y robos, y menciona municipios con altos índices de violencia.",
      "event_type": "extorsión",
      "event_date": null,
      "extraction_status": "ok",
      "enrichment_status": "ok",
      "concepts": [
        {
          "concept_id": 3,
          "name": "Extorsión",
          "is_relevant": true,
          "relevance_score": 1.0,
          "relevance_reason": "La nota aborda el aumento de las denuncias por extorsión en Morelos y menciona expresamente el cobro de piso como práctica criminal.",
          "relevance_band": "relevant"
        }
      ],
      "primary_location": {
        "mention": "Morelos",
        "role": "event",
        "precision": "state",
        "confidence": 0.95,
        "is_primary": true,
        "region_id": 275,
        "region_code": "17",
        "place": "Morelos",
        "lon": -99.10181651110256,
        "lat": 18.732125509858896
      },
      "in_region": false,
      "providers": ["indice_local"],
      "platform": "news",
      "story_id": null,
      "category": { "id": 11, "name": "Extorsión", "color": null, "symbol": null },
      "category_raw": "cobro de piso",
      "authority": "estatal"
    }
  ],
  "next_cursor": "WyJ0IiwgIjIwMjYtMTAtMTdUMDY6MzI6MDAtMDY6MDAiLCAiMTEiXQ"
}
```

`concepts[].relevance_band` (ADR-0114) es la **banda** del juicio. Se calcula al leer, con la relevancia final (ya con la regla «FGR federal» y el umbral de 0.6), el puntaje y el modo del concepto; no se guarda. En los conceptos «como en Google» y la búsqueda rápida:

| Valor | Qué es | Cuándo |
|---|---|---|
| `relevant` | Relevante | `is_relevant` y `relevance_score` ≥ 0.8 |
| `unconfirmed` | Relevante «por confirmar»: muy probable, falta leer la nota completa | `is_relevant` y 0.6 a 0.79 |
| `related` | No relevante, pero del mismo tema («cercana»): otra entidad, una alerta genérica, lo nombra de pasada | no relevante y ≥ 0.3 |
| `unrelated` | No tiene nada que ver («ajena») | no relevante y < 0.3 |

Ahí la IA puntúa con estas bandas (`enrich_v6`). Una nota que llegó por un buscador de texto completo con la entidad pedida, pero cuyo título no la nombra, sale `unconfirmed` (0.65 a 0.75) solo si el título coincide con lo que dicen de la entidad las otras notas de la búsqueda; si no, sale `related` (0.35 a 0.5). Su `relevance_reason` lo dice.

En los conceptos exactos (el monitor FGR, los temas) la IA no usa esas bandas: un relevante es `relevant` y un no relevante es `related`, aunque tenga 0. Nunca salen `unconfirmed` ni `unrelated`. Una nota que la regla «FGR federal» deja fuera con 0.9 sale `related`.

`category` (F12.4, ADR-0029) es el **delito** del que trata la nota, de las categorías de `GET /categories`; `null` si todavía no se clasifica. `category_raw` es la etiqueta libre que propuso la IA. No confundir con `event_type`, que es lo que hizo la autoridad (detención, cateo).

`authority` (F12.5, ADR-0030) es **quién actúa** en el hecho según la IA: `fgr` (la FGR federal), `fgr_mencion` (la FGR solo se nombra), `estatal` (una fiscalía estatal), `otra` u `sin_dato`; `null` si todavía no se clasifica. En los conceptos con la regla «FGR federal» (el concepto «Fiscalia General de la Republica»), `concepts[].is_relevant` ya lo toma en cuenta: una nota `fgr_mencion`, `estatal` u `otra` sale no relevante, con una razón fija en `relevance_reason`. El filtro de relevantes, la vista previa, el CSV y el PDF usan la misma regla.

`platform` (ADR-0115) dice **dónde se publicó** la nota: `news` (un medio de noticias), `facebook`, `x`, `youtube`, `instagram`, `tiktok`, `reddit`, `telegram` o `web` (otros sitios). Se calcula al leer con el dominio del medio, el link y quién la encontró: un dominio de red social gana; si no, es `news` si la encontró una fuente de noticias (Google News, Google News RSS, GDELT o el índice local), y `web` si solo la trajo Google web (también una noticia destacada que no trajo nadie más). `source_name` es el medio limpio («Milenio»), sin marcas. Las publicaciones de redes no se descargan: su resumen sale del título y el fragmento (`extraction_status: fallback`).

`story_id` (F12.1c, ADR-0026) agrupa las notas del **mismo hecho** publicadas por varios medios: es el id de la primera nota de la historia y es igual en todas sus notas. `null` = la nota está sola. El monitor junta en una tarjeta las notas visibles con el mismo `story_id` («▸ +N medios»).

- `summary` lo escribe la IA: nunca se entrega el texto del artículo (CLAUDE.md §8). Para leerlo completo está `url`.
- El punto (`lon` y `lat`) sale del catálogo INEGI, nunca de la IA.
- `primary_location` en `null` significa "sin ubicación": no se pinta en el mapa.

Solo las de fuera de la región:

```bash
curl -s 'http://localhost:8080/api/v1/searches/b01afb0d-e78b-4257-8a14-5d2e98082d83/articles?in_region=false'
```

Ejemplo de error real, con una precisión que no existe:

```bash
curl -s 'http://localhost:8080/api/v1/searches/b01afb0d-e78b-4257-8a14-5d2e98082d83/articles?precision=colonia'
```

```json
{ "error": { "code": "invalid_request", "message": "Precisión desconocida: colonia.", "details": { "validas": ["country", "locality", "municipality", "state", "unknown"] } } }
```

## Mapa de calor

`GET /searches/{id}/aggregates?level=state|municipality|locality|country`. Cada nota cuenta una vez, en su ubicación principal. Acepta `relevant` igual que la lista de notas. `locality` solo cuenta las notas ubicadas en una localidad (lo usan los reportes de un municipio).

```bash
curl -s 'http://localhost:8080/api/v1/searches/b01afb0d-e78b-4257-8a14-5d2e98082d83/aggregates?level=state'
```

```json
{
  "level": "state",
  "items": [
    { "region_id": 272, "code": "14", "name": "Jalisco", "count": 7, "lon": -103.21734934861192, "lat": 20.838057309584556 },
    { "region_id": 278, "code": "20", "name": "Oaxaca", "count": 3, "lon": -96.28342500924623, "lat": 17.16368662531788 },
    "…"
  ],
  "coarser": 0,
  "abroad": 0,
  "unlocated": 2,
  "total": 14,
  "by_category": [
    { "category": { "id": 6, "name": "Armas y explosivos", "color": null, "symbol": null }, "count": 5 },
    { "category": null, "count": 2 }
  ]
}
```

`by_category` cuenta las mismas notas por categoría (F12.4), de la que más tiene a la que menos; `category: null` = notas todavía sin clasificar.

Por municipio (`level=municipality`), la nota de Morelos, que solo tiene estado, **no se reparte entre municipios**: se cuenta en `coarser`.

```json
{
  "level": "municipality",
  "items": [
    { "region_id": 1084, "code": "14039", "name": "Guadalajara", "count": 6, "lon": -103.33579447868962, "lat": 20.678216723435334 },
    { "region_id": 1177, "code": "20043", "name": "Heroica Ciudad de Juchitán de Zaragoza", "count": 3, "lon": -94.91189382153306, "lat": 16.413312053982743 },
    "…"
  ],
  "coarser": 1,
  "abroad": 0,
  "unlocated": 2,
  "total": 14
}
```

`abroad` cuenta las notas de otro país; aparecen con `level=country`.

## Detalle de una nota

`GET /articles/{id}`: lo mismo que en la lista, más todas sus menciones de lugar, el modelo de IA y la versión del prompt.

```bash
curl -s http://localhost:8080/api/v1/articles/11
```

```json
{
  "article_id": 11,
  "title": "Morelos en llamas y Sheinbaum pide \"un mes para consulta\", escribe Salvador García Soto",
  "…": "igual que en la lista",
  "locations": [
    { "mention": "Morelos", "role": "event", "precision": "state", "confidence": 0.95, "is_primary": true, "region_code": "17", "place": "Morelos", "…": "…" },
    { "mention": "Cuernavaca", "role": "mentioned", "precision": "municipality", "confidence": 0.95, "is_primary": false, "region_code": "17007", "place": "Municipio Cuernavaca", "…": "…" },
    "…"
  ],
  "first_seen_at": "2026-10-17T09:00:50.610884-06:00",
  "llm_model": "gpt-6-luna",
  "prompt_version": "enrich_v2"
}
```

`role` es `event` donde pasó el hecho y `mentioned` cuando el lugar solo se nombra.

Una búsqueda o nota que no existe responde `404`:

```bash
curl -s http://localhost:8080/api/v1/searches/00000000-0000-0000-0000-000000000000
```

```json
{ "error": { "code": "search_not_found", "message": "No existe esa búsqueda.", "details": { "id": "00000000-0000-0000-0000-000000000000" } } }
```

## Logo de un medio (ADR-0128)

`GET /logos/{domain}`: el ícono (favicon) del medio de una nota, para ponerlo en un `<img src>` junto a ella. `domain` es el `source_domain` de la nota; acepta `www.` y mayúsculas. Pide sesión como el resto de la API; basta un usuario normal.

| Respuesta | Cuándo | Encabezados |
|---|---|---|
| `200` con la imagen | El medio tiene un ícono que sirve. El tipo (`image/png`, `image/x-icon`, `image/jpeg`, `image/gif` o `image/webp`) sale de los bytes, no de lo que diga el sitio. **Nunca SVG** | `Cache-Control: private, max-age=604800`, `X-Content-Type-Options: nosniff` |
| `404` `logo_not_found` | Dominio inválido (IP, puerto, `localhost`, `.local`…) o medio sin ícono que sirva; la pantalla pinta la inicial | `Cache-Control: private, max-age=86400`, `X-Content-Type-Options: nosniff` |

El servidor busca el ícono **en el sitio del propio medio**, nunca en Google ni en DuckDuckGo:

- baja la portada y lee sus `<link rel="icon">` y `apple-touch-icon`, el más nítido primero;
- si ninguno sirve, prueba `/favicon.ico`;
- solo acepta imágenes de hasta 200 KB y nunca pide direcciones de la red interna.

Lo encontrado se guarda en Redis 30 días y «no tiene» 24 h (`logo:v1:<dominio>`), así que cada medio se le pide a su sitio muy pocas veces. Si el sitio está caído o tarda más de 10 s, responde `404`, nunca `500`.

```bash
curl -s -o logo.png -D - http://localhost:8080/api/v1/logos/www.eluniversal.com.mx
```

```
HTTP/1.1 200 OK
content-type: image/png
cache-control: private, max-age=604800
x-content-type-options: nosniff
```

(Forma; el ejemplo no se ejecutó contra el sitio real.)

```json
{ "error": { "code": "logo_not_found", "message": "Este medio no tiene un logo que se pueda mostrar.", "details": { "domain": "localhost" } } }
```

## Reporte y datos de una búsqueda

Solo para búsquedas terminadas (`completed`, `partial` o `failed`). Si la búsqueda todavía corre, las dos rutas responden `409` con `code` `search_not_finished`. Cada reporte o exportación queda en la bitácora como `report.generated` (ADR-0018).

**Reporte.** `POST /searches/{id}/report?format=pdf|html`. Lleva:
- portada;
- resumen ejecutivo escrito por la IA a partir de los resúmenes de las notas;
- mapa con las subregiones coloreadas;
- conteo por subregión;
- notas relevantes con su resumen, lugar y link;
- proveedores y créditos.

La **primera vez** le pide el resumen ejecutivo a la IA (en este ejemplo: 1,880 tokens de entrada, 175 de salida, **0.0003 USD**, 0 créditos de SearchApi). Las siguientes lo reutilizan.

```bash
curl -s -X POST -D - -o reporte.pdf \
  'http://localhost:8080/api/v1/searches/b01afb0d-e78b-4257-8a14-5d2e98082d83/report?format=pdf'
```

```text
HTTP/1.1 200 OK
Content-Type: application/pdf
content-disposition: attachment; filename="reporte-extorsion-jalisco-2026-10-17.pdf"
```

Resultado: 5 páginas A4, 79 KB, en 5.7 s la primera vez (con la IA) y 4.4 s las siguientes. Con `format=html` devuelve la misma página para verla o imprimirla desde el navegador (0.8 s).

**Datos.** `GET /searches/{id}/export?format=csv|geojson`, con las notas relevantes. Nunca el texto completo (§8). No gasta nada.

```bash
curl -s -D - -o notas.csv \
  'http://localhost:8080/api/v1/searches/b01afb0d-e78b-4257-8a14-5d2e98082d83/export?format=csv'
```

```text
HTTP/1.1 200 OK
content-type: text/csv; charset=utf-8
content-disposition: attachment; filename="reporte-extorsion-jalisco-2026-10-17.csv"
```

```text
titulo,medio,plataforma,publicada,lugar,precision,dentro_de_la_region,latitud,longitud,conceptos,resumen,link
"Morelos en llamas y Sheinbaum pide ""un mes para consulta"", escribe Salvador García Soto",eluniversal.com.mx,Noticias,17/10/2026 06:32,Municipio Cuernavaca,Municipio,no,18.9331479002984,-99.25995256354925,…
```

- **CSV:** va en UTF-8 con BOM, para que Excel muestre la Ñ al abrirlo con doble clic. `plataforma` es `platform` en español (Noticias, Facebook, X, YouTube, Instagram, TikTok, Reddit, Telegram u Otros sitios). Las fechas van en hora de la Ciudad de México. Si un título empieza con `=`, `+`, `-` o `@`, se le antepone un apóstrofo para que Excel no lo tome por fórmula.
- **GeoJSON** (`application/geo+json`): un punto por nota ubicada, con las coordenadas en orden `[longitud, latitud]`. En el ejemplo son 12 puntos: las 14 notas menos las 2 sin ubicación. El objeto `busqueda` dice la región, los conceptos y el periodo.

## Casos de investigación

Un caso agrupa las noticias de una investigación (Fase 9). Reglas que aplican a todas las rutas:

- **Acceso por caso.** Cada persona ve solo los casos de los que es miembro (`case_members`). Quien crea un caso queda como dueño (`owner`). Un caso ajeno responde `404` `case_not_found`, igual que uno que no existe, para no revelar que existe.
- **Roles:**
  - `owner` y `editor` cambian el caso;
  - `viewer` solo lo consulta; si intenta cambiarlo, recibe `403` `case_forbidden`.
- **Casos cerrados o archivados:** solo cambian de estado (reabrir, o archivar uno cerrado). Cualquier otro cambio responde `409` `case_closed`.
- **Bitácora.** Todo queda registrado: crear (`case.created`), editar (`case.updated`), cerrar, archivar o reabrir (`case.closed`, `case.archived`, `case.reopened`) y **abrir** el caso (`case.viewed`). La vista se registra una vez por persona cada 5 minutos, para que las recargas de la pantalla no llenen la bitácora.

**Crear.** `POST /cases` con `name` (de 1 a 120 caracteres), `description` (hasta 2,000) y `sensitivity` (`normal`, `restricted` o `confidential`). Ejemplo real del 21/10/2026:

```bash
curl -s -X POST http://localhost:8080/api/v1/cases -H 'Content-Type: application/json'   -d '{"name": "Homicidio estilista Polanco", "description": "Asesinato del estilista conocido como Micky Hair en Polanco (septiembre de 2025) y su seguimiento.", "sensitivity": "restricted"}'
```

```json
{
  "id": "2d6f9438-886a-444f-84e9-d47a146903c4",
  "name": "Homicidio estilista Polanco",
  "description": "Asesinato del estilista conocido como Micky Hair en Polanco (septiembre de 2025) y su seguimiento.",
  "status": "open", "status_label": "abierto",
  "sensitivity": "restricted", "sensitivity_label": "reservado",
  "created_by": "desarrollo", "closed_at": null,
  "created_at": "2026-10-21T10:40:42.530224-06:00", "updated_at": "2026-10-21T10:40:42.530224-06:00",
  "article_count": 0, "role": "owner", "has_article": null
}
```

Con datos inválidos responde `422` `invalid_case`, con un problema por campo en `details.problemas`, como los conceptos.

**Listar.** `GET /cases` devuelve mis casos, del cambio más reciente al más viejo, con cursor.
- Sin filtro trae abiertos y cerrados; `?status=archived` trae los archivados.
- Con `?contains_article=<id de nota>`, cada caso dice en `has_article` si ya tiene esa nota. Lo usa el botón "Agregar al caso".

**Abrir.** `GET /cases/{id}` devuelve el caso con el rol de quien lo pide y registra `case.viewed`.

```json
{ "error": { "code": "case_not_found", "message": "No existe el caso o no tienes acceso.", "details": { "id": "00000000-0000-0000-0000-000000000000" } } }
```

**Eliminar (27/10/2026).** `DELETE /cases/{id}` responde `204` y es reversible: `POST /cases/{id}/restore` devuelve el caso tal como estaba (`200`, igual que `GET /cases/{id}`).

- **Quién:** solo el dueño. Cualquier otro rol recibe `403` `case_forbidden`.
- **Después:** un caso eliminado no existe para nadie (lista, detalle, muro y «Mis casos» en el globo responden como si no existiera). Sus notas siguen en el sistema.
- **Bitácora:** `case.deleted` y `case.restored`.

**Editar.** `PATCH /cases/{id}` cambia solo los campos enviados. Con `status`:
- `closed` cierra el caso y guarda `closed_at`;
- `archived` lo archiva;
- `open` lo reabre y borra `closed_at`.

Una petición sin cambios no escribe nada.

**Noticias del caso.** Agregarlas o quitarlas exige rol `owner` o `editor` y el caso abierto. Cada cambio queda en la bitácora (`case.article_added`, `case.article_removed`) y sube el caso en la lista.

- `POST /cases/{id}/articles` con `{"article_id": 67}` agrega la nota. Si ya estaba, responde `"added": false` y no repite la bitácora; así un doble clic no duplica nada. Una nota inexistente responde `404` `article_not_found`.
- `DELETE /cases/{id}/articles/{article_id}` la quita del caso (`204`). La noticia sigue en el sistema.
- `GET /cases/{id}/articles` lista las notas con el mismo formato de "Notas de una búsqueda", de la más reciente a la más vieja y con cursor. `in_region` va vacío: un caso no tiene región buscada.

Ejemplo real: la primera nota de la historia H9.1 agregada dos veces.

```bash
curl -s -X POST http://localhost:8080/api/v1/cases/2d6f9438-886a-444f-84e9-d47a146903c4/articles \
  -H 'Content-Type: application/json' -d '{"article_id": 67}'
```

```json
{ "article_id": 67, "added": true }
```

La segunda vez responde `{ "article_id": 67, "added": false }`. La lista del caso, recortada:

```json
{ "items": [ { "article_id": 67, "title": "Micky Hair: Qué se sabe del asesinato de estilista de Micky Hair Salon- Grupo Milenio", "published_at": "2026-10-17T20:46:00-06:00", "primary_location": { "place": "Polanco, Alcaldía Miguel Hidalgo", "precision": "locality", … }, "in_region": null, … } ], "next_cursor": null }
```

**Miembros.** Hasta la Fase 8 no hay usuarios reales: el usuario es un texto, como `created_by`, y no hay pantalla para esto.
- `GET /cases/{id}/members` lista quién tiene acceso, el dueño primero. Cualquier miembro lo puede ver.
- `POST /cases/{id}/members` con `{"user_id": "analista-2", "role": "viewer"}` da acceso o cambia el rol. Solo lo hace el dueño (`403` si no), y responde `"changed": false` si ya tenía ese rol.
- `DELETE /cases/{id}/members/{user_id}` quita el acceso: el caso deja de existir para esa persona.

El caso tiene **un solo dueño**: pedir un segundo dueño, cambiarle el rol o quitarlo responde `409` `case_owner_required`. En la bitácora queda `case.member_added` o `case.member_removed`.

## Entidades de un caso (Fase 9.4)

La IA propone las entidades de cada nota que entra a un caso (ADR-0103). Todo nace sugerido; una persona confirma o descarta.

| Método | Ruta | Qué hace |
|---|---|---|
| GET | `/cases/{id}/entities?status=suggested` | Entidades en ese estado (`suggested`, `confirmed`, `discarded`), las de más menciones primero. Cada una trae su estatus legal (y el sugerido), sus alias, su región y sus menciones con la cita (`evidence_span`) y la nota. Incluye `counts` por estado y `analysis`: notas pendientes, en cola, leídas, fallidas, costo gastado y costo estimado de lo pendiente. Cualquier miembro. |
| POST | `/cases/{id}/extract` | «Analizar con IA»: encola las notas pendientes o fallidas. Responde `{queued, estimated_cost_usd}`. Gasta tokens. Editor o dueño, caso abierto. |
| POST | `/entities/{id}/confirm` | Cuerpo `{case_id, legal_status}`. En personas, `legal_status` es obligatorio: `mentioned`, `alleged`, `detained`, `charged`, `victim`, `witness` u `official`; nunca "culpable" (422 `invalid_entity_review`). Firma quién y cuándo y va a la bitácora (`entity.confirmed`). |
| POST | `/entities/{id}/discard` | Cuerpo `{case_id}`. Deja de proponerse sin borrarse (`entity.discarded`). |
| POST | `/cases/{id}/entities/review` | Revisar en bloque (F12, ADR-0107). Cuerpo `{action: "confirm" \| "discard", items: [{entity_id, legal_status?}]}`; al confirmar, cada persona lleva su `legal_status` (las mismas reglas que una por una) y lo demás va sin él; al descartar nadie lo lleva. Todas o ninguna: 404 `entity_not_found` si alguna ya no está en el caso, 422 `invalid_entity_review` si a una persona le falta su estatus y 422 `invalid_bulk_review` si viene vacía, con repetidas o con más de 500. Responde `{changed, unchanged}`; las que ya estaban así no se tocan. Cada una deja su `entity.confirmed` o `entity.discarded` con `"bulk": true`. |

Agregar una nota con `POST /cases/{id}/articles` la encola sola. Cada lectura queda en la bitácora como `case.entities_extracted`, con modelo, tokens y costo.

Desde la 9.5, cada mención trae su `id` y su `entity_id` (la entidad dueña), y cada entidad trae `merged`: las que se le unieron, con `{id, label, merged_into}`.

## Duplicados de un caso (Fase 9.5)

El sistema **sugiere** qué entidades del caso podrían ser la misma; solo una persona las une (ADR-0104). Unir no mueve nada: se puede separar después.

| Método | Ruta | Qué hace |
|---|---|---|
| GET | `/cases/{id}/merge-suggestions` | Pares del mismo tipo con `reason` (`same_name`, `shared_name` o `similar_name`, con `reason_label`), las dos entidades completas para verlas lado a lado y `keep_id`: cuál se propone que quede (la confirmada; si no, la de más menciones). Cualquier miembro. Mirar nunca fusiona. |
| POST | `/entities/merge` | Cuerpo `{case_id, keep_id, merge_id}`. Responde la que queda con las menciones de las dos. 422 `invalid_entity_merge` si son de tipos distintos, alguna está descartada o ya unida, o quedaría la sugerida en lugar de la confirmada. Bitácora `entity.merged`. |
| POST | `/entities/merge/dismiss` | Cuerpo `{case_id, first_id, second_id}`: «No son la misma». Responde `{dismissed}` (`false` si ya estaba). Bitácora `entity.merge_dismissed`. |
| POST | `/entities/{id}/unmerge` | Cuerpo `{case_id}`. Separa la entidad de aquella a la que se unió (lo que se le había unido a ella se va con ella). Bitácora `entity.unmerged`. |
| POST | `/entities/{id}/split` | Cuerpo `{case_id, mention_ids}`. Pasa esas menciones propias a una sugerencia nueva (para dos homónimos que quedaron juntos); debe quedar al menos una. Responde la nueva. Bitácora `entity.split`. |

Las cuatro escrituras piden editor o dueño con el caso abierto.

## El muro y mis casos en el globo (Fase 9.6)

| Método | Ruta | Qué hace |
|---|---|---|
| GET | `/cases/{id}/graph` | Lo que dibuja el globo: `nodes` (solo entidades **confirmadas**, hasta `CASE_MAX_VISIBLE_NODES`; el resto en `hidden_nodes`), cada una con `lon`/`lat` ya calculados, `pinned` (su propio punto si es un lugar; si no, una posición visual alrededor del lugar de sus notas), estatus legal con etiqueta, menciones y fechas; `edges` (vínculos no descartados entre nodos visibles, como en `/relationships`); `notes` y `note_links` para la constelación (notas ubicadas y cuántas entidades comparten). Abrirlo cuenta como ver el caso (`case.viewed`, una vez cada 5 minutos por persona). Cualquier miembro. |
| GET | `/cases/map` | Mis casos abiertos con al menos una nota ubicada: nombre, sensibilidad, notas, entidades confirmadas y el centro de sus notas (`lon`/`lat`). No abre ningún caso. |

## Vínculos de un caso (Fase 9.5)

Solo entre entidades **confirmadas** del caso. «Aparecen juntas» se calcula de las notas que comparten; los demás los dibuja el analista.

| Método | Ruta | Qué hace |
|---|---|---|
| GET | `/cases/{id}/relationships?status=suggested` | Vínculos en ese estado con `counts`: primero los fuertes, luego los de más notas en el mismo hecho y más confianza (ADR-0107). Cada uno trae sus dos entidades (con estatus legal), `type` y `type_label`, `symmetric`, `origin` y `origin_label`, `confidence`, `shared_articles` (la evidencia; cada nota con `same_event`: si las dos participan en el hecho), `same_event_count`, `strength` (`strong` o `weak`) con `strength_label`, y `reason` («participan en el mismo hecho en 2 notas»). Un sugerido por coocurrencia tiene `id` nulo. Cualquier miembro. |
| POST | `/relationships` | Cuerpo `{case_id, entity_a, entity_b, type, custom_label?, notes?}`. `type`: `appears_with`, `same_event`, `family`, `associate`, `employer`, `located_in`, `owns` o `custom` (este con `custom_label`, hasta 80 caracteres). Nace confirmado, origen `human`, confianza 1. En los dirigidos (`employer`, `located_in`, `owns`) `entity_a` es quien «es dueño de»… Si ya existía, se confirma ese. 422 `invalid_relationship` si alguna entidad no está confirmada. Bitácora `relationship.created`. |
| POST | `/relationships/confirm` · `/discard` | Cuerpo `{case_id, entity_a, entity_b, type}` (la llave que trae la lista). 404 `relationship_not_found` si no existe. Bitácora `relationship.confirmed` o `relationship.discarded`. |
| POST | `/cases/{id}/relationships/review` | Revisar en bloque (F12, ADR-0107). Cuerpo `{action: "confirm" \| "discard", items: [{entity_a, entity_b, type}]}` con las llaves que trae la lista (en los simétricos da igual el orden). Todos o ninguno: 404 `relationship_not_found` si alguno ya no existe entre confirmadas del caso, 422 `invalid_bulk_review` si viene vacía, con repetidos o con más de 500. Responde `{changed, unchanged}`. Cada uno deja su `relationship.confirmed` o `relationship.discarded` con `"bulk": true`. |

Las escrituras piden editor o dueño con el caso abierto.

## Otras rutas

- **`/health`:** estado de la API, la base, Redis y el worker, y `auth_mode` (`keys` si pide llave; `dev` si entra cualquiera, solo en la PC). `make up` se niega a arrancar en `dev` si nginx escucha fuera de la propia máquina (ADR-0119).
- **`/app-config`:** configuración pública de la pantalla: `{oraculo_url, via_gateway, password_login}`. `password_login` (ADR-0121) dice si la pantalla ofrece usuario y contraseña; por defecto `false`.
  - `oraculo_url`: la dirección del sistema principal de Oráculo, a la que regresa el logo del encabezado (`ORACULO_URL`; sin valor, el logo no es un enlace).
  - `via_gateway`: `true` si la petición llegó por el gateway de Oráculo (`/noticias/`, ADR-0119 y ADR-0122). Entonces la pantalla no ofrece entrar con usuario y contraseña: el acceso lo da Oráculo.
- **`/regions`:** catálogo geográfico, búsqueda por nombre y región en un punto. Cada región trae `bbox` (todo su territorio) y `focus_bbox` (su parte principal, sin islas ni territorios lejanos): para encuadrar un mapa se usa `focus_bbox`. Ejemplo, Francia: `bbox` `[-61.8, -21.4, 55.9, 51.1]` (de Guadalupe a Reunión) y `focus_bbox` `[-4.8, 41.4, 9.6, 51.1]`.
- **`/concepts`:** alta, edición, borrado y prueba de conceptos. Un concepto que ya se usó en una búsqueda solo se desactiva.
  - Cada concepto trae `required_terms`: los nombres propios que la nota tiene que mencionar («Eternal»), de solo lectura. Hoy solo los llena la búsqueda rápida (ADR-0113). En los demás conceptos es `[]`.
  - `POST` y `PATCH` no los reciben, y editar un concepto no los borra.

Las rutas temporales `/local-index/*` se retiraron en la Fase 6: el índice local se consulta como un proveedor más dentro de cada búsqueda.

Todas están en la documentación interactiva.

## Horario de las corridas (`/schedule`, ADR-0040)

> **Sin uso desde ADR-0046:** el reloj ya no lo lee; cada persona programa sus envíos en `/deliveries/schedules`. Se borra con permiso de Benji.

Un solo horario para todos. Lo ven todos (cada quien elige de ahí a qué horas recibe, ADR-0045) y solo el superusuario lo cambia. A cada hora se hace una corrida nueva (búsqueda + IA + PDF) con lo publicado desde la hora anterior, y su reporte se manda a cada destinatario activo que quiera esa hora. Con 07:00, 15:00, 19:00 y 23:00, la de las 19:00 cubre de 15:00 a 19:00 y la de las 23:00 de 19:00 a 23:00. Un cambio aplica en el minuto siguiente.

| Ruta | Qué hace |
|---|---|
| `GET /schedule` | `{times, days, is_default, enabled, updated_at, updated_by, upcoming, average_run_cost_usd, limits}`. `is_default`: nadie lo ha editado y vale `AUTOMATIC_RUN_HOURS`. `upcoming`: las próximas 5 corridas. `average_run_cost_usd`: costo promedio de una corrida en las últimas dos semanas |
| `PUT /schedule` | Solo superusuario (`403` a los demás). `{times: ["07:00", …], days: [1, …]}` (días: 1 = lunes … 7 = domingo; vacío = todos). Queda en la bitácora (`schedule.updated`). `422 invalid_schedule` con `details.problemas` si no hay horas, pasa de 8 al día o dos horas quedan a menos de 60 minutos |

```bash
curl -s -X PUT http://localhost:8080/api/v1/schedule -H 'Content-Type: application/json' -d '{"times":["07:00","15:00","19:00","23:00"],"days":[]}'
```

## Envíos (`/deliveries`, ADR-0039 y ADR-0045)

Qué se manda, a quién y por qué canal. Hoy, el reporte de cada corrida FGR (`source = monitor.corrida_fgr`) por correo vía Composio. WhatsApp todavía no.

- **Cada persona** da de alta sus correos (un usuario normal, hasta 2) y programa sus envíos: temas, región, horas y días (`/deliveries/schedules`, ADR-0046).
- **El superusuario** decide desde qué cuenta se manda (rutas marcadas «superusuario»).
- **Quién ve qué lo decide la base** (seguridad por filas, migración 0042): cada persona ve solo sus destinatarios y su historial; el superusuario ve todos, con su `owner`.

| Ruta | Qué hace |
|---|---|
| `GET /deliveries/overview` | Si las corridas mandan (`enabled`), si el correo está listo, las fuentes y cuántos correos puede tener la persona (`max_recipients`; `null` = sin tope). Desde qué correo se manda (`sender_address`) solo se le dice al superusuario |
| `GET /deliveries/accounts` | Superusuario. Cuentas de envío |
| `POST /deliveries/accounts` | Superusuario. `{provider: "outlook" \| "gmail", label}`. Crea la cuenta pendiente y devuelve `connect_url` para autorizarla. `503 delivery_channel_unavailable` con WhatsApp o sin `COMPOSIO_API_KEY` |
| `POST /deliveries/accounts/{id}/refresh` | Superusuario. Pregunta a Composio si ya quedó autorizada y lee su dirección |
| `GET`, `POST /deliveries/recipients` · `PUT`, `DELETE /deliveries/recipients/{id}` | Destinatarios `{name, email, phone, is_active}`; la respuesta trae además `id` y `owner`. `is_active` = «Recibe envíos». Un nuevo destinatario queda a nombre de quien lo crea. `422 invalid_delivery` con `details.problemas` si los datos no son válidos o si pasa de 2 correos (usuario normal). Al borrar a alguien, su historial se conserva |
| `GET /deliveries/schedules` | Envíos programados de la persona (el superusuario ve todos): `{items, daily_runs, daily_limit, average_run_cost_usd}`. Cada uno trae `owner`, `concept_names`, `region_name`, `runs_per_day` y `upcoming` (próximas 3 corridas) |
| `POST /deliveries/schedules` · `PUT`, `DELETE /deliveries/schedules/{id}` | `{name, concept_ids, region_id, times: ["16:00", …], days: [1, …], recipient_ids, is_active}`. Horas al minuto (CDMX), máximo 8 por envío y con una hora de separación; días vacíos = todos. `422 invalid_delivery` si pasa de 3 corridas al día sumando sus envíos (8 el superusuario), si un tema o la región no existen o si un correo no es suyo. Aplica en el minuto siguiente. Los envíos que piden lo mismo a la misma hora comparten una corrida |
| `GET /deliveries/rules` · `PUT /deliveries/rules` | Superusuario. Cómo se manda cada fuente: `{source, channel, account_id, is_active}`. Una por fuente y canal; `PUT` la crea o la reemplaza (migración 0037) |
| `GET /deliveries/history?cursor=&limit=` | Guías de envío de la persona, de la más nueva a la más vieja. El destino va enmascarado. `scheduled_for` es la corrida programada que las creó; `owner`, de quién es |
| `GET /deliveries/history/{id}` | Una guía con todos sus intentos (`attempt_log`) |
| `POST /deliveries/history/{id}/retry` | Reintenta una guía fallida sin borrar sus intentos |
| `POST /deliveries/test` | `{recipient_id, account_id?}`. Manda ya la última corrida y devuelve cómo quedó. Sin `account_id` sale de la cuenta que eligió el superusuario; un usuario normal no puede elegir otra (se ignora). `404` si nadie ha elegido cuenta |

```bash
curl -s -X POST http://localhost:8080/api/v1/deliveries/recipients -H 'Content-Type: application/json' -d '{"name":"Ana","email":"ana@x.mx"}'
curl -s -X POST http://localhost:8080/api/v1/deliveries/schedules -H 'Content-Type: application/json' -d '{"name":"Extorsión Jalisco tarde","concept_ids":[3],"region_id":14,"times":["16:00","20:00"],"days":[1,2,3,4,5],"recipient_ids":[1]}'
curl -s -X POST http://localhost:8080/api/v1/deliveries/test -H 'Content-Type: application/json' -d '{"recipient_id":1}'
```
