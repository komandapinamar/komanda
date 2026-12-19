# Avisos de WhatsApp con Cloud Run

El worker `outbox:dispatch` de Komanda puede enviar avisos de **pedido listo**
y **pedido en efectivo pendiente** mediante Cloud Run y la WhatsApp Cloud API
de Meta. Komanda conserva el consentimiento, las reglas por negocio, la cola y
los reintentos. El relay no usa la base de datos ni almacena mensajes.
El worker usa Cloud Run por defecto cuando se configuran la URL y el bearer;
no se migra el backend a GCP.

## Preparación

1. Cloud Run aloja el relay pero no asigna un número telefónico. Para una
   prueba inicial, [Meta genera un número de test](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started)
   y permite enviar `hello_world` desde su panel a un destinatario autorizado.
   Eso verifica el número y el acceso a Meta, no el flujo de pedidos de Komanda.
   Para producción, [registrá y verificá en Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers)
   un número propio que reciba SMS o llamadas.
   Prepará su **Phone Number ID** (no el identificador de AWS) y un token de usuario del sistema con permiso
   `whatsapp_business_messaging` y acceso al número. Elegí una versión de Graph
   API soportada. Si el número ya está vinculado a otro proveedor, verificá con
   Meta si se puede reutilizar; no desvincules el número de producción para probar.
2. Aprobá dos plantillas en `es_AR`: pedido listo (número de compra) y efectivo
   pendiente (negocio, número de compra, importe/moneda y artículos, en ese
   orden). Usá remitente, plantillas y secretos separados para test.
3. En GCP, habilitá facturación y las APIs `run.googleapis.com`,
   `secretmanager.googleapis.com`, `cloudbuild.googleapis.com` y
   `artifactregistry.googleapis.com`. Configurá los permisos de
   [deploy desde código fuente](https://cloud.google.com/run/docs/deploying-source-code).
   Creá una cuenta de servicio dedicada para el runtime y dos secretos en Secret
   Manager: `whatsapp-meta-token` y `whatsapp-relay-token` (generado con
   `openssl rand -hex 32`). Guardá los valores sin salto de línea y otorgá
   `roles/secretmanager.secretAccessor` a la cuenta **solo sobre esos secretos**.
   No guardes los valores en Git ni en los argumentos de despliegue.

## Despliegue de prueba con número de Meta

En **Meta → WhatsApp → API Setup**, elegí el número de prueba como remitente,
copiá su **Phone Number ID**, verificá un celular argentino como destinatario
de prueba y cargá el token de Meta en Secret Manager. Si usás el token temporal
del panel, renovalo cuando expire. Creá otros secretos y una cuenta de runtime
dedicada para test; otorgale acceso solo a esos secretos.

```bash
gcloud run deploy komanda-whatsapp-test \
  --project="$PROJECT_ID" --region="$REGION" \
  --source=infra/gcp/whatsapp \
  --service-account="$TEST_RUNTIME_SERVICE_ACCOUNT" \
  --allow-unauthenticated \
  --max-instances=1 --concurrency=5 --timeout=25s \
  --set-secrets="RELAY_TOKEN=whatsapp-relay-test-token:$RELAY_SECRET_VERSION,META_ACCESS_TOKEN=whatsapp-meta-test-token:$META_SECRET_VERSION,META_TEST_RECIPIENT=whatsapp-meta-test-recipient:$RECIPIENT_SECRET_VERSION" \
  --set-env-vars="META_MODE=test,META_PHONE_NUMBER_ID=$META_TEST_PHONE_NUMBER_ID,META_GRAPH_VERSION=$META_GRAPH_VERSION"
```

Guardá `whatsapp-meta-test-recipient` como `549` + 10 dígitos, sin `+` ni salto
de línea. Este modo envía solo `hello_world` en `en_US`, sin parámetros ni datos
del pedido. Rechaza cualquier otro destinatario con `403` y no usa las
plantillas de producción. Probalo primero con un `POST /v1/messages` autenticado
(ver contrato abajo), `kind=order_ready` y `values=["1"]`, y confirmá la
recepción en el celular autorizado. Si conectás Komanda, usá solo un worker de
test con pedidos y destinatarios de prueba; no lo apuntes desde producción.
Si el sandbox vive en el proyecto GCP de producción (`cloudkomanda`), conservá
el nombre `komanda-whatsapp-test` y sus credenciales separadas. Eso no activa
avisos de clientes.
Para usar el número propio después, desplegá el servicio live por separado y
cambiá la URL y el bearer del worker correspondiente.

## Despliegue con número propio

Desde la raíz del repo, completá las variables para el entorno. Las versiones
de secretos son números de Secret Manager:

```bash
gcloud run deploy komanda-whatsapp \
  --project="$PROJECT_ID" --region="$REGION" \
  --source=infra/gcp/whatsapp \
  --service-account="$RUNTIME_SERVICE_ACCOUNT" \
  --allow-unauthenticated \
  --max-instances=2 --concurrency=10 --timeout=25s \
  --set-secrets="RELAY_TOKEN=whatsapp-relay-token:$RELAY_SECRET_VERSION,META_ACCESS_TOKEN=whatsapp-meta-token:$META_SECRET_VERSION" \
  --set-env-vars="META_PHONE_NUMBER_ID=$META_PHONE_NUMBER_ID,META_GRAPH_VERSION=$META_GRAPH_VERSION,META_READY_TEMPLATE=$META_READY_TEMPLATE,META_OWNER_CASH_TEMPLATE=$META_OWNER_CASH_TEMPLATE"
```

AWS y Railway pueden alcanzar la URL sin una identidad de GCP.
`--allow-unauthenticated` permite invocar Cloud Run sin IAM; el relay autentica
cada envío con el bearer antes de leer el cuerpo o contactar a Meta. Si la
política de tu organización impide ese acceso, no la desactives: ese entorno
necesita otro mecanismo de invocación. No compartas el bearer con los clientes.

Configurá y reiniciá el worker de Komanda:

```dotenv
KOMANDA_WHATSAPP_RELAY_URL=https://tu-servicio.run.app
KOMANDA_WHATSAPP_RELAY_TOKEN=
```

Usá el origen `run.app` devuelto por Cloud Run y cargá el valor de
`whatsapp-relay-token` desde el gestor de secretos de Komanda. El token de Meta y
los nombres de plantilla se configuran **solo en el relay**. Con URL y bearer
válidos se habilitan ambos avisos automáticamente. Sin ninguno de los dos y
sin un proveedor explícito, el worker sigue procesando la outbox sin enviar
WhatsApp. Una configuración incompleta o inválida impide que arranque el worker.

## Contrato y verificación

`POST /v1/messages` requiere `Authorization: Bearer <RELAY_TOKEN>` y
`Content-Type: application/json`. Acepta `{ kind, phone, values }`; `phone` es
un celular argentino `549` + 10 dígitos. El relay antepone `+` al enviarlo a
Meta, incluso si el remitente tiene otro código de país. `kind` admite `order_ready` (una
variable) y `owner_cash_pending` (cuatro variables). El caller no elige la
plantilla ni puede enviar un mensaje de texto libre. `204` indica que Meta
devolvió un ID, **no** que el mensaje llegó. Un fallo de Meta devuelve `502`
sin propagar su respuesta.

En test, verificá que un `POST` sin bearer recibe `401`. Después probá un
pedido pagado con consentimiento que pase a listo y un pedido Express en
efectivo pendiente con dueño configurado. Confirmá la recepción con números de
prueba y el estado de la outbox. Revisá códigos HTTP en Cloud Logging sin
registrar teléfonos, cuerpos ni credenciales. Si Meta acepta un envío pero
Komanda no recibe confirmación, el reintento puede producir un duplicado.

Antes del cambio en producción, revisá los eventos pendientes antiguos y
detené cualquier dispatcher independiente de WhatsApp. Para pausar los avisos
sin detener el resto de la outbox, configurá `KOMANDA_WHATSAPP_PROVIDER=off` y
reiniciá. Retirá las variables del transporte anterior antes de actualizar el
worker: `KOMANDA_WHATSAPP_PROVIDER` solo admite `cloud_run` u `off`. Para rotar
el bearer, pausá primero, desplegá la nueva versión del
secreto, actualizá el valor en Komanda y reanudá.
