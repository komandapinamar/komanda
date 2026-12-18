import "server-only";
import type { TransferPayment, TransferWindow } from "../domain/alias-transfer";
import { incomingTransfer, matchingCredit, transferMatches } from "../domain/alias-transfer";
import {
  MercadoPagoTenantPaymentClient,
  type MercadoPagoPayment,
} from "../application/mercadopago-webhook.service";

export class AliasProviderError extends Error {}

export class AliasPaymentClient {
  async search(token: string, sellerId: string, since: Date, until: Date) {
    const url = new URL("https://api.mercadopago.com/v1/payments/search");
    url.search = new URLSearchParams({
      "collector.id": sellerId,
      range: "date_created",
      begin_date: since.toISOString(),
      end_date: until.toISOString(),
      sort: "date_created",
      criteria: "desc",
      limit: "100",
    }).toString();
    const payments: TransferPayment[] = [];
    let total: number | undefined;
    // A truncated page could hide two matching credits. Fail closed, never take the first.
    for (let offset = 0; offset < 1000; ) {
      url.searchParams.set("offset", String(offset));
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new AliasProviderError();
      const page = await response.json();
      if (
        !Array.isArray(page?.results) ||
        !Number.isSafeInteger(page.paging?.total) ||
        page.paging.offset !== offset ||
        page.paging.total < 0 ||
        page.paging.total > 1000 ||
        (total !== undefined && total !== page.paging.total) ||
        offset + page.results.length > page.paging.total
      )
        throw new AliasProviderError();
      total = page.paging.total;
      payments.push(...page.results);
      offset += page.results.length;
      if (offset >= page.paging.total) return payments;
      if (!page.results.length) break;
    }
    throw new AliasProviderError();
  }

  async resolve(token: string, rows: TransferPayment[], window: TransferWindow) {
    const ids = transferMatches(rows, window);
    if (!ids.length) return "none" as const;
    if (ids.length > 1) return "ambiguous" as const;
    const detail = await this.confirm(token, ids[0], window);
    if (rows.some((row) => String(row.id) === ids[0] && !incomingTransfer(row, window))) {
      return "unverified_origin" as const;
    }
    return detail;
  }

  async confirm(token: string, id: string, window: TransferWindow) {
    const detail: MercadoPagoPayment & TransferPayment =
      await new MercadoPagoTenantPaymentClient().getPayment(token, id);
    if (String(detail.id) !== id || !matchingCredit(detail, window)) throw new AliasProviderError();
    if (!incomingTransfer(detail, window)) return "unverified_origin" as const;
    return detail;
  }
}
