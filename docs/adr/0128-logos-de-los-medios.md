# ADR-0128: Logo de cada medio, buscado en su propio sitio y servido por la API

- **Estado:** aceptado (12/12/2026, Benji).
- **Fase:** F12.

## Contexto

Benji pidió, el 12/12/2026:

> «que salga el logo del periódico o de dónde está saliendo… aunque sea en chiquito, pero que se vea bien y ordenado».

Cada nota ya trae `source_domain` (`eluniversal.com.mx`, `www.milenio.com`), pero no había imagen del medio. El ícono de un sitio (favicon) vive en el propio sitio: en los `<link rel="icon">` o `apple-touch-icon` de su portada, o en `/favicon.ico`.

Hay tres cuidados:

- **Privacidad.** Qué medios abre un analista dice en qué investiga. Esa lista no debe salir a un tercero.
- **Seguridad.** El servidor va a pedir direcciones que vienen de datos externos (el dominio de una nota, los `<link>` de una página, las redirecciones). Sin freno, alguien podría hacer que el servidor pidiera algo de la red interna (SSRF). Además, lo que se sirve desde nuestro dominio no debe poder ejecutar código.
- **Carga.** Una lista puede traer cientos de notas de pocos medios. No se debe ir al sitio del medio por cada nota.

## Decisión

1. **Ruta `GET /api/v1/logos/{domain}`**, con la misma sesión que el resto de `/api/v1` (basta un usuario normal). La pantalla la pone en un `<img src>` junto a cada nota.
   - `200`: los bytes del ícono, con su tipo real, `Cache-Control: private, max-age=604800` (7 días en el navegador) y `X-Content-Type-Options: nosniff`.
   - `404` (`logo_not_found`, formato uniforme de errores): dominio inválido o medio sin ícono que sirva. La pantalla pinta la inicial del medio. Lleva `private, max-age=86400`, igual que la caché del servidor.
2. **Dominio limpio y público** (`normalize_domain`, en `app/domain/source_logos.py`):
   - minúsculas, sin espacios, sin punto final y sin `www.`;
   - solo etiquetas de letras, dígitos y guiones, al menos un punto, dominio final de letras y hasta 253 caracteres;
   - nunca IP, puertos, `localhost` ni dominios reservados (`.local`, `.internal`, `.test`…).
3. **El servidor lo busca en el sitio del medio** (`app/adapters/logos/site_logo_fetcher.py`):
   - baja la portada `https://<dominio>/` (si no responde, `https://www.<dominio>/`), 512 KB como mucho;
   - lee los `<link>` del `<head>` con `html.parser` (biblioteca estándar, sin dependencias nuevas);
   - prueba hasta 3 íconos en el orden de `rank_icon_links`: de 32 a 256 px el más grande primero (el `apple-touch-icon` de 180 px se ve nítido aun en chico), luego los más grandes, luego los que no dicen tamaño y al final los de menos de 32 px;
   - si ninguno sirve, prueba `/favicon.ico`;
   - 5 s por petición, 10 s en total por dominio, 4 sitios a la vez, sin reintentos. Una falla del sitio nunca es un 500: es «sin logo».
4. **Solo imágenes rasterizadas, por sus bytes.** Se acepta PNG, ICO, JPEG, GIF o WEBP, reconocidos por su firma (`\x89PNG`, `\x00\x00\x01\x00`, `\xff\xd8\xff`, `GIF8`, `RIFF....WEBP`), de hasta 200 KB y con código 200. El tipo de la respuesta sale de esos bytes, no del encabezado del sitio. **SVG nunca:** es texto que puede traer `<script>`, y servido desde nuestro dominio correría con la sesión del analista.
5. **Freno a la red interna.** Las redirecciones se siguen a mano: máximo 3 saltos, solo `http` y `https` en sus puertos normales. Antes de cada petición, también en cada salto, se resuelve el nombre (`loop.getaddrinfo`). Si **alguna** de sus direcciones no es pública (`ipaddress.ip_address(x).is_global`), no se pide. Así quedan fuera `127.0.0.1`, `10.x`, `192.168.x`, `169.254.169.254`, `100.64.x` (CGNAT), `::1` y `::ffff:127.0.0.1`, entre otras.
6. **Caché en Redis**, bajo `logo:v1:<dominio>`:
   - el logo encontrado dura 30 días;
   - «no tiene logo» dura 24 h (si el sitio estaba caído, se reintenta mañana);
   - al leer, los bytes se vuelven a revisar con su firma;
   - si Redis falla, se busca sin caché, igual que la caché de consultas.

   Dos pedidos al mismo tiempo de un dominio sin caché pueden buscarlo dos veces; se acepta.

### Riesgo residual: DNS rebinding

La revisión de IP y la conexión no son el mismo paso: `httpx2` vuelve a resolver el nombre al conectarse. Un DNS malicioso con tiempo de vida 0 podría contestar una IP pública a la revisión y una interna a la conexión (TOCTOU). Se acepta porque:

- la ruta pide sesión: solo la usan analistas y sistemas con llave;
- la respuesta nunca trae el HTML, los encabezados ni los errores del sitio, solo una imagen con firma válida de hasta 200 KB. Un servicio interno que no sirva imágenes no deja salir nada;
- el ataque necesita que una nota traiga el dominio del atacante y que alguien la vea.

Cerrarlo del todo implicaría conectar a la IP revisada (transporte propio con SNI y `Host` a mano). Queda como mejora si la ruta se abre a más gente.

## Alternativas consideradas

- **Servicio de íconos de Google (`https://www.google.com/s2/favicons?domain=…`).** Es simple y rápido, pero Google vería desde el navegador de cada analista qué medios consulta y cuándo, con su IP. Además, la pantalla dependería de un servicio externo sin contrato. Se descartó por privacidad.
- **Íconos de DuckDuckGo (`https://icons.duckduckgo.com/ip3/<dominio>.ico`).** Tiene el mismo problema: un tercero se entera de la lista de medios. Tampoco hay garantía de que siga existiendo. Se descartó.
- **Que la pantalla cargue `https://<dominio>/favicon.ico` directo.** Cada medio sabría qué analista (IP, navegador) mira sus notas en el monitor. Además, muchos sitios no tienen `/favicon.ico` o lo sirven chico y borroso (16 px). Se mezclaría contenido de terceros en la página, y la política de contenido tendría que abrir `img-src` a cualquier sitio. Se descartó.
- **Usar `ProviderHttpClient`.** Sigue las redirecciones solo, sin dejar revisarlas, y lee la respuesta completa. Aquí hace falta revisar cada salto y cortar por tamaño, así que el adaptador tiene su propio `httpx2.AsyncClient` y comparte el `USER_AGENT`.

## Consecuencias

- Los medios ven, como mucho, una visita del servidor del monitor cada 30 días (24 h si no tienen logo). No ven al analista.
- Un medio nuevo tarda hasta 10 s en mostrar su logo la primera vez; mientras tanto, la pantalla muestra la inicial. Si una lista trae muchos medios nuevos a la vez, esas imágenes ocupan conexiones del navegador. Conviene que la pantalla las cargue en diferido (`loading="lazy"`).
- Un sitio que solo tiene ícono SVG sale con su inicial.
- Redis guarda como mucho 200 KB por medio; con cientos de medios son pocos MB.
- Pruebas sin internet: `tests/unit/test_site_logo_fetcher.py` (`httpx2.MockTransport` y DNS falso), `tests/unit/domain/test_source_logos.py`, `tests/unit/application/test_source_logo.py`, `tests/unit/api/test_logos_endpoints.py` y `tests/integration/test_redis_logo_cache.py`.
