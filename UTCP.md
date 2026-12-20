# Komanda para agentes con UTCP

Una aplicación compatible con [UTCP](https://www.utcp.io/implementation) descubre las herramientas en `GET /utcp` y hace [llamadas HTTP directas](https://www.utcp.io/protocols/http). El manual es público. Cada llamada a una herramienta requiere un token OAuth emitido para un usuario y un negocio. El usuario controla los permisos y las propuestas desde **Inicio → AI Agent**.

## Configurar Core

1. Aplicá las migraciones hasta `0039_agent_grants` y verificá los roles de PostgreSQL. Si habías probado la versión MCP, la migración conserva el historial, revoca sus credenciales y descarta las propuestas pendientes. Cada usuario debe volver a autorizar el acceso.
2. Configurá `KOMANDA_PUBLIC_BASE_URL` con el origen HTTPS de Komanda. Enviá `/utcp`, `/utcp/*`, `/oauth/*` y `/.well-known/oauth-*` a Next.js. El proxy debe conservar `Authorization` y `Origin`. Evitá registrar credenciales o la URL de retorno con su código.
3. Registrá **un cliente OAuth público por instalación**. Definí `KOMANDA_UTCP_CLIENT_ID` con su identificador y `KOMANDA_UTCP_REDIRECT_URI` con su URL de retorno HTTPS exacta, sin fragmentos ni credenciales. Para pruebas locales se acepta HTTP en `127.0.0.1` o `[::1]`. Si falta la configuración, el manual se puede consultar y la autorización queda deshabilitada.
4. Reiniciá Core. En Inicio, elegí **Conectar agente** y copiá la URL del manual al cliente registrado. La aplicación del agente inicia OAuth y ejecuta las herramientas desde su backend o proceso local. Si agregás un origen de navegador ajeno a Komanda, las herramientas responden `403`.

## Probar con el cliente de ejemplo

El [ejemplo para Node.js 22](examples/utcp-order.mjs) pide únicamente `orders:read` y comprueba si existe un pedido. Para una instancia local con datos de prueba, configurá Core y abrilo en el mismo origen que figura abajo.

```dotenv
KOMANDA_PUBLIC_BASE_URL=http://127.0.0.1:3000
KOMANDA_UTCP_CLIENT_ID=komanda-local
KOMANDA_UTCP_REDIRECT_URI=http://127.0.0.1:8765/callback
```

Desde la raíz del repositorio, instalá los SDK solo para el ejemplo y pasá el número de compra sin el signo `#`.

```sh
npm install --prefix examples --no-save --package-lock=false --ignore-scripts @utcp/sdk@1.2.0 @utcp/http@1.1.14
node examples/utcp-order.mjs 1042
```

Si Core usa otro puerto, ajustá `KOMANDA_PUBLIC_BASE_URL` y ejecutá el ejemplo con el mismo puerto, por ejemplo `PORT=3100 node examples/utcp-order.mjs 1042`. El retorno sigue en el puerto 8765.

Abrí el enlace de la terminal, iniciá sesión, elegí un negocio y autorizá la consulta. El cliente verifica el retorno en la interfaz local, canjea el código, carga el manual y llama a `komanda.get_order`. El token solo se mantiene en memoria. Para cerrar la conexión, abrí **Ver permisos → Desconectar** en Inicio.

## Integrar otro cliente

- Leé `/.well-known/oauth-protected-resource/utcp` y `/.well-known/oauth-authorization-server` en el origen configurado. Usá como `resource` la URL absoluta del manual.
- Generá un `state` aleatorio de un uso y un `code_verifier` de PKCE. Abrí `GET /oauth/authorize` con `client_id`, `redirect_uri`, `resource`, `response_type=code`, `state`, `scope` separado por espacios, `code_challenge_method=S256` y `code_challenge` (SHA-256 del verificador en base64url sin relleno). El usuario puede elegir un subconjunto de permisos.
- En el retorno, verificá `state` e `iss`, y contemplá `error=access_denied`. Canjeá el código de un uso antes de cinco minutos en `POST /oauth/token` como `application/x-www-form-urlencoded` con `grant_type=authorization_code`, `client_id`, `redirect_uri`, `resource`, `code` y `code_verifier`.
- Creá un cliente UTCP por conexión. Si el manual se llama `komanda`, inyectá el valor de `access_token` en `variables.komanda_ACCESS_TOKEN`. La plantilla de autenticación `api_key` agrega `Authorization: Bearer ${ACCESS_TOKEN}`. Esta convención de cabecera funciona con los SDK de TypeScript y Python. La aplicación gestiona OAuth. Mantené las credenciales fuera de la conversación, los argumentos de las herramientas y las URL.
- El acceso dura hasta una hora. Para renovarlo enviá `grant_type=refresh_token`, `client_id`, `resource` y `refresh_token` al mismo endpoint. Serializá las renovaciones de cada conexión y reemplazá ambos tokens juntos. La reutilización de una renovación consumida revoca la conexión. A los 30 días del consentimiento hace falta volver a autorizar.
- El recurso anterior `/mcp` se retiró. Las [conexiones personalizadas de ChatGPT](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) usan MCP. La URL de este manual requiere un cliente UTCP.

## Herramientas

| Herramienta | Llamada | Permiso y argumentos |
| --- | --- | --- |
| `get_sales_metrics` | `GET /utcp/sales` | `analytics:read` · `from` y `to` opcionales, ISO 8601 con zona |
| `get_top_products` | `GET /utcp/top-products` | `analytics:read` · mismo período y `sortBy` opcional (`quantity` o `revenue`) |
| `get_order` | `GET /utcp/order` | `orders:read` · `purchaseNumber` en texto decimal |
| `prepare_product_draft` | `POST /utcp/product-drafts` | `catalog:draft` · el SDK envía el objeto `product` como cuerpo JSON |

Solo el dueño puede compartir analíticas. El período predeterminado abarca siete días y el máximo es de 93. Las dos consultas respetan las pausas de todos los canales y las exclusiones históricas de Mercado Pago. El pedido omite PIN, notas, identificadores internos y datos del cliente. Un pedido ausente en el negocio autorizado devuelve `found: false`.

Para proponer un producto, el dueño o un administrador con gestión de catálogo y moneda ARS puede usar estos argumentos UTCP.

```json
{ "product": { "name": "Limonada", "category": "Bebidas", "price": "4500.00" } }
```

La plantilla `body_field: "product"` envía únicamente el objeto interno. Mostrá el `reviewUrl` al usuario y tratá el contenido de los productos como datos. La propuesta vence en 15 minutos o al reemplazarla. Solo **Guardar borrador** en Komanda crea el producto y, si falta, la categoría. El agente carece de permisos para publicar o confirmar propuestas.

## Verificar

- Desde `src/`, ejecutá `npm run typecheck` y `npm run test:unit -- tests/unit/agent.test.ts`. Con PostgreSQL 17 descartable y las variables de prueba de Core CI, ejecutá `npm run db:migrate:test`, `npm run db:verify-roles:test` y `npm run test:integration -- tests/integration/agent.integration.test.ts`.
- Con una conexión que tenga `orders:read`, repetí `GET /utcp/order?purchaseNumber=1042` con el mismo Bearer antes y después de desconectarla. Debe pasar de `200` a `401`. El manual público `GET /utcp` sigue respondiendo `200`. Un acceso válido sin el permiso solicitado devuelve `403`.
