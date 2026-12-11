import { timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

const MAX_BYTES = 16 * 1024;

export function createRelay(env = process.env, send = fetch) {
  const { RELAY_TOKEN, META_ACCESS_TOKEN, META_PHONE_NUMBER_ID, META_GRAPH_VERSION } = env;
  const readyTemplate = env.META_READY_TEMPLATE ?? "";
  const ownerTemplate = env.META_OWNER_CASH_TEMPLATE ?? "";
  if (!/^[a-f0-9]{64}$/.test(RELAY_TOKEN ?? "") || !/^\S+$/.test(META_ACCESS_TOKEN ?? "") ||
      !/^\d+$/.test(META_PHONE_NUMBER_ID ?? "") || !/^v\d+\.\d+$/.test(META_GRAPH_VERSION ?? "") ||
      ![readyTemplate, ownerTemplate].every(name => /^[a-z0-9_]+$/.test(name))) {
    throw new Error("Invalid WhatsApp relay configuration.");
  }

  const expected = Buffer.from(`Bearer ${RELAY_TOKEN}`);
  const endpoint = `https://graph.facebook.com/${META_GRAPH_VERSION}/${META_PHONE_NUMBER_ID}/messages`;

  async function handle(request, response) {
    const finish = status => response.writeHead(status, { "Cache-Control": "no-store" }).end();
    if (request.url !== "/v1/messages" || request.method !== "POST") return finish(404);

    const supplied = Buffer.from(request.headers.authorization ?? "");
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return finish(401);
    if (request.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") return finish(415);
    if (Number(request.headers["content-length"]) > MAX_BYTES) return finish(413);

    let input;
    try {
      const chunks = [];
      let bytes = 0;
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        bytes += chunk.length;
        if (bytes > MAX_BYTES) {
          response.setHeader("Connection", "close");
          return finish(413);
        }
        chunks.push(chunk);
      }
      input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return finish(400);
    }

    const template = input?.kind === "order_ready" ? readyTemplate :
      input?.kind === "owner_cash_pending" ? ownerTemplate : null;
    if (!template || Object.keys(input).length !== 3 ||
        typeof input.phone !== "string" || !/^549[1-9][0-9]{9}$/.test(input.phone) ||
        !Array.isArray(input.values) || input.values.length !== (input.kind === "order_ready" ? 1 : 4) ||
        !input.values.every(value => typeof value === "string" && value.trim() && value.length <= 1024)) {
      return finish(400);
    }

    try {
      const result = await send(endpoint, {
        method: "POST",
        redirect: "error",
        headers: { "Authorization": `Bearer ${META_ACCESS_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: `+${input.phone}`,
          type: "template",
          template: {
            name: template,
            language: { code: "es_AR" },
            components: [{ type: "body", parameters: input.values.map(value => ({
              type: "text", text: value.trim().replace(/\s+/gu, " "),
            })) }],
          },
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!result.ok) {
        await result.body?.cancel();
        return finish(502);
      }
      const messageId = (await result.json())?.messages?.[0]?.id;
      return finish(typeof messageId === "string" && messageId.trim() ? 204 : 502);
    } catch {
      // Do not expose Meta errors, request contents or credentials.
      return finish(502);
    }
  }

  return createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, (request, response) => {
    void handle(request, response).catch(() => response.destroy());
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createRelay().listen(Number(process.env.PORT ?? 8080), "0.0.0.0");
}
