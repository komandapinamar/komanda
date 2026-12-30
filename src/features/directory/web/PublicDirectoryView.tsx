"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import type { PublicDirectoryTenant } from "@/features/tenancy/application/public-tenant.service";
import { buildGoogleMapsDirectUrl } from "@/features/directory/utils/directory-maps";
import { LocationMapPreview } from "@/features/location/web/LocationMapPreview";
import type { SearchResultData } from "@/features/search/domain/search.schemas";
import { ProductSearchResultCard } from "@/features/directory/web/ProductSearchResultCard";
import { OpeningHoursSummary } from "@/features/directory/web/OpeningHoursSummary";
import { AsciiVideoOverlay } from "@/features/directory/web/AsciiVideoOverlay";
import { DirectoryHeader } from "@/features/directory/web/DirectoryHeader";
import { buildStorefrontUrl } from "@/features/tenancy/utils/storefront-url";
import borderStyles from "./ViewportBorder.module.css";
import styles from "./DirectoryLanding.module.css";

export type DirectoryTenantItem = PublicDirectoryTenant & {
  storefrontUrl: string;
  ownerNotice?: string;
};

type Props = {
  tenants: DirectoryTenantItem[];
  /** Public root domain, resolved on the server so client code never reads env vars. */
  rootDomain?: string;
};

export function PublicDirectoryView({ tenants, rootDomain }: Props) {
  const [searchTerm, setSearchTerm] = useState("");

  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<SearchResultData | null>(
    null,
  );

  function updateSearch(term: string) {
    setSearchTerm(term);
    setSearchResults(null);
    setSearchError(null);
    setIsSearching(Boolean(term.trim()));
  }

  // Debounced server search with AbortController (AD-7)
  useEffect(() => {
    const trimmed = searchTerm.trim();
    if (!trimmed) return;

    const controller = new AbortController();
    const timeoutId = setTimeout(async () => {
      try {
        const response = await fetch(
          `/api/v1/search?q=${encodeURIComponent(trimmed)}`,
          {
            signal: controller.signal,
          },
        );

        if (!response.ok) {
          throw new Error(`HTTP error ${response.status}`);
        }

        const json = await response.json();
        if (controller.signal.aborted) return;
        if (json.success && json.data) {
          setSearchResults(json.data);
        } else {
          throw new Error(json.error?.message || "Error al buscar productos.");
        }
      } catch (err: unknown) {
        if (controller.signal.aborted || (err as Error)?.name === "AbortError") {
          return;
        }
        setSearchResults(null);
        setSearchError(
          err instanceof Error
            ? err.message
            : "No se pudo conectar con el servidor de búsqueda.",
        );
      } finally {
        if (!controller.signal.aborted) {
          setIsSearching(false);
        }
      }
    }, 250);

    return () => {
      clearTimeout(timeoutId);
      controller.abort();
    };
  }, [searchTerm]);

  const fallbackFilteredTenants = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return tenants;
    return tenants.filter(
      (t) =>
        t.name.toLowerCase().includes(term) ||
        t.slug.toLowerCase().includes(term) ||
        (t.locationName && t.locationName.toLowerCase().includes(term)) ||
        (t.locationAddress && t.locationAddress.toLowerCase().includes(term)),
    );
  }, [tenants, searchTerm]);

  const hasSearchQuery = searchTerm.trim().length > 0;
  const isServerSearchActive =
    hasSearchQuery && searchResults !== null && !searchError;

  const directoryById = useMemo(
    () => new Map(tenants.map((tenant) => [tenant.id, tenant])),
    [tenants],
  );

  const products = isServerSearchActive ? searchResults.products : [];
  const businesses = isServerSearchActive ? searchResults.businesses : [];

  const totalResultsCount = isServerSearchActive
    ? products.length + businesses.length
    : fallbackFilteredTenants.length;

  return (
    <div className="relative flex min-h-svh flex-col justify-between overflow-x-clip bg-black text-[#f4f3f1] antialiased">
      <DirectoryHeader />
      <div className={borderStyles.viewportBorder} aria-hidden="true" data-testid="directory-viewport-border" />
      <div className={`${styles.frame} relative z-10 flex min-h-svh flex-1 flex-col justify-between`}>
        <div className="pointer-events-none fixed inset-x-0 top-0 -z-10 h-dvh overflow-hidden bg-[#f4f3f1] md:h-svh">
          <AsciiVideoOverlay />
        </div>
        <main id="contenido">
          <section className="grid w-full grid-cols-1 gap-6 border-b border-white/[0.08] px-5 pt-10 pb-12 sm:px-8 lg:grid-cols-[1.15fr_0.85fr] lg:items-stretch lg:px-10 lg:pt-14 lg:pb-14">
            <div className={`${styles.blackCard} liquid-prism-ring liquid-glass-card flex flex-col justify-center rounded-3xl p-6 sm:p-8 text-pretty`}>
              <div className="space-y-3">
                <h1 className="text-3xl font-medium tracking-tight text-[#f4f3f1] sm:text-5xl lg:text-balance">
                  Pedí, pagá y disfrutá sin filas.
                </h1>
                <p className="max-w-xl text-base/6 text-[#d4d4dc] sm:text-lg/7">
                  Explorá comercios y cartas digitales en vivo. Elegí tus platos
                  o productos, personalizalos a tu gusto y retiralos listos.
                </p>
              </div>
            </div>
            <div className="flex w-full flex-col justify-center">
              <div className={`${styles.blackCard} liquid-prism-ring liquid-glass-card flex h-full flex-col justify-center rounded-3xl p-5 sm:p-6`}>
                <div className="relative flex items-center">
                  <svg
                    className="pointer-events-none absolute left-4 size-4 text-[#c2c2cc]"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="11" cy="11" r="8" />
                    <path d="m21 21-4.3-4.3" />
                  </svg>
                  <input
                    type="search"
                    aria-label="Buscá productos, negocios o ubicaciones"
                    value={searchTerm}
                    onChange={(e) => updateSearch(e.target.value)}
                    placeholder="Buscá productos, negocios o ubicaciones..."
                    className="h-12 w-full rounded-full border border-white/15 bg-[#101013] pl-11 pr-10 text-sm text-[#f4f3f1] placeholder:text-[#a8a8b3] focus:border-white/35 focus:outline-none focus:ring-2 focus:ring-white/20"
                  />
                  {isSearching && (
                    <div className="absolute right-4 top-1/2 -translate-y-1/2">
                      <span className="inline-block size-4 animate-spin rounded-full border-2 border-white/25 border-t-[#f4f3f1]" />
                    </div>
                  )}
                </div>

                <div className="mt-3.5 flex items-center justify-between px-2 text-xs font-medium text-[#d4d4dc] tabular-nums">
                  <span className="flex items-center gap-2" aria-live="polite" aria-atomic="true">
                    <span className="size-2 rounded-full bg-emerald-400" aria-hidden="true" />
                    {hasSearchQuery
                      ? isServerSearchActive
                        ? `${products.length} productos · ${businesses.length} locales`
                        : `${totalResultsCount} resultados`
                      : `${tenants.length} ${tenants.length === 1 ? "local disponible" : "locales disponibles"}`}
                  </span>
                  {hasSearchQuery && (
                    <button
                      type="button"
                      onClick={() => updateSearch("")}
                      className="font-medium text-[#f4f3f1] underline underline-offset-4 transition hover:text-white cursor-pointer"
                    >
                      Limpiar
                    </button>
                  )}
                </div>

                {searchError && (
                  <div className="mt-3 rounded-2xl border border-amber-400/30 bg-[#1c1610]/95 px-3.5 py-2.5 text-left text-xs text-amber-100" role="alert">
                    <p className="font-medium">
                      Búsqueda en vivo no disponible: {searchError}
                    </p>
                    <p className="mt-0.5 text-amber-200/85">
                      Mostrando comercios disponibles localmente.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Search Results / Tenants Architectural Grid */}
          <section id="comercios" aria-label="Comercios y resultados" className={`${styles.results} w-full px-5 py-10 sm:px-8 lg:px-10 space-y-12`}>
            {/* SECTION 1: PRODUCTOS */}
            {isServerSearchActive && products.length > 0 && (
              <div className="space-y-5">
                <div className="liquid-glass-pill inline-flex items-center gap-2.5 rounded-full px-4 py-2">
                  <h2 className="text-base font-medium tracking-tight text-[#f4f3f1]">
                    Productos encontrados
                  </h2>
                  <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-xs font-medium text-[#f4f3f1] tabular-nums">
                    {products.length}
                  </span>
                </div>

                <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                  {products.map((product) => (
                    <ProductSearchResultCard
                      key={product.itemId}
                      product={product}
                      rootDomain={rootDomain}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* SECTION 2: COMERCIOS */}
            {(!isServerSearchActive ||
              businesses.length > 0 ||
              !hasSearchQuery) && (
              <div className="space-y-5">
                {isServerSearchActive && (
                  <div className="liquid-glass-pill inline-flex items-center gap-2.5 rounded-full px-4 py-2">
                    <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-xs font-medium text-[#f4f3f1] tabular-nums">
                      {businesses.length}
                    </span>
                  </div>
                )}

                <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-2">
                  {(isServerSearchActive
                    ? businesses
                    : fallbackFilteredTenants
                  ).map((tenant) => {
                    const storefrontUrl =
                      "storefrontUrl" in tenant
                        ? (tenant as DirectoryTenantItem).storefrontUrl
                        : `${buildStorefrontUrl(tenant.slug, typeof window !== "undefined" ? { host: window.location.host, protocol: window.location.protocol, rootDomain } : { rootDomain })}/order`;
                    const directoryTenant = directoryById.get(tenant.id);
                    const openingHours = directoryTenant?.openingHours ?? null;
                    const contactPhone = directoryTenant?.contactPhone ?? null;

                    return (
                      <article
                        key={tenant.id}
                        data-testid="search-business-card"
                        className={`${styles.blackCard} liquid-prism-ring liquid-glass-card flex flex-col justify-between rounded-3xl p-6 sm:p-7 transition duration-300 ease-out hover:-translate-y-0.5`}
                      >
                        <div>
                          {/* Card Header */}
                          <div className="flex items-center justify-between gap-4">
                            <div className="flex min-w-0 items-center gap-3.5">
                              <div className={`${styles.cardInner} flex size-12 shrink-0 items-center justify-center overflow-hidden bg-[#f4f3f1] text-lg font-semibold text-[#141416] ring-1 ring-white/20`}>
                                {tenant.name === "refill" ? (
                                  <Image
                                    src="/images/logo_refill.jpg"
                                    alt={tenant.name}
                                    width={48}
                                    height={48}
                                    className="size-full object-cover"
                                  />
                                ) : (
                                  tenant.name.slice(0, 1).toUpperCase()
                                )}
                              </div>
                              <div className="min-w-0">
                                <h2 className="truncate text-2xl font-medium tracking-tight text-[#f4f3f1]">
                                  {tenant.name}
                                </h2>
                                <p className="text-xs font-medium text-[#c2c2cc]">
                                  @{tenant.slug}
                                </p>
                              </div>
                            </div>

                          </div>

                          {/* Divided Info Panel (Dabbit Widget Style, High Contrast) */}
                          <div className={`${styles.cardInner} mt-6 divide-y divide-white/[0.1] overflow-hidden border border-white/12 bg-[#101013]/95 text-xs`}>
                            <div className="p-3.5">
                              <div className="mb-2 flex items-center justify-between text-[#c2c2cc]">
                                <span className="font-medium">
                                  Horarios de atención
                                </span>
                              </div>
                              <OpeningHoursSummary
                                openingHours={openingHours}
                              />
                            </div>

                            {contactPhone ? (
                              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                                <span className="font-medium text-[#c2c2cc]">
                                  Contacto directo
                                </span>
                                <a
                                  href={`tel:${contactPhone.replace(/[^\d+]/g, "")}`}
                                  className="font-medium text-[#f4f3f1] tabular-nums underline decoration-white/35 underline-offset-4 transition hover:decoration-white"
                                >
                                  {contactPhone}
                                </a>
                              </div>
                            ) : null}

                            {/* Map Loupe Frame */}
                            <div className="p-2">
                              <div className={`${styles.cardInnerInset} relative overflow-hidden ring-1 ring-white/12`}>
                                <div className="relative h-44 w-full bg-[#202024]">
                                  <LocationMapPreview
                                    lat={tenant.lat}
                                    lng={tenant.lng}
                                    name={tenant.name}
                                  />
                                </div>
                                <div className="pointer-events-none absolute inset-x-0 bottom-2.5 z-20 flex justify-center px-3">
                                  <a
                                    href={buildGoogleMapsDirectUrl(
                                      tenant.mapQuery,
                                    )}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="pointer-events-auto inline-flex h-7 items-center gap-2 rounded-full border border-white/20 bg-[#101013]/95 px-3 text-[11px] font-medium text-[#f4f3f1] shadow-lg backdrop-blur-md transition hover:bg-black"
                                    title="Abrir en Google Maps"
                                  >
                                    <span>Cómo llegar</span>
                                    <span className="text-[#c2c2cc]">↗</span>
                                  </a>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>

                        <footer className="mt-6 space-y-3">
                          <a
                            href={storefrontUrl}
                            className={`${styles.primaryAction} inline-flex h-10 w-full items-center justify-center gap-2 bg-[#f4f3f1] px-5 text-sm font-medium text-[#141416] transition duration-200 ease-out hover:bg-white active:scale-[0.98]`}
                          >
                            <span>Ver carta y pedir</span>
                          </a>
                          {directoryTenant?.ownerNotice && (
                            <p className="text-center text-xs text-[#c2c2cc]">
                              {directoryTenant.ownerNotice}
                            </p>
                          )}
                        </footer>
                      </article>
                    );
                  })}
                </div>
              </div>
            )}

            {/* EMPTY STATES */}
            {((isServerSearchActive &&
              products.length === 0 &&
              businesses.length === 0) ||
              (!isServerSearchActive &&
                fallbackFilteredTenants.length === 0)) && (
              <div className="liquid-glass-card rounded-3xl p-12 text-center">
                {tenants.length === 0 ? (
                  <div className="mx-auto max-w-md space-y-4">
                    <p className="text-xl font-medium tracking-tight text-[#f4f3f1]">
                      No hay locales activos disponibles
                    </p>
                    <p className="text-sm text-[#d4d4dc]">
                      Actualmente no hay comercios disponibles para pedir. Si
                      administrás un local, ingresá a tu panel.
                    </p>
                    <Link
                      href="/login"
                      prefetch={false}
                      className="inline-flex h-9 items-center justify-center rounded-full bg-[#f4f3f1] px-5 text-sm font-medium text-[#141416] transition hover:bg-white"
                    >
                      Ir al panel de administración
                    </Link>
                  </div>
                ) : (
                  <div className="mx-auto max-w-md space-y-3">
                    <p className="text-xl font-medium tracking-tight text-[#f4f3f1]">
                      Sin resultados para &ldquo;{searchTerm}&rdquo;
                    </p>
                    <p className="text-sm text-[#d4d4dc]">
                      Probá buscando otro plato, bebida o nombre de comercio.
                    </p>
                    <button
                      type="button"
                      onClick={() => updateSearch("")}
                      className="mt-2 inline-flex h-9 items-center justify-center rounded-full border border-white/20 bg-white/10 px-4 text-xs font-medium text-[#f4f3f1] transition hover:bg-white/15 cursor-pointer"
                    >
                      Restablecer búsqueda
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        </main>

        {/* High-Contrast Dabbit Footer */}
        <footer className="mt-auto flex w-full flex-col items-start justify-between gap-4 border-t border-white/[0.1] bg-[#141416]/95 px-5 py-6 text-xs text-[#c2c2cc] backdrop-blur-xl sm:flex-row sm:items-center sm:px-8 lg:px-10">
          <div className="flex items-center gap-2.5">
            <span className="komanda-logo font-sans text-sm font-normal tracking-tighter text-white normal-case">Komanda</span>
            <span>·</span>
            <span>Plataforma gastronómica y retail</span>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              className="font-medium text-[#d4d4dc] transition hover:text-white"
              href="/about"
            >
              Nosotros
            </Link>
            <Link
              className="komanda-logo font-sans text-sm font-normal tracking-tighter text-white normal-case transition hover:opacity-80"
              href="/login"
              prefetch={false}
            >
              Komanda Business
            </Link>
            <Link
              className="font-medium text-[#d4d4dc] transition hover:text-white"
              href="/para-comercios"
            >
              Para comercios
            </Link>
            <Link
              className="font-medium text-[#d4d4dc] transition hover:text-white"
              href="/privacidad"
            >
              Política de privacidad
            </Link>
          </div>
        </footer>
      </div>
    </div>
  );
}
