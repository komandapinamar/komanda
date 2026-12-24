import { OrderStatusNotice } from "@/features/orders/web/OrderStatusView";
import { OrderStatusPoller } from "@/features/shop/checkout/components/OrderStatusPoller";
import { publicBaseUrl } from "@/lib/config/public-site";

type SuccessPageProps = {
  searchParams: Promise<{
    payment_id?: string | string[];
    status?: string | string[];
    collection_status?: string | string[];
  }>;
};

function getSingleValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function CheckoutPaySuccessPage({ searchParams }: SuccessPageProps) {
  const resolvedSearchParams = await searchParams;
  const paymentId = getSingleValue(resolvedSearchParams.payment_id)?.trim() ?? "";
  // Canonical origin: the QR must survive being photographed and scanned later,
  // so it cannot be composed from the browser's location.
  const trackingBaseUrl = publicBaseUrl();

  if (!paymentId) {
    return (
      <OrderStatusNotice
        title="No pudimos identificar tu pago"
        description="Si ya ves el cobro en tu cuenta, mostrá el comprobante en el mostrador."
      />
    );
  }

  return <OrderStatusPoller key={paymentId} paymentId={paymentId} trackingBaseUrl={trackingBaseUrl} />;
}
