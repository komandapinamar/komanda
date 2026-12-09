import { describe, expect, it } from "vitest";
import { catalogErrorResponse } from "@/features/catalog/web/catalog-http";
import { orderErrorResponse } from "@/features/orders/web/order-http";
import { InvalidSessionError, TenantAccessDeniedError } from "@/features/identity/application/session.service";

describe.each([catalogErrorResponse, orderErrorResponse])("%s", (respond) => {
  it("signals an invalid session without conflating access denial or server failure", async () => {
    const response = respond(new InvalidSessionError("Invalid session."), "request-1");
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "INVALID_SESSION", correlationId: "request-1" });
    expect(respond(new TenantAccessDeniedError("Access denied"), "request-2").status).toBe(404);
    expect(respond(new Error("Unexpected error"), "request-3").status).toBe(500);
  });
});
