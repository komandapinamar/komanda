# Carta y Business

Este documento complementa los contratos del workspace. Las rutas que empiezan con `/api/v1/tenants/{tenantId}` conservan la sesión administrativa, los permisos y el aislamiento por comercio. Las rutas de medios públicos se describen por separado.

## Entrada y catálogo

- Un QR nuevo enlaza a `https://{slug}.{dominio}/order` cuando hay una categoría activa. En otro caso conserva la raíz del comercio. La raíz de un comercio admite los QR impresos y resuelve la carta mediante una reescritura interna que preserva la URL del navegador, `view`, `item` y los parámetros de Next. Sin categorías se mantiene la pantalla de preparación o pausa. Una tienda inexistente, suspendida o sin local principal activo recibe la vista de página no encontrada.
- `GET /api/v1/storefronts/{slug}/catalog` mantiene la estructura JSON. `revision` representa la publicación del comercio y puede saltar varios números en una importación. La API devuelve un `ETag` débil del JSON completo y `Cache-Control: private, no-cache`. Se puede enviar `If-None-Match` con una etiqueta, una lista o `*`. La coincidencia devuelve 304 sin cuerpo. La resolución del comercio y del local ocurre antes de comparar. Si dejaron de estar activos, la API responde 404 aun con una etiqueta vigente.
- `orderingAvailable`, `openingHours` y `timezone` se vuelven a consultar para cada carga. El aviso de titular corresponde a la vista web del ID resuelto. Ni el slug ni una copia en memoria autorizan el acceso.
- `GET /api/v1/storefronts/{slug}/schedule` devuelve `{ openingHours, timezone }` con `private, no-store`. Un comercio no disponible devuelve 404. Un mapa de horarios vacío es un valor válido y no requiere otra consulta.

## Carrito y pago

El navegador reutiliza durante un máximo de 15 segundos la respuesta oficial del carrito dentro del mismo proveedor, slug e ID, sin superar `expiresAt`. Al recargar o perder vigencia, consulta `GET /api/v1/storefronts/{slug}/carts/{cartId}`. Solo usa `/schedule` si falta alguno de los dos campos. Un 404 permite regenerar el carrito a partir de las líneas locales. Una cancelación o un error temporal de lectura no debe disparar otro POST.

La creación vuelve a leer ventas, local, horarios, productos, opciones, stock y descuentos. Poder armar un carrito fuera de horario permite elegir un retiro posterior. Se comprueban nuevamente el horario elegido, la vigencia del carrito, el precio, las opciones, el stock acumulado, la moneda y el descuento al crear una orden en efectivo o iniciar una sesión de pago. Un turno que atraviesa medianoche abarca la madrugada del día siguiente en la zona del local. Las líneas por peso con subtotal de balanza quedan reservadas al flujo autorizado de mostrador. Se mantienen las claves de idempotencia.

| Operación | Respuesta relevante |
| --- | --- |
| Crear un carrito con datos que incumplen el esquema, como una cantidad de cero | 422 `VALIDATION_FAILED` |
| Crear un carrito con productos u opciones que ya no están disponibles o con stock insuficiente | 409 `CART_CONFLICT` |
| Recuperar carrito vencido o ajeno al comercio | 404 |
| Confirmar efectivo o iniciar un pago con una solicitud válida en un comercio `express_retail` | 422 `ORDERING_NOT_SUPPORTED` antes de consultar la habilitación y la cuenta de pago |
| Confirmar efectivo con líneas desactualizadas en un comercio que admite pedidos web | 409 `ORDER_CONFLICT` |
| Iniciar un pago en un comercio que admite pedidos web pero carece de `online_payments` | 409 `PAYMENT_SESSION_CONFLICT` antes de consultar la cuenta |
| Iniciar un pago donde se admiten pedidos web y `online_payments`, sin cuenta activa de Mercado Pago | 503 `PAYMENT_PROVIDER_UNAVAILABLE` |
| Iniciar un pago habilitado con cuenta activa y líneas desactualizadas | 409 `PAYMENT_SESSION_CONFLICT` |
| Enviar un valor de texto en `scheduledFor` que no cumple el formato ISO 8601 con zona horaria | 422 `VALIDATION_FAILED` |
| Elegir una fecha válida fuera del horario del local o sin la anticipación requerida | 422 `INVALID_SCHEDULED_TIME` |
| Usar un cupón incompatible con el medio de pago | 422 `COUPON_TENDER_MISMATCH` |

## Fotos

La emisión de URLs de carga, la confirmación y las vistas previas requieren el rol `owner` o `admin` y la habilitación de gestión de catálogo. La confirmación comprueba otra vez la membresía después de procesar la foto. Al crear, modificar o consultar adicionales en Business, `imageUrl` apunta a la vista previa privada de cada opción con foto.

El flujo de carga mantiene la URL de escritura firmada. Al completar una imagen, el servidor verifica la clave, los bytes, el formato y la suma de control. Genera WebP y recién entonces marca el recurso como listo. El campo `publicUrl` de una imagen apunta al tamaño de detalle.

- `GET /api/media/published/{tenantId}/{assetId}/v1-{sha256}/{width}.webp` admite 192, 320 y 1280. Los dos primeros tamaños son cuadrados cuando la fuente lo permite. El último conserva la proporción dentro de 1280 × 1280. No se amplían fuentes pequeñas. La URL contiene la versión de transformación y la huella de la fuente.
- La lectura anónima exige una foto lista y publicada en una categoría activa, con un producto activo o un combo activo con componentes válidos, comercio activo y local principal activo. Una foto de un adicional también requiere que la opción y el grupo estén activos y vinculados a un producto publicado. El catálogo devuelve su URL versionada en `addonGroups[].options[].imageUrl`. En el origen se verifica esa condición antes de 200 o 304. El recurso usa `image/webp`, `ETag`, `Cache-Tag: komanda-media-{tenantId}` y `public, max-age=60, s-maxage=60, must-revalidate`. Una versión, tamaño o publicación inválida devuelve 404. Un fallo temporal al leer o generar la variante devuelve 503. Los errores no se cachean.
- `GET /api/media/tenants/{tenantId}/media/{filename}` conserva la compatibilidad de enlaces anteriores. Una foto publicada redirige temporalmente a la variante de detalle. Los videos publicados conservan la lectura firmada de corta duración.
- `GET /api/v1/tenants/{tenantId}/media/{assetId}/preview` requiere sesión y permiso de catálogo. Permite ver una carga lista aún sin publicar. Devuelve la imagen verificada o una redirección temporal para video, con `private, no-store`.

## Pedidos e Inicio

La primera lectura de Pedidos y `GET /api/v1/tenants/{tenantId}/orders?snapshot=1` devuelven la página predeterminada de hasta 50 pedidos y el cursor de eventos en una misma instantánea de PostgreSQL. El JSON contiene `data`, `nextCursor` y `eventCursor`. Este último es una cadena decimal por comercio. La consulta habitual sin `snapshot=1` mantiene sus filtros y el cursor de paginación por fecha.

Tanto Next como el adaptador de Fastify resuelven la sesión y verifican la membresía en el comercio antes de abrir el flujo. Business usa la cookie HTTP-only `komanda_session` y el POS envía `Authorization: Bearer` con su sesión de Core. Una sesión ajena al comercio no puede recibir eventos de ese ID.

La suscripción inicial usa `GET /api/v1/tenants/{tenantId}/orders/events?cursor={eventCursor}`. En reconexiones, `Last-Event-ID` tiene prioridad. Los mensajes `order` incluyen `orderId` y `sequence`. Si el cursor es inválido, está adelantado o la retención eliminó toda la ventana pendiente, el servidor emite `reset` con `reason` y `headSequence`. Ante ese evento, una secuencia discontinua o un fallo de detalle, Business vuelve a pedir una instantánea y se suscribe desde el cursor recibido. Las novedades por ID se agrupan durante 50 ms. Una segunda novedad mientras la lectura está en curso queda pendiente. Se aplican solo versiones superiores.

`GET /api/v1/tenants/{tenantId}/analytics?view=overview` requiere el rol de titular. Inicio recibe `financial` con facturación y ticket medio, `pendingCount`, `weekdayOrders`, `busiestHour`, `location`, `analyticsPaused`, `dateRange` y `revenueTimeline`. En Gastronomía, `financial.issuedInvoicesCount` indica la cantidad de facturas autorizadas por ARCA para el período, el local y el canal seleccionados. Express omite ese campo. La consulta sin esa vista conserva los informes de Analíticas. Pedidos, eventos, carritos, pagos e informes quedan fuera de la caché compartida.
