import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: vi.fn(() => ({
    refresh: vi.fn(),
    push: vi.fn(),
  })),
}));
import { getTableConfig } from "drizzle-orm/pg-core";
import { tenants } from "@/db/schema/platform";
import { TenantSettingsPanel } from "@/features/tenancy/web/TenantSettingsPanel";

describe("Tenant Preset & Backoffice Adaptive Architecture", () => {
  it("defines the preset column with default 'gastronomy' and check constraint in tenants table", () => {
    const config = getTableConfig(tenants);
    const presetCol = config.columns.find((col) => col.name === "preset");

    expect(presetCol).toBeDefined();
    expect(presetCol?.default).toBe("gastronomy");
    expect(presetCol?.notNull).toBe(true);

    const presetCheck = config.checks.find(
      (check) => check.name === "tenants_preset_check",
    );
    expect(presetCheck).toBeDefined();
  });

  it("renders the TenantSettingsPanel with a read-only preset and no selector", () => {
    const markup = renderToStaticMarkup(
      React.createElement(TenantSettingsPanel, {
        initialSettings: {
          tenantId: "11111111-1111-4111-8111-111111111111",
          contactName: "Luka",
          contactEmail: "luka@komanda.com",
          contactPhone: null,
          salesEnabled: true,
          printingEnabled: false,
          preset: "express_retail",
          ownerCashAlertTelegram: { available: true, connected: false, pendingUntil: null },
          currency: "ARS",
          timezone: "America/Argentina/Buenos_Aires",
          version: 1,
        },
      }),
    );

    expect(markup).toContain("Perfil operativo del negocio");
    expect(markup).toContain("Autoservicio / Kiosco (Komanda Kiosk)");
    expect(markup).toContain(
      "El perfil se define al registrar el negocio y no puede modificarse.",
    );
    expect(markup).not.toContain('name="preset"');
    expect(markup).not.toContain("Tema del menú digital (QR)");
    expect(markup).not.toContain('name="menuTheme"');
    const hours = markup.indexOf("Horarios de apertura");
    const alerts = markup.indexOf("Avisos de pedidos en efectivo");
    const printing = markup.indexOf("Habilitar impresión por Komanda Desktop");
    expect(hours).toBeGreaterThan(-1);
    expect(alerts).toBeGreaterThan(hours);
    expect(alerts).toBeLessThan(printing);
    const field = markup.slice(alerts, printing);
    expect(markup).toContain('name="contactPhone"');
    expect(field).toContain("Activar avisos por Telegram");
    expect(field).not.toContain("Enviar aviso de prueba");
    expect(field).toContain('type="button"');
    expect(field).not.toContain("Abrir Telegram");
    expect(field).not.toContain("<canvas");
    expect(markup).not.toContain('name="ownerCashAlertWhatsAppPhone"');
    expect(markup).not.toContain("chat_id");

    const gastronomyMarkup = renderToStaticMarkup(
      React.createElement(TenantSettingsPanel, {
        initialSettings: {
          tenantId: "11111111-1111-4111-8111-111111111111",
          contactName: "Luka",
          contactEmail: "luka@komanda.com",
          contactPhone: null,
          salesEnabled: true,
          printingEnabled: false,
          preset: "gastronomy",
          menuTheme: "reels",
          currency: "ARS",
          timezone: "America/Argentina/Buenos_Aires",
          version: 1,
        },
      }),
    );

    expect(gastronomyMarkup).toContain("Gastronomía (Komanda POS)");
    expect(gastronomyMarkup).toContain("Tema del menú digital (QR)");
    expect(gastronomyMarkup).toContain('name="menuTheme"');
    expect(gastronomyMarkup).toContain('checked="" value="reels"');
    expect(gastronomyMarkup).not.toContain("Telegram");
    expect(gastronomyMarkup).not.toContain('name="ownerCashAlertWhatsAppPhone"');
  });

  it.each([
    [true, true, null, "Telegram vinculado", "Desvincular"],
    [false, true, null, "Contactá a soporte", "Desvincular"],
    [true, false, "2030-01-01T00:00:00.000Z", "Pendiente", "Cancelar"],
    [false, false, null, "No disponible", "Contactá a soporte"],
  ] as const)("keeps Telegram status in the same field when available=%s connected=%s pendingUntil=%s",
    (available, connected, pendingUntil, status, action) => {
      const markup = renderToStaticMarkup(React.createElement(TenantSettingsPanel, {
        initialSettings: {
          tenantId: "11111111-1111-4111-8111-111111111111",
          contactName: null, contactEmail: null, contactPhone: null,
          salesEnabled: true, printingEnabled: false, preset: "express_retail",
          ownerCashAlertTelegram: { available, connected, pendingUntil },
          currency: "ARS", timezone: "America/Argentina/Buenos_Aires", version: 1,
        },
      }));
      const field = markup.slice(markup.indexOf('id="avisos-efectivo"'), markup.indexOf('name="printingEnabled"'));
      expect(field).toContain(status);
      expect(field).toContain(action);
      expect(field).not.toContain("Activar avisos por Telegram");
      expect(field.includes("Enviar aviso de prueba")).toBe(available && connected);
      expect(field.includes("Generar otro enlace")).toBe(Boolean(pendingUntil));
      expect(field).not.toContain("<canvas");
    },
  );
});
