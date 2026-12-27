import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoiceAmounts, type InvoiceRecord } from "@/features/billing/domain/manual-invoice";
import { billingConfig } from "@/features/billing/infrastructure/factura-sdk";
import { requestWsfe, wsfeConfig } from "@/features/billing/infrastructure/wsfe";

const tenant = "11111111-1111-4111-8111-111111111111";
const token = "local-web-services-example";
const issuerCuit = "20409378472";
const credentials = wsfeConfig({ pointOfSale: "0003" }, "dev", issuerCuit);
const reservation = { number: 42, date: "2026-12-23" };
const record: InvoiceRecord = {
  issuerCuit, environment: "dev", status: "submitting", items: [], saleCondition: "Contado",
  wsfe: { pointOfSale: 3, attempt: "test" },
};
const series = { CbteTipo: 6, PtoVta: 3 };
const detail = {
  Concepto: 1, DocTipo: 99, DocNro: 0, CbteDesde: 42, CbteHasta: 42, CbteFch: "20261223",
  Resultado: "A", CAE: "71000000000001", CAEFchVto: "20270102",
};
const found = {
  ...detail, ...series, MonId: "PES", MonCotiz: 1, ImpNeto: 100, ImpIVA: 21, ImpOpEx: 0,
  ImpTrib: 0, ImpTotConc: 0, ImpTotal: 121, EmisionTipo: "CAE", CodAutorizacion: detail.CAE,
  FchVto: detail.CAEFchVto, CondicionIVAReceptorId: 5,
};
const header = { ...series, CantReg: 1, Cuit: Number(issuerCuit), Resultado: "A" };
const authorized = {
  FECAESolicitarResult: { FeCabResp: header, FeDetResp: { FECAEDetResponse: [detail] } },
};
const ticket = { token: "test-ticket", sign: "test-signature" };
const last = { FECompUltimoAutorizadoResult: { ...series, CbteNro: "41" } };
const missing = { FECompConsultarResult: { Errors: { Err: [{ Code: 602 }] } } };

function setup(retry = false) {
  const reserve = vi.fn().mockResolvedValue(undefined);
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(ticket));
  vi.stubGlobal("fetch", fetcher);
  const send = () => requestWsfe({
    token, credentials, record: retry ? { ...record, wsfe: { ...record.wsfe!, reservation } } : record,
    reserve, total: "121.00", amounts: invoiceAmounts("121.00"),
  });
  const responses = (...results: unknown[]) => results.forEach(result => fetcher.mockResolvedValueOnce(Response.json(result)));
  const body = (index: number) => JSON.parse(fetcher.mock.calls[index][1].body);
  return { send, reserve, fetcher, responses, body };
}

describe("AFIP SDK Web Services", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-24T01:30:00Z"));
    vi.stubEnv("KOMANDA_ENV", "test");
    vi.stubEnv("KOMANDA_TEST_MODE", "1");
    vi.stubEnv("AFIPSDK_TENANT_ID", tenant);
    vi.stubEnv("AFIPSDK_ACCESS_TOKEN", token);
    vi.stubEnv("AFIPSDK_CUIT", issuerCuit);
    vi.stubEnv("AFIPSDK_ENV", "dev");
    vi.stubEnv("AFIPSDK_POINT_OF_SALE", "3");
    vi.stubEnv("AFIPSDK_CERT", "");
    vi.stubEnv("AFIPSDK_KEY", "");
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("allows only the shared development issuer without certificates and requires both secrets in production", () => {
    expect(billingConfig(tenant)).toMatchObject({ wsfe: { pointOfSale: 3 } });
    expect(() => billingConfig("other")).toThrow();
    vi.stubEnv("AFIPSDK_CUIT", "20111111112");
    expect(() => billingConfig(tenant)).toThrow();
    vi.stubEnv("AFIPSDK_ENV", "prod");
    vi.stubEnv("KOMANDA_ENV", "prod");
    vi.stubEnv("KOMANDA_TEST_MODE", "0");
    expect(() => billingConfig(tenant)).toThrow();
    vi.stubEnv("AFIPSDK_CERT", "-----BEGIN CERTIFICATE-----\\nexample");
    expect(() => billingConfig(tenant)).toThrow();
    vi.stubEnv("AFIPSDK_KEY", "-----BEGIN PRIVATE KEY-----\\nexample");
    expect(billingConfig(tenant)).toMatchObject({ wsfe: { cert: "-----BEGIN CERTIFICATE-----\nexample" } });
    vi.stubEnv("KOMANDA_TEST_MODE", "1");
    expect(() => billingConfig(tenant)).toThrow();
  });

  it.each(["", "abc", "00000", "99999", "1.2", "-1", "1e2"])("rejects point %s", (point) => {
    vi.stubEnv("AFIPSDK_POINT_OF_SALE", point);
    expect(() => billingConfig(tenant)).toThrow();
  });

  it("reserves the Argentina date and number before requesting a single B with included VAT", async () => {
    const { send, reserve, responses, fetcher, body } = setup();
    responses(last, authorized);
    expect(await send()).toEqual({ status: "approved", approved: {
      sales_point: 3, number: 42, invoice_date: reservation.date, cae: detail.CAE, cae_expiration: "2027-01-02",
    } });
    expect(reserve).toHaveBeenCalledWith(reservation);
    expect(reserve.mock.invocationCallOrder[0]).toBeLessThan(fetcher.mock.invocationCallOrder[2]);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher.mock.calls[0][0]).toBe("https://app.afipsdk.com/api/v1/afip/auth");
    expect(body(0)).toEqual({ environment: "dev", tax_id: issuerCuit, wsid: "wsfe" });
    expect(body(1)).toMatchObject({ method: "FECompUltimoAutorizado", params: series });
    expect(fetcher.mock.calls[2][0]).toBe("https://app.afipsdk.com/api/v1/afip/requests");
    expect(fetcher.mock.calls[2][1]).toMatchObject({ redirect: "error", method: "POST", cache: "no-store",
      headers: { Authorization: "Bearer " + token } });
    expect(body(2)).toEqual({ environment: "dev", wsid: "wsfe", method: "FECAESolicitar", params: {
      Auth: { Cuit: Number(issuerCuit), Token: ticket.token, Sign: ticket.sign },
      FeCAEReq: { FeCabReq: { ...series, CantReg: 1 }, FeDetReq: { FECAEDetRequest: {
        Concepto: 1, DocTipo: 99, DocNro: 0, CondicionIVAReceptorId: 5,
        CbteDesde: 42, CbteHasta: 42, CbteFch: "20261223", ImpTotal: 121, ImpTotConc: 0, ImpOpEx: 0,
        ImpNeto: 100, ImpIVA: 21, ImpTrib: 0, MonId: "PES", MonCotiz: 1,
        Iva: { AlicIva: [{ Id: 5, BaseImp: 100, Importe: 21 }] },
      } } },
    } });
  });

  it("never issues after an uncommitted reservation or a bad ticket", async () => {
    const { send, responses, reserve, fetcher } = setup();
    responses(last);
    reserve.mockRejectedValueOnce(new Error("conflict"));
    expect(await send()).toEqual({ status: "failed" });
    expect(fetcher).toHaveBeenCalledTimes(2);
    fetcher.mockResolvedValueOnce(new Response("secret", { status: 401 }));
    expect(await send()).toEqual({ status: "failed" });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("resolves a timeout by lookup without requesting another CAE", async () => {
    const { send, responses, reserve, fetcher, body } = setup(true);
    responses({ FECompConsultarResult: { ResultGet: found } });
    expect(await send()).toMatchObject({ status: "approved", approved: { number: 42, cae: detail.CAE } });
    expect(body(1)).toMatchObject({ method: "FECompConsultar", params: { FeCompConsReq: { ...series, CbteNro: 42 } } });
    expect(reserve).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each([{ ImpTotal: 120 }, { CbteDesde: 41 }, { CbteFch: "20261222" }, { PtoVta: 4 },
    { CbteTipo: 11 }, { DocNro: 9 }, { ImpIVA: 22 }, { CodAutorizacion: "" }, { FchVto: "20261131" },
  ])("refuses to attach a different authorization %o", async change => {
    const { send, responses, fetcher } = setup(true);
    responses({ FECompConsultarResult: { ResultGet: { ...found, ...change } } });
    expect(await send()).toEqual({ status: "uncertain" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("only resends the saved number after 602 and a matching previous number", async () => {
    const { send, responses, reserve, body } = setup(true);
    vi.setSystemTime(new Date("2026-12-25"));
    responses(missing, last, authorized);
    expect(await send()).toMatchObject({ status: "approved" });
    expect(body(3).params.FeCAEReq.FeDetReq.FECAEDetRequest).toMatchObject({ CbteDesde: 42, CbteFch: "20261223" });
    expect(reserve).not.toHaveBeenCalled();
  });

  it("never chooses a fresh number during a retry", async () => {
    const { send, responses, fetcher } = setup(true);
    responses(missing, { FECompUltimoAutorizadoResult: { ...series, CbteNro: 42 } });
    expect(await send()).toEqual({ status: "uncertain" });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it.each([10016, 10020])("keeps a numbering conflict unresolved and records definite rejections %s", async Code => {
    const { send, responses } = setup();
    responses(last, { FECAESolicitarResult: { FeCabResp: { ...header, Resultado: "R" },
      FeDetResp: { FECAEDetResponse: { ...detail, Resultado: "R", CAE: "", Observaciones: { Obs: { Code } } } },
    } });
    expect(await send()).toEqual({ status: Code === 10016 ? "uncertain" : "rejected" });
  });
});
