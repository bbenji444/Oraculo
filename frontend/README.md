# frontend/

Interfaz web del monitor de noticias: React 18 + TypeScript + Vite, con Tailwind CSS para estilos.
Corre **solo en Windows** con Node 22; no instales sus dependencias desde Ubuntu (ver [ADR-0006](../docs/adr/0006-entorno-desarrollo-sin-docker.md)): las librerías de Node traen binarios distintos para cada sistema.

## Estructura

| Carpeta           | Qué hay                                                                                                                                                                                                                                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/config/`     | Constantes de configuración (por ejemplo, la ruta base de la API).                                                                                                                                                                                                                                                                         |
| `src/map/`        | Estilo del globo (MapLibre v6 + texturas de la NASA + Protomaps + capas INEGI), capas de noticias, fondo espacial, movimiento de la cámara (`motion.ts`), encuadre según la pantalla (`framing.ts`) vuelos con menos resolución para que sean fluidos (`flight.ts`) y satélites que dan vueltas en la vista general (`idleSatellites.ts`). |
| `src/services/`   | Llamadas HTTP a la API (`http.ts` es el cliente compartido). Los componentes nunca llaman a `fetch` directamente (CLAUDE.md §6.2).                                                                                                                                                                                                         |
| `src/hooks/`      | Hooks que conectan los servicios con TanStack Query (búsquedas, regiones, conceptos, casos, entidades, duplicados, vínculos, estado).                                                                                                                                                                                                      |
| `src/store/`      | Estado global con Zustand: lo que se ve en Explorar (región, conceptos, fechas, búsqueda y nota elegidas) y la cámara.                                                                                                                                                                                                                     |
| `src/components/` | Componentes de React, pequeños y con una sola responsabilidad.                                                                                                                                                                                                                                                                             |
| `src/styles/`     | Estilos globales, animaciones y configuración de Tailwind.                                                                                                                                                                                                                                                                                 |
| `src/lab/`        | Laboratorio del muro (Fase 9.1, ADR-0102), solo para desarrollo: se abre con `?laboratorio` en la URL (pestaña "Laboratorio"). Dibuja un caso de prueba sobre el mismo globo y mide fps con un guion de cámara fijo. Se carga aparte para no pesar en Explorar. Desde la 9.6 usa el mismo motor que el muro de Explorar (`src/map/muro/`). |
| `public/`         | Archivos estáticos que se sirven tal cual (ícono).                                                                                                                                                                                                                                                                                         |

## Pantallas

- **Explorar** (`#/explorar`, inicial; `#/geodatos` también lleva aquí): el globo con la Tierra de la NASA sobre la Vía Láctea. A la izquierda, la búsqueda (región, conceptos, fechas, estimación de costo y avance), la lista de noticias. Arriba de la búsqueda, la **búsqueda rápida** «como en Google» (`QuickSearchBar`, ADR-0110), también en la consola del Centro de mando; «Guardar como concepto» aparece con sus resultados. Al terminar, la búsqueda se reduce a un renglón con "Editar" y las descargas (reporte PDF, datos CSV y GeoJSON, e imprimir; ADR-0018), para que la lista tenga espacio; "Ocultar ‹" esconde el panel. Al terminar la búsqueda que se vio correr aparece el aviso "Búsqueda lista" (y en el título de la pestaña si estaba oculta). La derecha queda libre para el globo. Un clic en un punto vuela a la nota y abre su ficha (historia H1, ADR-0017). Desde la 9.6: «Nueva búsqueda» y «✕ Limpiar globo» quitan lo pintado y dejan el formulario listo para otra búsqueda; «Mis casos» pone mis casos como marcadores ámbar; y `#/explorar?caso=<id>` (botón «🌐 Ver en el globo» en el detalle del caso) abre el **muro del caso**: entidades confirmadas como nodos que laten (color por tipo, borde por estatus legal) unidos por arcos de luz, cámara que orbita la entidad elegida con su panel a la derecha, y «Constelación» con las notas como puntos de luz (`src/map/muro/`, `CaseWall.tsx`).
- **Casos** (`#/casos`, Fase 9.3): mis casos de investigación (activos o archivados) con su estado, sensibilidad y número de notas; crear, editar, cerrar, archivar o reabrir; y el detalle con sus noticias (ver la original, quitarla del caso). Abrir un caso queda en la bitácora del servidor. Las noticias se agregan desde Explorar: la ficha de cada noticia tiene «Agregar al caso» (el último caso usado queda a un clic, se recuerda en el navegador). En el detalle, la sección **Entidades** (9.4) muestra lo que la IA propone de cada nota para confirmar (con estatus legal) o descartar; desde la 9.5, «Posibles duplicados» para revisarlos lado a lado y decidir «Son la misma» o «No son la misma», y en cada tarjeta «Es la misma que…», «separar» y «Separar menciones». La sección **Vínculos** (9.5) lista los sugeridos por coocurrencia y los confirmados, y permite dibujar uno nuevo entre entidades confirmadas. «🌐 Ver en el globo» abre su muro en Explorar (9.6).
- **Conceptos** (`#/conceptos`): tabla de conceptos con interruptor de activo, formulario para crear o editar (palabras clave y exclusiones como "chips", color) con los errores del backend junto a cada campo; basta con escribir «¿Qué noticias quieres seguir?» y la IA propone las frases y el nombre, antes o al guardar (ADR-0109 y ADR-0110, `conceptDraft`). El mismo formulario abre en una ventana desde Explorar (`NewConceptButton`). También tiene **Probar concepto**: eliges región y rango y ves las consultas exactas por proveedor, sin gastar créditos (historia H2).
- **Historial** (`#/historial`): búsquedas anteriores con su estado, notas y costo; "Abrir en el globo" las vuelve a mostrar en Explorar sin gastar nada.
- **Estado del sistema** (`#/estado`): semáforo de `/health`.

El mapa no usa servidores externos: teselas, fuentes y sprite los sirve nginx desde `geodata/output/` (ADR-0004, ADR-0007).

## Comandos (PowerShell, dentro de `frontend/`)

```powershell
npm install        # una vez, o cuando cambie package.json
npm run dev        # desarrollo en http://localhost:5173 (reenvía /api a la API y /tiles a nginx)
npm run test       # pruebas con Vitest
npm run lint       # ESLint + Prettier
npm run format     # aplica el formato de Prettier
npm run build      # build de producción en dist/ (lo sirve nginx)
```

En la VM, `dist` es un enlace a `dist.versiones/<commit>`: la actualización automática compila cada versión en su carpeta y cambia el enlace de golpe, sin dejar la pantalla a medias (`scripts/servidor/actualizar.sh`).

Las versiones están fijadas exactamente en `package.json` y `package-lock.json`.
TypeScript está en la serie 6 porque typescript-eslint todavía no soporta la 7.
