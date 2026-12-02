import { headers } from "next/headers";
import { redirect } from "next/navigation";

import type { Metadata } from "next";
import { noIndex } from "@/lib/config/public-seo";

export const metadata: Metadata = { robots: noIndex };

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const tenantSlug = (await headers()).get("x-komanda-tenant-slug");

  // Si hay un slug de comercio (ej. negocio.komanda.com),
  // redirigimos al usuario al menú principal del comercio.
  if (tenantSlug) {
    redirect("/");
  }

  return (
    <div className="dark bui-admin flex min-h-dvh flex-col bg-background-full text-text-primary antialiased">
      <div className="flex-1">{children}</div>
    </div>
  );
}
