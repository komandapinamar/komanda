# Komanda en ChatGPT

El servidor remoto ofrece cuatro herramientas para conversar desde ChatGPT. La tarjeta **AI Agent** de Inicio gestiona accesos y confirmaciones. No envía conversaciones a OpenAI ni utiliza una clave de la API de OpenAI.

## Habilitación

1. Aplicar las migraciones de Core hasta `0038_mcp_grants` y verificar los roles de PostgreSQL. Usar el mismo `KOMANDA_PUBLIC_BASE_URL` HTTPS para iniciar sesión, autorizar y servir el MCP. El proxy debe preservar `Origin` y `Authorization` y enviar `/mcp`, `/oauth/*` y `/.well-known/oauth-*` a Next.js.
2. En un espacio de ChatGPT habilitado para servidores personalizados, agregar `https://<dominio>/mcp` desde Plugins y seleccionar OAuth. Komanda admite el documento de cliente de ChatGPT (`https://chatgpt.com/oauth/client.json`) o el cliente público preinscrito `komanda-chatgpt`, sin secreto. Ambos exigen PKCE S256, el recurso exacto y el retorno estable `https://chatgpt.com/connector_platform_oauth_redirect` con `iss`. Si se elige CIMD, Core necesita salida HTTPS hacia ese documento. Verificar los valores que muestra ChatGPT antes de conectar.
3. Autorizar una cuenta de Komanda y un negocio activo. Los permisos se eligen explícitamente. Si se necesitan otros permisos, desconectar la vinculación anterior y volver a autorizar.
4. Para distribución general, presentar el plugin en el directorio de OpenAI. Una vez aprobado y publicado, configurar `KOMANDA_CHATGPT_PLUGIN_URL` con su enlace en `https://chatgpt.com/`. En ausencia de enlace, Inicio muestra la guía para espacios que permiten una conexión personalizada.

## Prueba funcional

- Pedir cuánto se vendió durante los últimos siete días y cuáles fueron los productos más vendidos. Solo el dueño puede compartir analítica. Se usan los pedidos pagos sin cancelar de todo el negocio y se respetan las pausas de todos los canales y las exclusiones históricas de Mercado Pago.
- Consultar un número de compra conocido. La respuesta omite datos del cliente, notas, PIN y UUID internos. Este permiso está disponible también para empleados.
- Como dueño o administrador con gestión de catálogo, pedir una limonada de menta a $4.500 en Bebidas. Validar que el enlace abra la propuesta en el negocio correcto. Revisar precio, categoría y descripción. Si la sesión venció, iniciar sesión y volver al Inicio del negocio. El producto solo se guarda al elegir **Guardar borrador**. Si falta la categoría se crea como borrador. Una nueva propuesta sustituye a la anterior y cada propuesta vence a los 15 minutos.
- En Inicio, abrir **Ver permisos** y desconectar. Una llamada posterior con la credencial revocada debe devolver 401. Los permisos se vuelven a comprobar en cada operación.

El acceso dura una hora y las renovaciones rotan hasta 30 días desde el consentimiento. Los códigos y tokens se guardan como huellas SHA-256. La reutilización de una renovación consumida invalida toda la conexión. La tarea de retención purga autorizaciones vencidas y revocadas. Los eventos de auditoría registran al usuario y la acción sin guardar el chat.

## Verificación local

Desde `src/`, ejecutar `npm run typecheck` y `npm run test:unit -- tests/unit/agent.test.ts`. Con una base PostgreSQL 17 descartable y las variables de prueba del flujo Core CI, ejecutar `npm run db:migrate:test`, `npm run db:verify-roles:test` y `npm run test:integration -- tests/integration/agent.integration.test.ts`. Esta última prueba usa dos negocios con el mismo número de compra y dos cuentas, verifica el canje y la renovación, y compite por confirmar una misma propuesta.

Referencias de OpenAI sobre [autenticación](https://developers.openai.com/plugins/build/auth), [configuración de servidores personalizados](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) y [distribución](https://developers.openai.com/plugins/deploy/submission).
