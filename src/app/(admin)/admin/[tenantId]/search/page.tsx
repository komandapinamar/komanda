import Link from "next/link";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { DiscountService } from "@/features/discounts/application/discount.service";
import { CatalogService } from "@/features/catalog/application/catalog.service";
import { adminRenderSession } from "@/features/identity/web/admin-render-session";
import { SESSION_COOKIE_NAME } from "@/features/identity/web/session-cookie";
import { MemberService } from "@/features/members/application/member.service";
import { OrderQueryService } from "@/features/orders/application/order-query.service";
import { getAdminNavItems } from "@/features/tenancy/web/admin-nav-items";
import { searchBackoffice } from "@/features/tenancy/web/backoffice-search";
import { canAccess } from "@/lib/authorization/permissions";
import { createVerifiedTenantContext } from "@/lib/tenant-context/types";

function normalize(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

type SearchResult = { href: string; label: string; detail: string };

export default async function BackofficeSearchPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantId: string }>;
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const { tenantId } = await params;
  const { q } = await searchParams;
  const query = typeof q === "string" ? q.trim().slice(0, 120) : "";
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!token) redirect("/login");
  const authority = await adminRenderSession
    .authorizeTenant(token, tenantId)
    .catch(() => null);
  if (!authority) notFound();
  const { session, membership } = authority;
  const context = createVerifiedTenantContext({
    tenantId,
    correlationId: crypto.randomUUID(),
    source: "administrative",
    actor: {
      kind: "user",
      userId: session.userId,
      membershipId: membership.id,
      role: membership.role,
    },
  });
  const base = `/admin/${tenantId}`;
  const tokens = normalize(query).split(/\s+/).filter(Boolean);
  const matches = (...values: (string | null | undefined)[]) => {
    const text = normalize(values.filter(Boolean).join(" "));
    return tokens.every((word) => text.includes(word));
  };
  const tasks: Promise<SearchResult[]>[] = [];
  if (query && canAccess(membership.role, "catalog")) {
    tasks.push(
      new CatalogService().listItems(context).then((items) =>
        items
          .filter(
            (item) =>
              !item.archivedAt &&
              matches(item.name, item.description, item.barcode),
          )
          .slice(0, 10)
          .map((item) => ({
            href: `${base}/catalog#producto-${item.id}`,
            label: item.name,
            detail: "Producto",
          })),
      ),
    );
  }
  if (query && canAccess(membership.role, "pedidos")) {
    tasks.push(
      new OrderQueryService().list({ context, limit: 50 }).then(({ data }) =>
        data
          .filter((order) =>
            matches("pedido", order.purchaseNumber, `#${order.purchaseNumber}`),
          )
          .slice(0, 10)
          .map((order) => ({
            href: `${base}/orders`,
            label: `Pedido #${order.purchaseNumber}`,
            detail: "Pedido en operación",
          })),
      ),
    );
  }
  if (query && canAccess(membership.role, "members")) {
    tasks.push(
      new MemberService().listMembers(context).then((members) =>
        members
          .filter((member) => matches(member.email, member.role))
          .slice(0, 10)
          .map((member) => ({
            href: `${base}/members`,
            label: member.email,
            detail: "Miembro",
          })),
      ),
    );
  }
  if (query && canAccess(membership.role, "promociones")) {
    tasks.push(
      new DiscountService().listDiscounts(context).then(({ items }) =>
        items
          .filter((discount) =>
            matches(discount.code, discount.name, discount.description),
          )
          .slice(0, 10)
          .map((discount) => ({
            href: `${base}/discounts`,
            label: discount.name,
            detail: `Promoción · ${discount.code}`,
          })),
      ),
    );
  }
  const settled = await Promise.allSettled(tasks);
  const sections = query
    ? searchBackoffice(
        getAdminNavItems(tenantId, membership.role, membership.tenantPreset),
        query,
      )
    : [];
  const results = [
    ...sections.map((section) => ({ ...section, detail: "Sección" })),
    ...settled.flatMap((result) =>
      result.status === "fulfilled" ? result.value : [],
    ),
  ];
  return (
    <main className="mx-auto w-full max-w-4xl px-4 pb-8 sm:px-6">
      <h1 className="text-2xl font-semibold">Resultados de búsqueda</h1>
      <p className="mt-2 break-words text-white/70">
        {query
          ? `«${query}»`
          : "Escribí una consulta en la lupa del backoffice."}
      </p>
      {settled.some((result) => result.status === "rejected") && (
        <p role="status" className="mt-4 text-sm text-white/70">
          Algunos resultados no están disponibles en este momento.
        </p>
      )}
      {query && !results.length && (
        <p className="mt-6">No encontramos coincidencias.</p>
      )}
      <ul className="mt-5 grid gap-2">
        {results.map((result) => (
          <li key={result.href + result.label + result.detail}>
            <Link
              href={result.href}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/8 px-4 py-3 hover:bg-white/14"
            >
              <span className="break-all">{result.label}</span>
              <span className="text-sm text-white/65">{result.detail}</span>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
