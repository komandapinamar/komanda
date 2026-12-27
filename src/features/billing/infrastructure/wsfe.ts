import "server-only";

import { z } from "zod";
import { FACTURA_B, InvoiceError, type InvoiceEnvironment, type InvoiceRecord, type invoiceAmounts } from "../domain/manual-invoice";

type Credentials = { pointOfSale?: string; cert?: string; key?: string };

export function wsfeConfig(settings: Credentials, environment: InvoiceEnvironment, cuit: string) {
  const pointOfSale = Number(settings.pointOfSale);
  const cert = settings.cert?.replaceAll("\\n", "\n");
  const key = settings.key?.replaceAll("\\n", "\n");
  const demo = environment === "dev" && cuit === "20409378472";
  if (!/^\d{1,5}$/.test(settings.pointOfSale ?? "") || pointOfSale < 1 || pointOfSale > 99998 ||
      ((!demo || cert || key) && (!cert?.startsWith("-----BEGIN CERTIFICATE-----") ||
        !key || !/^-----BEGIN (RSA )?PRIVATE KEY-----/.test(key)))) {
    throw new InvoiceError(503, "INVOICE_NOT_CONFIGURED", "Revisá el punto de venta y el certificado de WSFE.");
  }
  return { pointOfSale, cert, key };
}

type Reservation = NonNullable<NonNullable<InvoiceRecord["wsfe"]>["reservation"]>;
type Request = {
  credentials: ReturnType<typeof wsfeConfig>;
  token: string;
  record: InvoiceRecord;
  total: string;
  amounts: ReturnType<typeof invoiceAmounts>;
  lookupOnly?: boolean;
  reserve: (reservation: Reservation) => Promise<void>;
};

const numeric = z.union([z.number(), z.string().regex(/^\d+(?:\.\d+)?$/)]).pipe(z.coerce.number());
const digits = z.union([z.string(), z.int()]).transform(String);
const cae = digits.pipe(z.string().regex(/^\d{14}$/));
const date = digits.pipe(z.string().regex(/^\d{8}$/))
  .transform(value => value.slice(0, 4) + "-" + value.slice(4, 6) + "-" + value.slice(6))
  .pipe(z.iso.date());
const identity = z.object({ PtoVta: numeric, CbteTipo: numeric });
const buyer = z.object({
  DocTipo: numeric, DocNro: numeric, Concepto: numeric, CbteDesde: numeric,
  CbteHasta: numeric, CbteFch: date, Resultado: z.literal("A"),
});
const approved = buyer.extend({ CAE: cae, CAEFchVto: date });
const recovered = identity.extend(buyer.shape).extend({
  EmisionTipo: z.literal("CAE"), CodAutorizacion: cae, FchVto: date,
  MonId: z.literal("PES"), MonCotiz: numeric, ImpTotal: numeric, ImpNeto: numeric, ImpIVA: numeric,
  ImpTotConc: numeric, ImpOpEx: numeric, ImpTrib: numeric,
  CondicionIVAReceptorId: numeric.optional(),
});
const one = (value: unknown) => Array.isArray(value) && value.length === 1 ? value[0] : value;
const uncertain = { status: "uncertain" } as const;

async function post(path: "auth" | "requests", token: string, data: object) {
  const res = await fetch("https://app.afipsdk.com/api/v1/afip/" + path, {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(6_000),
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error("WSFE_UNAVAILABLE");
  return z.record(z.string(), z.unknown()).parse(await res.json());
}

function invoiceDate() {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
}

function authorization(detail: z.infer<typeof buyer>, reservation: Reservation, point: number, code: string, due: string) {
  if (detail.CbteDesde !== reservation.number || detail.CbteHasta !== reservation.number ||
      detail.CbteFch !== reservation.date || detail.DocTipo !== 99 || detail.DocNro !== 0 ||
      detail.Concepto !== 1 || due < reservation.date) return uncertain;
  return { status: "approved", approved: {
    sales_point: point, number: reservation.number, invoice_date: reservation.date, cae: code, cae_expiration: due,
  } } as const;
}

// https://afipsdk.com/docs/web-services/catalogo/wsfe/
export async function requestWsfe({ token, credentials, record, total, amounts, reserve, lookupOnly }: Request) {
  const { environment, issuerCuit, wsfe } = record;
  const { pointOfSale, cert, key } = credentials;
  if (!wsfe || pointOfSale !== wsfe.pointOfSale) throw new Error("WSFE_POINT_CHANGED");
  let reservation = wsfe.reservation;
  const service = { environment, wsid: "wsfe" };
  const series = { PtoVta: pointOfSale, CbteTipo: FACTURA_B };
  const net = Number(amounts.netAmount), vat = Number(amounts.vatAmount);
  const sameSeries = (r: z.infer<typeof identity>) => r.PtoVta === pointOfSale && r.CbteTipo === FACTURA_B;
  try {
    const ticket = z.object({ token: z.string().min(1), sign: z.string().min(1) }).parse(
      await post("auth", token, { ...service, tax_id: issuerCuit, cert, key }),
    );
    const Auth = { Cuit: Number(issuerCuit), Token: ticket.token, Sign: ticket.sign };
    async function call(method: "FECompConsultar" | "FECompUltimoAutorizado" | "FECAESolicitar", params: object) {
      const response = await post("requests", token, { ...service, method, params: { Auth, ...params } });
      return z.record(z.string(), z.unknown()).parse(response[method + "Result"]);
    }
    if (reservation) {
      const lookup = await call("FECompConsultar", { FeCompConsReq: { ...series, CbteNro: reservation.number } });
      if (lookup.ResultGet && !lookup.Errors) {
        const r = recovered.parse(lookup.ResultGet);
        if (!sameSeries(r) || r.ImpTotal !== Number(total) || r.ImpNeto !== net || r.ImpIVA !== vat ||
            r.MonCotiz !== 1 || r.ImpTotConc || r.ImpOpEx || r.ImpTrib ||
            (r.CondicionIVAReceptorId !== undefined && r.CondicionIVAReceptorId !== 5)) return uncertain;
        return authorization(r, reservation, pointOfSale, r.CodAutorizacion, r.FchVto);
      }
      const error = z.object({ Err: z.unknown() }).parse(lookup.Errors);
      if (lookup.ResultGet || z.object({ Code: numeric }).parse(one(error.Err)).Code !== 602) return uncertain;
    }
    if (lookupOnly) return uncertain;
    const last = identity.extend({ CbteNro: numeric.pipe(z.int().min(0).max(99_999_998)), Errors: z.nullish(z.never()) })
      .parse(await call("FECompUltimoAutorizado", series));
    if (!sameSeries(last)) throw new Error("WSFE_SERIES_MISMATCH");
    if (!reservation) {
      const next = { number: last.CbteNro + 1, date: invoiceDate() };
      await reserve(next);
      reservation = next;
    } else if (reservation.number !== last.CbteNro + 1) return uncertain;

    const result = await call("FECAESolicitar", { FeCAEReq: {
      FeCabReq: { ...series, CantReg: 1 },
      FeDetReq: { FECAEDetRequest: {
        Concepto: 1, DocTipo: 99, DocNro: 0, CondicionIVAReceptorId: 5,
        CbteDesde: reservation.number, CbteHasta: reservation.number, CbteFch: reservation.date.replaceAll("-", ""),
        ImpTotal: Number(total), ImpTotConc: 0, ImpNeto: net, ImpOpEx: 0, ImpTrib: 0, ImpIVA: vat,
        MonId: "PES", MonCotiz: 1, Iva: { AlicIva: [{ Id: 5, BaseImp: net, Importe: vat }] },
      } },
    } });
    const header = identity.extend({ Cuit: digits, CantReg: numeric, Resultado: z.enum(["A", "R"]) }).parse(result.FeCabResp);
    if (!sameSeries(header) || header.Cuit !== issuerCuit || header.CantReg !== 1 || result.Errors) return uncertain;
    const raw = one(z.object({ FECAEDetResponse: z.unknown() }).parse(result.FeDetResp).FECAEDetResponse);
    if (header.Resultado === "R") {
      const r = z.object({ Resultado: z.literal("R"), CbteDesde: numeric, CbteHasta: numeric,
        Observaciones: z.object({ Obs: z.unknown() }) }).parse(raw);
      const codes = z.array(z.object({ Code: numeric })).min(1).parse(
        Array.isArray(r.Observaciones.Obs) ? r.Observaciones.Obs : [r.Observaciones.Obs],
      );
      if (r.CbteDesde !== reservation.number || r.CbteHasta !== reservation.number ||
          codes.some(o => o.Code === 10016)) return uncertain;
      return { status: "rejected" } as const;
    }
    const detail = approved.parse(raw);
    return authorization(detail, reservation, pointOfSale, detail.CAE, detail.CAEFchVto);
  } catch {
    return reservation ? uncertain : { status: "failed" } as const;
  }
}
