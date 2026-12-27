# Avisos de efectivo por Telegram

Cuando un negocio Express registra una venta directa en efectivo, el bot envía **Nuevo pedido en efectivo** al chat privado vinculado. El aviso incluye comercio, número de pedido, artículos, total y moneda. El botón **Abrir Ventas / Kiosk** lleva al backoffice y requiere sesión.

El aviso también llega si Kiosk crea el pedido como pagado y listo (`paid` + `ready`). En ese caso el ingreso ya figura en caja y en las métricas. Solo si el pedido sigue pendiente corresponde confirmar el cobro en Komanda al recibir el dinero. El aviso no modifica el pedido ni la caja. Los pagos QR y el aviso opcional de pedido listo al cliente por WhatsApp siguen sus propios circuitos.

## Preparar el servicio

1. Komanda administra un único bot para todos los comercios de cada ambiente. Crealo con [BotFather](https://core.telegram.org/bots/tutorial#obtain-your-bot-token) y `/newbot`. Usá un bot distinto al de monitoreo. Telegram asocia un único [webhook](https://core.telegram.org/bots/api#setwebhook) a cada bot.
2. Cargá las variables en el [almacén de secretos del ambiente](secrets/README.md). Las plantillas están en `secrets/komanda/*.env.example`. Mantené los secretos fuera de Git, del navegador y de los registros.
3. Aplicá las migraciones hasta `0042_telegram_cash_alerts.sql`. Desplegá la misma versión de `web` y `worker-outbox` y retirá cualquier proceso anterior que envíe avisos de efectivo por WhatsApp.
4. Verificá que `POST /api/v1/integrations/telegram/webhook` esté accesible por HTTPS y que el proxy conserve `X-Telegram-Bot-Api-Secret-Token`. Sin ese encabezado debe devolver `401`.
5. Con las variables del ambiente disponibles, ejecutá `npm run telegram:setup` desde `src/`. En Compose podés usar `docker compose -f docker-compose.prod.yml exec worker-outbox npm run telegram:setup` desde la raíz del repo. El comando verifica el usuario del bot mediante `getMe` y registra el webhook para mensajes. Si cambia el dominio, el bot o el secreto, reiniciá `web` y `worker-outbox` con los valores actualizados antes de repetir el registro.

| Variable | Uso |
| --- | --- |
| `KOMANDA_PUBLIC_BASE_URL` | Origen HTTPS público del backoffice y del webhook. |
| `KOMANDA_TELEGRAM_BOT_USERNAME` | Nombre de usuario público del bot, sin `@`. Lo usan la web y el registro. |
| `KOMANDA_TELEGRAM_BOT_TOKEN` | Token privado de BotFather para el worker y el registro. |
| `KOMANDA_TELEGRAM_WEBHOOK_SECRET` | Secreto aleatorio compartido por la web y el registro. Generá uno nuevo con `openssl rand -hex 32` y guardalo en el almacén de secretos. |

## Vincular un comercio

1. Como titular o administrador de un negocio Express, entrá a **Configuración → Datos y Horarios → Avisos de pedidos en efectivo** y tocá **Activar avisos por Telegram**.
2. En el celular se abre el enlace al bot. En la computadora escaneá el QR con tu celular o elegí **Abrir Telegram**. Tocá **Iniciar** en el chat privado. El bot confirma la vinculación con el nombre del comercio y el panel muestra **Telegram vinculado** automáticamente.
3. Para comprobar la entrega, tocá **Enviar aviso de prueba** y verificá que llegue el mensaje a tu chat. La prueba no genera pedidos ni movimientos de caja.

Si el navegador no abre la aplicación, tocá **Abrir Telegram**. El enlace dura 10 minutos y se usa una sola vez. No lo compartas. Si recargaste la página, **Generar otro enlace** reemplaza el anterior.

Para cambiar de destinatario, elegí **Desvincular** y repetí la vinculación. Cada comercio admite un chat privado. El panel permite desvincular incluso si falta la configuración del bot.

Si reemplazás el bot, cada comercio debe desvincular el anterior y tocar **Iniciar** en el nuevo mediante otro enlace. Registrar el webhook conserva los vínculos anteriores. Verificá la recepción de un aviso en cada comercio tras el cambio.

## Capturas de Komanda Business

| Activación desde el celular | Después de tocar **Iniciar** en Telegram |
| --- | --- |
| <img src="docs/telegram/activar-celular.png" width="316" alt="Botón Activar avisos por Telegram en la configuración de pedidos en efectivo"> | <img src="docs/telegram/vinculado-celular.png" width="316" alt="Telegram vinculado con opciones para enviar una prueba o desvincular el chat"> |

**Vinculación desde la computadora** · [Ver la pantalla completa de Configuración](docs/telegram/vincular-qr-contexto.png)

![QR de ejemplo y botón Abrir Telegram en la computadora](docs/telegram/vincular-qr.png)

El QR de la captura ya está invalidado. Para vincular tu comercio, usá el que aparece en tu panel.

**Después de solicitar la prueba**

![Komanda confirma la solicitud del aviso de prueba y pide revisar el chat](docs/telegram/prueba-escritorio.png)

## Operación

- El proceso `npm run outbox:dispatch` atiende los avisos sin esperar a WhatsApp. Sin token, la cola de Telegram queda en pausa. **Prueba solicitada** indica que se encoló el aviso `tenant.telegram_cash_test`. La recepción en Telegram confirma que funciona el worker. Se admite una prueba por vínculo cada 30 segundos. Las pruebas vencen a los cinco minutos y se descartan si cambia el vínculo.
- Para verificar el circuito en el ambiente de prueba, hacé un pedido nuevo en Kiosk y elegí efectivo. Comprobá el número y el importe en Telegram. Si el pedido ya figura pagado, verificá que haya un único ingreso en caja. Si sigue pendiente, confirmá el cobro al recibir el efectivo y comprobá que no se genere otro aviso.
- Al crear un pedido directo (`admin_direct`) desde artículos o un carrito se encola un evento por pedido si hay un chat vinculado, el medio es `cash` y el estado es `paid` o `pending`. La cola guarda solo el ID del pedido. El worker verifica el negocio y el vínculo original. Descarta pedidos cancelados, devueltos, vencidos o en verificación. Si el pedido pasa de pendiente a pagado antes del envío, conserva el aviso original. Los eventos históricos de WhatsApp no se convierten ni se reenvían.
- Hay hasta cinco intentos. Revisá `order.telegram_owner_cash_created` y `dead_letter_at` en la outbox del comercio cuando falte un aviso. Una respuesta perdida después de que Telegram recibió el mensaje puede provocar un aviso repetido. Verificá siempre el número y el estado del pedido en Komanda.
- Para verificar sin contactar a Telegram, ejecutá `npm run test:unit -- telegram` desde `src/`. Para las pruebas de integración, exportá `DATABASE_DIRECT_URL` con el rol de migración y `DATABASE_URL` con el rol de aplicación para la misma base de prueba migrada. Ejecutá `KOMANDA_ENV=test DATABASE_TEST_INTEGRATION=1 npm run test:integration -- telegram-cash`. Las pruebas simulan la API del bot.
