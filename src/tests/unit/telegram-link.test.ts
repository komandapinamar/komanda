import { beforeEach, describe, expect, it, vi } from "vitest";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";
import { POST as webhook } from "@/app/api/v1/integrations/telegram/webhook/route";
import { DELETE, POST } from "@/app/api/v1/tenants/[tenantId]/settings/telegram/route";
import { POST as testAlert } from "@/app/api/v1/tenants/[tenantId]/settings/telegram/test/route";
import { administrativeTenantContext } from "@/features/identity/web/tenant-authority";
import { withTenantIdTransaction, withTenantTransaction } from "@/db/tenant-transaction";

vi.mock("@/features/identity/web/tenant-authority", () => ({ administrativeTenantContext: vi.fn() }));
vi.mock("@/db/tenant-transaction", () => ({ withTenantIdTransaction: vi.fn(), withTenantTransaction: vi.fn() }));

const secret = "q".repeat(40);
const tenantId = "11111111-1111-4111-8111-111111111111";
const route = { params: Promise.resolve({ tenantId }) };
const context = (role: "owner" | "admin" | "employee") => createVerifiedTenantContext({
  tenantId, correlationId: "link", source: "administrative",
  actor: { role, kind: "user", membershipId: "membership", userId: "user" },
});
const request = (version = "1") => new Request("https://test.local/settings/telegram", {
  method: "POST", headers: { "If-Match": version },
});
const telegram = (message: unknown, header = secret) => webhook(new Request("https://test.local/telegram", {
  method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": header },
  body: JSON.stringify({ message }),
}));
const privateChat = {
  chat: { id: 4294967297, type: "private" },
  from: { id: 4294967297, is_bot: false },
  text: `/start ${tenantId.replaceAll("-", "")}_${"a".repeat(24)}`,
};

describe("Telegram linking endpoints", () => {
  beforeEach(() => {
    vi.stubEnv("KOMANDA_TELEGRAM_BOT_USERNAME", "tienda_bot");
    vi.stubEnv("KOMANDA_TELEGRAM_WEBHOOK_SECRET", secret);
    vi.mocked(administrativeTenantContext).mockResolvedValue(context("owner"));
  });

  it("rejects employees and invalid version headers before touching tenant data", async () => {
    vi.mocked(administrativeTenantContext).mockResolvedValueOnce(context("employee"));
    expect((await POST(request(), route)).status).toBe(404);
    expect((await DELETE(request("0"), route)).status).toBe(422);
    vi.mocked(administrativeTenantContext).mockResolvedValueOnce(context("employee"));
    expect((await testAlert(request(), route)).status).toBe(404);
    expect((await testAlert(request("no"), route)).status).toBe(422);
    expect(withTenantTransaction).not.toHaveBeenCalled();
  });

  it("fails closed for missing or invalid authentication, and ignores groups and forwarded starts", async () => {
    for (const header of ["", "z".repeat(40), "bad"]) {
      expect((await telegram(privateChat, header)).status).toBe(401);
    }
    for (const overrides of [
      { chat: { type: "group", id: 4294967297 } },
      { from: { id: 5, is_bot: false } },
      { from: { id: 4294967297, is_bot: true } },
      { forward_origin: { type: "user" } },
      { text: "/start" }, { text: "/start invalid" },
    ]) {
      expect((await telegram({ ...privateChat, ...overrides })).status).toBe(200);
    }
    vi.stubEnv("KOMANDA_TELEGRAM_WEBHOOK_SECRET", "");
    expect((await telegram(privateChat)).status).toBe(401);
    expect(withTenantIdTransaction).not.toHaveBeenCalled();
  });

  it("only acknowledges an accepted link and requests a retry on transient failures", async () => {
    vi.mocked(withTenantIdTransaction)
      .mockResolvedValueOnce({ chatId: privateChat.chat.id, business: "Minimarket\nPinamar" })
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error("private data"));
    const accepted = await telegram(privateChat);
    expect(await accepted.json()).toMatchObject({
      method: "sendMessage", chat_id: privateChat.chat.id,
      text: expect.stringContaining("avisos de pedidos en efectivo de Minimarket Pinamar"),
    });
    expect(withTenantIdTransaction).toHaveBeenCalledWith(tenantId, expect.any(Function));
    expect(await (await telegram(privateChat)).text()).toBe("");
    const failed = await telegram(privateChat);
    expect(failed.status).toBe(500);
    expect(await failed.text()).toBe("");
  });
});
