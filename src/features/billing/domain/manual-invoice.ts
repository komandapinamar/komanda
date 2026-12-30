import { z } from "zod";

export const FACTURA_B = 6;

export const invoiceConfirmation = z.strictObject({
  confirmed: z.literal(true),
  expectedOrderId: z.uuid().toLowerCase(),
  invoiceType: z.literal("B"),
  docType: z.literal("FINAL"),
  expectedTotal: z.string().regex(/^\d+\.\d{2}$/),
  expectedVatAmount: z.string().regex(/^\d+\.\d{2}$/),
  expectedIssuerCuit: z.string().regex(/^\d{11}$/),
  environment: z.enum(["dev", "prod"]),
  expectedStatus: z.enum(["ready", "failed", "uncertain"]),
});

export type Confirmation = z.infer<typeof invoiceConfirmation>;
export type InvoiceEnvironment = Confirmation["environment"];
export type InvoiceItem = {
  description: string;
  quantity: number;
  unit_price: number;
  subtotal: number;
};

export type InvoiceRecord = {
  environment: InvoiceEnvironment;
  issuerCuit: string;
  status: "submitting" | "pending" | "uncertain" | "failed" | "rejected" | "cancelled" | "approved";
  wsfe?: {
    pointOfSale: number;
    attempt: string;
    reservation?: { number: number; date: string };
  };
  providerId?: string;
  invoiceDate?: string;
  pdfUrl?: string;
  items: InvoiceItem[];
  saleCondition: string;
};

export class InvoiceError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export function validateSale(order: {
  paymentStatus: string;
  fulfillmentStatus: string;
  total: string;
  currency: string;
}) {
  if (order.paymentStatus !== "paid" || order.fulfillmentStatus === "cancelled" ||
      order.currency !== "ARS" || !(Number(order.total) > 0)) {
    throw new InvoiceError(409, "ORDER_NOT_BILLABLE", "El pedido debe estar cobrado en pesos y sin cancelar.");
  }
  // https://www.arca.gob.ar/fe/emision-autorizacion/datos-comprobantes.asp
  if (Number(order.total) >= 10_000_000) {
    throw new InvoiceError(409, "RECEIVER_ID_REQUIRED", "Este importe requiere identificar al consumidor.");
  }
}

type SaleLine = { name: string; quantity: number; lineTotal: string };

function cents(value: string) {
  return BigInt(value.replace(".", ""));
}

// https://afipsdk.com/docs/facturasdk/invoice-b/
export function invoiceAmounts(total: string) {
  const grossCents = Number(cents(total));
  const netCents = Math.round(grossCents * 100 / 121);
  const netAmount = (netCents / 100).toFixed(2);
  const vatAmount = ((grossCents - netCents) / 100).toFixed(2);
  return {
    netAmount, vatAmount,
    vatBreakdown: [{ aliquotId: 5, baseAmount: netAmount, vatAmount }],
  };
}

export function invoiceItems(lines: SaleLine[], total: string, discount: string): InvoiceItem[] {
  const paid = cents(total);
  const gross = lines.reduce((sum, line) => sum + cents(line.lineTotal), BigInt(0));
  const invalid = () => new InvoiceError(409, "INVALID_INVOICE_ITEMS", "Revisá los importes del pedido.");
  if (gross <= BigInt(0) || gross !== paid + cents(discount)) throw invalid();

  const items: InvoiceItem[] = [];
  let cumulative = BigInt(0);
  let assigned = BigInt(0);
  for (const line of lines) {
    cumulative += cents(line.lineTotal);
    const target = (cumulative * paid + gross / BigInt(2)) / gross;
    const amount = Number(target - assigned);
    assigned = target;
    const unit = Math.floor(amount / line.quantity);
    const extra = amount % line.quantity;
    const description = line.name.trim().slice(0, 300);
    if (!description) throw invalid();
    const add = (quantity: number, price: number) => {
      if (quantity > 0) items.push({ description, quantity, unit_price: price / 100, subtotal: quantity * price / 100 });
    };
    add(line.quantity - extra, unit);
    add(extra, unit + 1);
  }
  if (items.length > 200) throw invalid();
  return items;
}

export function fiscalQr(input: {
  issuerCuit: string; invoiceDate: string; pointOfSale: number; invoiceNumber: number;
  total: string; cae: string;
}) {
  // https://arca.gob.ar/fe/qr/documentos/QRespecificaciones.pdf
  const fields = {
    ver: 1, fecha: input.invoiceDate, cuit: Number(input.issuerCuit),
    ptoVta: input.pointOfSale, tipoCmp: FACTURA_B, nroCmp: input.invoiceNumber,
    importe: Number(input.total), moneda: "PES", ctz: 1, tipoCodAut: "E", codAut: Number(input.cae),
  };
  return "https://www.arca.gob.ar/fe/qr/?p=" + Buffer.from(JSON.stringify(fields)).toString("base64");
}
