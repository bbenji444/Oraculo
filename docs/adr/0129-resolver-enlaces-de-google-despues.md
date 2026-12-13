# ADR-0129: Resolver después, con calma, los links de Google que se quedaron sin resolver

- **Estado:** aceptado (13/12/2026, Benji: «haz la A»). Los números de las tandas (5 cada 10 minutos, 20 s, 6 intentos, 30 días) son la propuesta inicial y se cambian en `.env` sin tocar código.
- **Fase:** F12.
- **Relacionado:** [ADR-0115](0115-google-web-y-redes.md) (Google web), [ADR-0015](0015-extraccion-y-costo-de-ia.md) (extracción del texto), [ADR-0128](0128-logos-de-los-medios.md) (logos).

## Contexto

Google web (ADR-0115) da muchos resultados como `https://www.google.com/goto?gsessionid=…&url=<token>`: una redirección que hay que pedirle a Google para saber a dónde lleva. Al buscar, el adaptador la pide sin seguirla y lee `Location`. Pero si se le piden varias seguidas, Google contesta 200 con su página «Verificando tu solicitud». Desde ahí el adaptador deja de preguntar en esa página y esas notas se guardan **con el link de Google**.

El 13/12/2026, en la VM de producción, había **98 notas así** (`articles.source_domain = 'google.com'`, `url_canonical` como `https://google.com/goto?gsessionid=…`; la URL canónica quita el `www.`, `app/domain/dedupe.py`). Consecuencias:

- sin medio ni logo (el dominio es `google.com`);
- sin texto: la extracción no descarga links de Google (`is_google_redirect`), así que la IA las juzgó solo con título y fragmento.

Ese mismo día se probó a mano que los links del 09/12 **seguían sirviendo**:

1. `GET https://google.com/goto?…` → **301** a `https://www.google.com/goto?…` (misma consulta);
2. ese → **302** con `Location` = el artículo real (forrester.com, microsofters.com, fortiguard.fortinet.com).

El adaptador no seguía el primer 301 (otro link de Google), así que aun cuando Google sí respondía, esos links quedaban sin destino.

Benji eligió la opción A el 13/12/2026: «haz la A». Resolverlos después, despacio, sin IA y sin créditos.

## Decisión

### 1. Seguir el salto dentro de Google

`app/adapters/providers/google_goto.py` (`GoogleGotoResolver`) pide el link **sin seguir redirecciones** y sin la llave de SearchApi. Si `Location` es otro `google.com/goto`, pide ese, hasta `MAX_GOOGLE_HOPS = 2` saltos y **solo a hosts de Google**. Qué significa cada respuesta lo decide el dominio (`app/domain/google_links.py`, `read_hop`):

| Respuesta de Google | Resultado |
|---|---|
| 301/302 a otro `google.com/goto` | un salto más |
| 302 a un sitio (o a `google.com/url?q=<sitio>`) | `RESOLVED`: el destino |
| 200 (su verificación) o 429 | `BLOCKED`: no se insiste |
| 302 a otra página de Google, sin `Location`, mal formado o demasiados saltos | `UNRESOLVED` |
| red caída, tiempo agotado, 4xx/5xx | `FAILED` |

El adaptador de Google web usa este mismo resolvedor al buscar. Así la corrección del 301 vale también para las búsquedas nuevas.

### 2. Una tarea tranquila en el reloj

`articles.resolve_google_links` corre cada `GOOGLE_LINKS_INTERVAL_MINUTES` (10). Es la tarea `links-de-google` de `beat_schedule`, con `expires` igual al intervalo para que nunca se junten dos tandas. Cada tanda (`ResolveGoogleLinks.run_batch`):

1. Toma hasta `GOOGLE_LINKS_BATCH_SIZE` (5) notas cuyo link sigue siendo `https://google.com/goto?…` y que **tocan ahora**. Van primero las nunca revisadas y luego la revisada hace más tiempo.
2. Pregunta **una por una**, con `GOOGLE_LINKS_PAUSE_SECONDS` (20 s) entre peticiones.
3. **Se detiene en la primera verificación** (200 o 429). No se intenta pasar. Esa nota anota la hora (pasa al final de la fila) pero **no suma intento**: no es culpa del link.
4. `FAILED` o `UNRESOLVED` suman un intento. Después de `n` fallas se espera `GOOGLE_LINKS_RETRY_BASE_MINUTES · 2^(n-1)` (1, 2, 4, 8 y 16 h). Con `GOOGLE_LINKS_MAX_ATTEMPTS` (6) ya no se intenta.
5. No se intentan notas guardadas hace más de `GOOGLE_LINKS_MAX_AGE_DAYS` (30). Google no documenta cuánto dura un `goto` (`# VERIFICAR` del ADR-0115).

La regla de «tocan ahora» vive en el dominio (`retry_plan`, `is_due`). La consulta SQL la recibe ya calculada: una hora límite por número de intentos. Una prueba de integración comprueba que SQL y dominio dicen lo mismo.

### 3. Qué se guarda cuando Google da el destino

- `url_canonical` y `url_hash` del link real, con `canonical_url`/`url_hash` de `dedupe`, igual que una nota nueva. `articles` no tiene otra columna de URL: el link original nunca se guardó aparte.
- `source_domain` del link real, con `domain_of` como en `RawArticle.create`. `source_name` se queda como lo dio Google.
- La plataforma no se guarda: se calcula al leer (`platform_of`). Si el link real es de Facebook, la nota pasa sola a «Facebook».
- El texto se lee con **el mismo extractor y las mismas reglas** de la búsqueda (`ExtractTexts.read`): las redes no se descargan y una página que falla deja título y fragmento. Se guarda igual (`article_texts`, `extraction_status`, `text_hash`). Si la lectura falla o truena, el link real se queda.
- **No se llama a la IA.** Volver a juzgar las notas con su texto es la opción B, que no está aprobada.

Si **otra nota ya tiene ese link real** (llave única `url_hash`), no se junta ni se borra nada. La nota se queda como está, se marca como terminada (`link_check_attempts` = máximo) y queda en el registro. Si una búsqueda que corre al mismo tiempo gana la carrera, la llave única lo frena (`IntegrityError` → mismo trato).

### 4. Migración 0052

- `articles.link_check_attempts smallint NOT NULL DEFAULT 0` (con `CHECK >= 0`).
- `articles.link_checked_at timestamptz NULL`.
- Índice parcial `articles_google_goto_pending (link_checked_at, id) WHERE url_canonical LIKE 'https://google.com/goto?%'`. La consulta repite ese texto literal (`GOOGLE_GOTO_CANONICAL_PREFIX`) para que PostgreSQL pueda usar el índice, y una prueba revisa que coincidan.

### 5. Comando `make resolver-enlaces`

- Sin argumentos **no guarda nada**. Cuenta las notas con link de Google por intentos, las viejas y las que tocan ahora. Luego le pregunta a Google por hasta 5, con la pausa, y muestra el antes y el después: título, link de Google recortado, link real y dominio.
- `ARGS=--aplicar` pide «si» y corre **una** tanda que guarda. No hace la muestra antes: serían las mismas peticiones dos veces seguidas.

`GOOGLE_LINKS_ENABLED=false` saca la tarea del reloj. El comando sigue funcionando.

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Resolver todo al buscar, con más reintentos | Es justo lo que dispara la verificación de Google (18/11/2026: 4 a la vez, 8 de 10 bloqueadas). Además retrasa la búsqueda del analista. |
| Un navegador sin pantalla (headless) para pasar la verificación | Sería saltarse a propósito un control contra robots de Google. No se hace. |
| Borrar las notas sin resolver | Se pierden publicaciones que el analista sí puede abrir (el link de Google abre en su navegador) y que la IA ya juzgó. |
| Opción B: además, volver a juzgarlas con la IA usando el texto nuevo | Cuesta tokens y cambia juicios ya revisados. Benji no la aprobó todavía; si la aprueba, se apoya en el texto que ya deja guardado esta tarea. |
| Juntar la nota con la que ya tiene el link real | Moverle búsquedas, casos y ubicaciones a otra nota es una migración de datos con riesgo. Dejarla como está no pierde nada. |
| Guardar un estado aparte (`link_status`) | Con intentos y hora basta. «Terminada» es llegar al máximo de intentos. |

## Consecuencias

- Las notas de Google web que se quedaron con su link de Google van tomando su link real, su medio (y logo) y su texto, sin gastar créditos ni tokens. Con 98 pendientes y 5 cada 10 minutos, sin verificación, tardan unas 3 horas.
- Cada tanda ocupa uno de los dos procesos del worker cerca de minuto y medio cada 10 minutos (4 pausas de 20 s, más leer el texto). Una búsqueda del analista puede esperar ese rato si coincide con otra tarea larga.
- Si Google sigue pidiendo verificar, cada tanda hace **una** petición y para. Sigue intentando cada 10 minutos sin insistir más; a los 30 días la nota sale de la fila.
- El resumen y la ubicación de esas notas **no cambian**: se hicieron con título y fragmento. Mejorarlos con el texto nuevo es la opción B.
- Una nota resuelta puede quedar repetida con otra del mismo hecho de otro medio. La regla de duplicados (`match_known`) solo corre al buscar, no aquí.
- `# VERIFICAR`: cuánto dura un `goto`. Si Google lo vence, la respuesta será otra página de Google (`UNRESOLVED`): suma intentos hasta rendirse, sin dañar la nota.
