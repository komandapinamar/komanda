import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createRelay } from "./server.mjs";

const env = {
  RELAY_TOKEN: "f".repeat(64),
  META_ACCESS_TOKEN: "test-only",
  META_PHONE_NUMBER_ID: "55555",
  META_GRAPH_VERSION: "v23.0",
  META_READY_TEMPLATE: "pedido_listo",
  META_OWNER_CASH_TEMPLATE: "efectivo_pendiente",
};
const ready = { kind: "order_ready", phone: "5491100000000", values: ["123"] };

async function start(t, send, config = env) {
  const server = createRelay(config, send).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  return (input, token = env.RELAY_TOKEN) => fetch(`http://127.0.0.1:${server.address().port}/v1/messages`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(input),
  });
}

test("submits only approved templates and accepts Meta message IDs", async t => {
  const calls = [];
  const post = await start(t, async (url, init) => {
    calls.push([url, init]);
    return Response.json({ messages: [{ id: "wamid.test" }] });
  });
  assert.equal((await post(ready)).status, 204);
  assert.equal((await post({ ...ready, kind: "owner_cash_pending", values: ["Local", "123", "50 ARS", "2×\n Pizza"] })).status, 204);
  const templates = calls.map(([url, init]) => {
    assert.equal(url, "https://graph.facebook.com/v23.0/55555/messages");
    assert.equal(init.headers.Authorization, "Bearer test-only");
    assert.equal(init.redirect, "error");
    const payload = JSON.parse(init.body);
    assert.equal(payload.to, `+${ready.phone}`);
    assert.equal(payload.type, "template");
    assert.equal(payload.template.language.code, "es_AR");
    return [payload.template.name, payload.template.components[0].parameters.map(p => p.text)];
  });
  assert.deepEqual(templates, [["pedido_listo", ["123"]], ["efectivo_pendiente", ["Local", "123", "50 ARS", "2× Pizza"]]]);
});

test("rejects invalid credentials or payloads before calling Meta", async t => {
  let calls = 0;
  const post = await start(t, async () => { calls++; });
  assert.equal((await post(ready, "a".repeat(64))).status, 401);
  assert.equal((await post({ ...ready, kind: "free_text" })).status, 400);
  assert.equal((await post({ ...ready, template: "arbitrary" })).status, 400);
  assert.equal((await post({ ...ready, phone: "+12025550142" })).status, 400);
  assert.equal((await post({ ...ready, values: ["123", "extra"] })).status, 400);
  assert.equal((await post({ ...ready, values: ["x".repeat(17 * 1024)] })).status, 413);
  assert.equal(calls, 0);
});

test("maps upstream errors and missing receipt IDs to a generic failure", async t => {
  const upstream = [new Response("private upstream error", { status: 429 }), Response.json({ messages: [] }), new Response("invalid JSON")];
  const post = await start(t, async () => upstream.shift());
  for (let i = 0; i < 3; i++) {
    const response = await post(ready);
    assert.equal(response.status, 502);
    assert.equal(await response.text(), "");
  }
});

test("test mode sends only hello_world to the configured recipient and omits order data", async t => {
  const calls = [];
  const config = { ...env, META_MODE: "test", META_TEST_RECIPIENT: ready.phone, META_READY_TEMPLATE: "", META_OWNER_CASH_TEMPLATE: "" };
  const post = await start(t, async (_url, init) => {
    calls.push(JSON.parse(init.body));
    return Response.json({ messages: [{ id: "wamid.test" }] });
  }, config);
  assert.equal((await post({ ...ready, phone: "5491100000001" })).status, 403);
  assert.equal((await post(ready)).status, 204);
  assert.equal((await post({ ...ready, kind: "owner_cash_pending", values: ["Local", "123", "50 ARS", "Pizza"] })).status, 204);
  assert.equal(calls.length, 2);
  for (const payload of calls) {
    assert.equal(payload.to, `+${ready.phone}`);
    assert.deepEqual(payload.template, { name: "hello_world", language: { code: "en_US" } });
  }
});

test("rejects test/live configuration mixups at startup", () => {
  assert.throws(() => createRelay({ ...env, META_TEST_RECIPIENT: ready.phone }), /Invalid WhatsApp relay configuration/);
  assert.throws(() => createRelay({ ...env, META_MODE: "test", META_TEST_RECIPIENT: ready.phone }), /Invalid WhatsApp relay configuration/);
  assert.throws(() => createRelay({ ...env, META_MODE: "test", META_READY_TEMPLATE: "", META_OWNER_CASH_TEMPLATE: "" }), /Invalid WhatsApp relay configuration/);
});
