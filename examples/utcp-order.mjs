import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { HttpCallTemplateSerializer } from "@utcp/http";
import { UtcpClient } from "@utcp/sdk";

// Local, single-use demo. The SDK never receives the authorization code or refresh token.
const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Puerto inválido");
const issuer = `http://127.0.0.1:${port}`;
const client_id = "komanda-local";
const redirect_uri = "http://127.0.0.1:8765/callback";
const resource = issuer + "/utcp";
const purchaseNumber = process.argv[2] ?? "1042";
const state = randomBytes(32).toString("base64url");
const verifier = randomBytes(32).toString("base64url");

function consent() {
  const params = new URLSearchParams({
    client_id,
    redirect_uri,
    resource,
    state,
    response_type: "code",
    scope: "orders:read",
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  return new Promise((resolve, reject) => {
    const server = createServer((request, response) => {
      const url = URL.parse(request.url, redirect_uri);
      const query = url?.searchParams;
      if (
        request.method !== "GET" ||
        url?.pathname !== "/callback" ||
        query.get("state") !== state ||
        query.get("iss") !== issuer
      ) {
        response.writeHead(400).end();
        return;
      }
      response.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      });
      response.end("Volvé a la terminal de Komanda.");
      server.close();
      if (!query.has("error") && query.get("code")) resolve(query.get("code"));
      else reject(new Error("Acceso denegado"));
    });
    const timer = setTimeout(() => {
      server.close();
      reject(new Error("Tiempo de espera agotado"));
    }, 300_000);
    server.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    server.once("close", () => clearTimeout(timer));
    server.listen(8765, "127.0.0.1", () => {
      process.stdout.write(`Abrí el enlace en tu navegador\n${issuer}/oauth/authorize?${params}\n`);
    });
  });
}

async function run() {
  const code = await consent();
  const response = await fetch(issuer + "/oauth/token", {
    method: "POST",
    redirect: "error",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id,
      redirect_uri,
      resource,
      code_verifier: verifier,
    }),
  });
  if (!response.ok) throw new Error("Falló el canje");
  const { access_token } = await response.json();
  const manual = new HttpCallTemplateSerializer().validateDict({
    name: "komanda",
    call_template_type: "http",
    http_method: "GET",
    url: resource,
  });
  const client = await UtcpClient.create(process.cwd(), {
    manual_call_templates: [manual],
    variables: { komanda_ACCESS_TOKEN: access_token },
  });
  try {
    const order = await client.callTool("komanda.get_order", { purchaseNumber });
    process.stdout.write(order.found ? "Pedido encontrado.\n" : "Pedido sin coincidencias.\n");
  } finally {
    await client.close();
  }
}

run().catch(() => {
  process.stderr.write(
    "No se pudo consultar el pedido. Revisá la conexión y el permiso de pedidos.\n",
  );
  process.exitCode = 1;
});
