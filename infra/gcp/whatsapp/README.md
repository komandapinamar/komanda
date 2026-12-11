# Avisos de WhatsApp con Cloud Run

El worker `outbox:dispatch` de Komanda puede enviar avisos de **pedido listo**
y **pedido en efectivo pendiente** mediante Cloud Run y la WhatsApp Cloud API
de Meta. Komanda conserva el consentimiento, las reglas por negocio, la cola y
los reintentos. El relay no usa la base de datos ni almacena mensajes. AWS
sigue siendo el transporte por defecto; no se migra el backend a GCP.

## Preparación

1. Cloud Run aloja el relay pero no asigna un número telefónico. Para una
   prueba inicial, [Meta genera un número de test](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started)
   y permite enviar `hello_world` desde su panel a un destinatario autorizado.
   Eso verifica el número y el acceso a Meta, no el flujo de pedidos de Komanda.
   Para producción, [registrá y verificá en Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers)
   un número propio que reciba SMS o llamadas.
   Prepará su **Phone Number ID** (no el identificador de AWS) y un token de usuario del sistema con permiso
   `whatsapp_business_messaging` y acceso al número. Elegí una versión de Graph
   API soportada. Si el número está vinculado a AWS, verificá con Meta si se
   puede reutilizar; no desvincules el número de producción para probar.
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

## Despliegue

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
KOMANDA_WHATSAPP_PROVIDER=cloud_run
KOMANDA_WHATSAPP_RELAY_URL=https://tu-servicio.run.app
KOMANDA_WHATSAPP_RELAY_TOKEN=
```

Usá el origen `run.app` devuelto por Cloud Run y cargá el valor de
`whatsapp-relay-token` desde el gestor de secretos de Komanda. El token de Meta y
los nombres de plantilla se configuran **solo en el relay**. `cloud_run`
habilita ambos avisos; con configuración inválida no arranca el worker.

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
reiniciá. Para volver a AWS, usá `aws` y conservá su configuración y número
habilitados. Para rotar el bearer, pausá primero, desplegá la nueva versión del
secreto, actualizá el valor en Komanda y reanudá.
