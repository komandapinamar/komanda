# Rendimiento de la carta y Business

## Publicación y despliegue

1. Ensayar primero en staging y guardar la configuración anterior del servicio, la revisión, la distribución de tráfico y las reglas de la CDN. Ejecutar desde `src` la preparación de base que corresponda, por ejemplo `npm run db:prepare:gcp` para Cloud SQL. Usar la conexión de migración solo durante la preparación y ejecutar `npm run db:verify-migration-journal`. Comprobar que `pendingCount` sea cero antes de cambiar el tráfico.
2. La migración `0039_storefront_publication` agrega `tenants.catalog_revision` y la proyección del directorio. Inicializa esa proyección para los comercios existentes. Los disparadores versionan los cambios de identidad, local, configuración, categorías, productos, combos y componentes, opciones y medios en la misma transacción. `0040_storefront_purge` agrega un token pendiente por comercio y un índice parcial. Ambos cambios son aditivos. Medir la espera de escritura al importar lotes grandes porque los cambios del mismo comercio actualizan la misma fila.
3. Desplegar web y worker con la misma configuración de origen público. La imagen web inicia el ejecutable local de Next directamente con Node y toma el puerto de `PORT`. Los workers conservan sus comandos específicos. Los módulos de Next comparten un pool de PostgreSQL por proceso, limitado por `DATABASE_POOL_MAX` con valor predeterminado 10. La API y la página comprueban el comercio, la versión compartida, el local y las ventas en cada lectura. El proceso guarda las publicaciones durante 45 segundos con un límite de 64 entradas y 16 MiB de JSON estimado. La clave distingue el ID, la revisión y la vista web o API. Los lectores simultáneos se unen a la primera carga. Una revisión diferente fuerza la lectura de datos nuevos incluso en otra instancia.
4. Probar un cambio de precio, la despublicación de un ítem, una suspensión y la reasignación de un slug alternando entre dos instancias. Comprobar también el rollback de una edición. El directorio debe respetar las reglas anteriores de comercio activo, ventas habilitadas, producto publicado y local principal con coordenadas confirmadas.
5. Si hay que volver atrás, devolver el tráfico a la revisión anterior y restaurar la configuración previa del servicio. Conservar las columnas, los originales y las variantes. Antes de revertir el tráfico, comprobar que la revisión anterior pueda servir los enlaces migrados. Si no ofrece las imágenes WebP, mantener `/api/media/published/` en la revisión compatible. Hacer lo mismo con `/api/media/tenants/` para videos, en particular con S3 si la revisión anterior solo admite GCS. Mantener esas rutas hasta verificar ambas clases de enlaces en la revisión de destino.

## Fotos privadas y caché

El bucket GCS o S3 debe impedir la lectura anónima. La identidad del proceso debe poder leer los originales, escribir y leer las variantes privadas, y firmar las cargas y las lecturas de video que correspondan. En MinIO local, `docker compose up minio-init` vuelve a aplicar la política privada sobre un volumen existente. Configurar `KOMANDA_PUBLIC_BASE_URL` con el origen canónico de la aplicación delante de Cloudflare. El campo guardado de cada foto pasa a contener la URL de detalle de ese origen.

Desde `src`, con las credenciales de ejecución y el entorno de destino verificados, el primer comando solo cuenta. El segundo migra un comercio. El tercero repite el conteo para confirmar el resultado.

```sh
npm run media:backfill
npm run media:backfill -- --tenant="$TENANT_ID" --apply
npm run media:backfill -- --tenant="$TENANT_ID"
```

El recorrido lee páginas de 50 recursos listos y procesa un recurso a la vez. Genera las tres variantes antes de cambiar la URL y actualizar el índice de búsqueda. No se borra el original. El proceso termina con error si `failed` es mayor que cero. Tras revisar permisos, tamaños, formato y sumas de control, se puede repetir. Para migrar los comercios restantes del entorno elegido se usa `npm run media:backfill -- --apply`. Durante la transición, la primera lectura autorizada de una foto antigua también puede generar sus variantes.

Permitir caché compartida de imágenes únicamente para `GET` y `HEAD` del prefijo `/api/media/published/` con respuesta WebP válida. Respetar el máximo del origen de 60 segundos en navegador y CDN. Evitar servir copias vencidas. Excluir las vistas previas, errores, medios anteriores, carritos, pagos, pedidos, SSE, Business, HTML de comercios y tráfico RSC. Conservar el host, la ruta completa y la versión en la clave. La regla existente del directorio se limita al HTML de la raíz del dominio principal. Excluir solicitudes con `RSC` o `_rsc`, sin eliminar parámetros ni cabeceras de Next.

El worker de outbox procesa hasta 24 comercios por vuelta cuando recibe `CLOUDFLARE_ZONE_ID` y `CLOUDFLARE_CACHE_PURGE_TOKEN` por el canal de secretos. El token requiere permiso de purga en la zona correspondiente. Verificar la disponibilidad de [purga por etiquetas](https://developers.cloudflare.com/cache/how-to/purge-cache/purge-by-tags/) en esa zona y su [API de purga](https://developers.cloudflare.com/api/resources/cache/methods/purge/). El worker usa `komanda-directory` y `komanda-media-{tenantId}`, conserva los fallos pendientes y confirma solo el token enviado. Para la eliminación definitiva, la web intenta una purga tras el commit si tiene configurada la integración. Monitorear `storefront.purge` y el número de `storefront_purge_token` pendientes.

Al retirar una foto, verificar que el origen devuelva 404 incluso con el ETag anterior. Una purga de CDN no retira la copia ya guardada por el navegador. Una foto puede seguir visible hasta 60 segundos. Sin la integración, la CDN depende de la caducidad y el directorio conserva sus 300 segundos más la revalidación habitual. No usar `immutable` para estos recursos. Para contenido que requiera revocación inmediata, excluirlo de cachés compartidas y de navegador antes de publicarlo.

## Mediciones de la aplicación

- Agrupar los registros `storefront.catalog` por el identificador protegido `komanda.tenantId`, `komanda.catalog.variant` y `komanda.catalog.revision`. El campo `komanda.catalog.cache` distingue `miss`, `hit`, `coalesced` y `unresolved`. Informar los aciertos y las cargas agrupadas por separado. Los reinicios vacían la caché de la instancia.
- Comparar `komanda.catalog.duration_ms`, `komanda.db.pool_ms`, `komanda.db.sql_count` y `komanda.db.sql_ms`. El recuento incluye el control de transacción y el contexto. Un acierto evita las ocho lecturas de publicación. La agrupación concurrente puede incluir espera de otra carga. La duración que informa el cliente de PostgreSQL incluye el viaje de red.
- En `storefront.render`, `komanda.menu.prepare_ms` mide la preparación posterior a la consulta y `komanda.menu.render_stream_ms` el intervalo hasta el final de la respuesta de Next. Cruzar por comercio, vista y cantidad de productos. Medir LCP e interacción por separado en el navegador.
- Con una base de prueba aislada y migrada y las variables de Browser tests en `.github/workflows/core-ci.yml`, ejecutar `npx playwright test storefront-performance --project=multitenant --retries=0`. La prueba usa Chromium a 390 × 844 y densidad 2, con la entrega de analítica bloqueada. Comprueba las dos URL de QR, carritos, horarios, suspensión y cuatro miniaturas. Usa un servidor S3 de prueba en loopback. Los adjuntos `thumbnail-first` y `thumbnail-repeat` indican los bytes de red por miniatura que registra Chromium, con las cabeceras incluidas. Si la memoria del navegador evita una solicitud por completo, esa imagen no genera una entrada. El adjunto `cart-profile` mide diez clics sintéticos con CPU ralentizada seis veces sobre 192 productos hasta la actualización del contador y dos cuadros de animación. El resultado depende de la máquina y no equivale al INP de un teléfono real.
- Ejecutar `npm run test:unit -- order-feed` para la ráfaga de 28 eventos sobre 9 pedidos y la recuperación de saltos. Con PostgreSQL de prueba ejecutar `npm run test:integration -- storefront-performance orders-snapshot analytics-pause media-publication` para la publicación, los retiros, la conversión del carrito y las ventas alrededor de la suscripción.

## Ensayo de arranques en Cloud Run

Usar franjas de igual duración, día y demanda comparables. Mantener región, imagen, CPU, concurrencia y distribución de tráfico. Registrar antes el mínimo a nivel de servicio y de revisión. Un cambio de mínimo o de CPU puede generar cargos. Ejecutar solo en una ventana operativa autorizada.

1. Obtener una línea de base con mínimo cero y exportar los registros de esa franja.
2. Si el mínimo previo del servicio era cero, probar `gcloud run services update "$SERVICE" --project "$PROJECT" --region us-central1 --min 1` y volver a `--min 0` al finalizar. Si había otro valor, restaurarlo. Consultar la [configuración de instancias mínimas](https://docs.cloud.google.com/run/docs/configuring/min-instances).
3. En otra comparación, manteniendo fijo el mínimo, usar `--cpu-boost` y restaurar el estado anterior con `--no-cpu-boost` si correspondía. Este ajuste de revisión tiene costo durante el arranque. Consultar la [configuración de CPU](https://docs.cloud.google.com/run/docs/configuring/services/cpu).
4. Para cada ventana, definir `FROM` y `TO` en RFC 3339, `PROJECT`, `SERVICE` y `OUTPUT` fuera del repositorio. Los registros pueden incluir URLs privadas. Restringir el acceso y eliminar los archivos según la política de retención. Ver [registros de Cloud Run](https://docs.cloud.google.com/run/docs/logging) y [gcloud logging read](https://docs.cloud.google.com/sdk/gcloud/reference/logging/read).

```sh
umask 077
gcloud logging read "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"$SERVICE\" AND resource.labels.location=\"us-central1\" AND timestamp>=\"$FROM\" AND timestamp<\"$TO\" AND (httpRequest.requestMethod=\"GET\" OR textPayload:\"Starting new instance.\")" \
  --project "$PROJECT" --format=json > "$OUTPUT"
npm run --silent perf:cloud-run -- "$BASELINE_JSON" "$TRIAL_JSON" "$BASELINE_COST" "$TRIAL_COST"
```

Los costos son totales de facturación en la misma moneda. Usar punto decimal, sin separadores de miles, con hasta nueve cifras decimales. El informe devuelve `costDifference` como cadena decimal exacta al restar el costo de referencia al de la prueba. Un valor negativo indica ahorro. Si se omiten ambos importes, devuelve `null`. Comparar arranques, revisiones, cantidad de casos, mediana, p95 por rango más próximo, máximo y porcentaje por encima de dos segundos. La coincidencia requiere el mismo ID de instancia en una ventana de ±10 segundos. Los bordes de la exportación pueden omitir una coincidencia. Separar aperturas normales y RSC. La raíz 200 puede incluir el directorio, bots y códigos impresos. Estas cifras describen el origen y excluyen los aciertos de la CDN y el tiempo posterior en el dispositivo.
