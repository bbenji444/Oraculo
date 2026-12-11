# ADR-0127: Los costos y el «cómo se hizo» solo se ven en la bitácora

- **Estado:** aceptado (11/12/2026, Benji).
- **Fase:** F12.
- **Ajusta:**
  - ADR-0015: el costo se estima y se registra, pero ya no se muestra antes de buscar.
  - ADR-0027 y ADR-0115: los switches ya no dicen «Gratis», «Gasta créditos» ni cuántos quedan.
  - ADR-0037: la consola ya no lleva las cifras de costo.

## Contexto

Benji pidió, el 11/12/2026:

> «No quiero que me muestres para nada, pero para absolutamente nada, cuánto nos está costando la inteligencia artificial. Si quieres, eso déjalo únicamente para los superusuarios y en la parte específica de la bitácora. Pero en cuanto al centro de mando, reportes PDFs, HTMLs, no quiero que hables de nada de cómo se hizo esto.»

Hasta entonces el costo y el método se veían en varios lugares:

- **Centro de mando:**
  - la consola mostraba «Consultas», «Créditos» e «IA máximo»;
  - el expediente mostraba «Créditos» e «IA USD»;
  - el avance decía «Plan: N consultas» y «la IA decide cuáles sirven»;
  - las fuentes decían «Gratis» o «Gasta créditos».
- **Reporte (PDF y en pantalla):**
  - «Generado por IA · modelo»;
  - el anexo «Metodología y fuentes»;
  - la tabla «Proveedores consultados» con créditos;
  - el costo de la IA en dólares.
- **Historial, Conceptos, Envíos y Casos:** créditos y dólares.

## Decisión

1. **Ninguna pantalla ni reporte muestra costos** (créditos, dólares, tokens, «gratis / de pago»). Tampoco dice cómo se hizo: no menciona a la IA, el modelo, los proveedores, el número de consultas ni la metodología. El reporte es solo el reporte.
2. **La bitácora** (pantalla «Accesos», solo superusuarios) es el único lugar con costos. Cada búsqueda terminada, consulta a un proveedor, propuesta de frases y lectura de entidades dice sus créditos y su costo de IA en dólares. El servidor ya los guardaba en `details`.
3. **Los avisos de la búsqueda** («Sin créditos de Google web…») y el detalle de errores («La IA falló en 3 de 40 notas») solo los ve un superusuario. Los demás ven «Algunas notas no se pudieron revisar.».
4. **Los topes siguen funcionando.** Si una búsqueda se pasaría del tope mensual, la consola dice «Se llegó al límite de búsquedas del mes. Avisa al administrador.», sin cifras.
5. **Una excepción por licencia:** si el reporte usa datos de GDELT, conserva una línea final con la atribución que pide GDELT.

## Alternativas consideradas

- **Quitar el costo también de la API para quien no es superusuario.** Es más seguro, pero cambia el contrato que usan Oráculo y las pruebas. Queda pendiente; la API no expone llaves ni datos sensibles, solo cifras.
- **Mostrar el costo solo a superusuarios en la consola.** Benji pidió que fuera únicamente en la bitácora.

## Consecuencias

- El analista ya no ve cuánto cuesta una búsqueda antes de lanzarla. El tope mensual lo sigue protegiendo.
- Para auditar gastos, un superusuario abre «Accesos › Bitácora», filtra «Búsquedas» y lee los créditos y dólares de cada una.
- El CSV y el GeoJSON tampoco dicen por qué proveedor llegó cada nota: se quitó la columna `proveedores` y `resumen_automatico` pasó a llamarse `resumen` (Benji, 11/12/2026: «quita también la columna de fuente del CSV»).
