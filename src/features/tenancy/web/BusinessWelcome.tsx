"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { TenantAdminNavItem } from "@/app/(admin)/admin/[tenantId]/TenantAdminNav";
import { markBusinessTourSeen, shouldShowBusinessTour } from "./business-tour.actions";
import styles from "./BusinessWelcome.module.css";

const descriptions: Record<string, string> = {
  "": "Consultá el resumen de actividad de tu negocio.",
  analytics: "Explorá tus ventas y compará resultados por período.",
  orders: "Revisá las operaciones y seguí el estado de cada pedido.",
  catalog: "Creá categorías y publicá los productos que ofrecés.",
  discounts: "Configurá descuentos y promociones para tus clientes.",
  settings: "Gestioná los datos del negocio, los horarios y las integraciones de cobro.",
  members: "Administrá las personas que tienen acceso al negocio y sus roles.",
};

function matches(item: TenantAdminNavItem, pathname: string) {
  return (item.activePaths ?? [item.href]).some(
    (path) => pathname === path || (!item.exact && pathname.startsWith(path + "/")),
  );
}

function visibleBox(element: Element | null, width: number, height: number, padding: number) {
  const rect = element?.getBoundingClientRect();
  if (!rect || rect.width < 2 || rect.height < 2) return null;
  const left = Math.max(0, rect.left - padding);
  const top = Math.max(0, rect.top - padding);
  const right = Math.min(width, rect.right + padding);
  const bottom = Math.min(height, rect.bottom + padding);
  return right > left && bottom > top ? { left, top, right, bottom } : null;
}

function boxPath(box: NonNullable<ReturnType<typeof visibleBox>> | null) {
  const { left, top, right, bottom } = box ?? { left: 0, top: 0, right: 0, bottom: 0 };
  return `M ${left} ${top} H ${right} V ${bottom} H ${left} Z`;
}

export function BusinessWelcome({ tenantId, items, onboarding }: {
  tenantId: string;
  items: TenantAdminNavItem[];
  onboarding: boolean;
}) {
  const check = useRef<Promise<boolean> | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    let mounted = true;
    check.current ??= shouldShowBusinessTour(tenantId);
    check.current.then((show) => {
      if (mounted && show) setVisible(true);
    }).catch(() => { /* The tour is checked again on the next visit. */ });
    return () => { mounted = false; };
  }, [tenantId]);

  return visible && items.length > 0 && (
    <BusinessTour
      tenantId={tenantId}
      items={items}
      onboarding={onboarding}
      onClose={() => setVisible(false)}
    />
  );
}

function BusinessTour({ tenantId, items, onboarding, onClose }: {
  tenantId: string;
  items: TenantAdminNavItem[];
  onboarding: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const headingId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const nextButtonRef = useRef<HTMLButtonElement>(null);
  const [steps] = useState(() => {
    const start = Math.max(0, items.findIndex((item) => matches(item, pathname)));
    return [...items.slice(start), ...items.slice(0, start)];
  });
  const [step, setStep] = useState(0);
  const [navigating, startNavigation] = useTransition();
  const item = steps[step];
  const catalog = steps.findIndex(({ href }) => href === `/admin/${tenantId}/catalog`);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    nextButtonRef.current?.focus({ preventScroll: true });
    return () => dialog.close();
  }, []);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const panel = panelRef.current;
    if (!dialog || !panel) return;

    const link = document.querySelector(`[data-business-tour-link="${CSS.escape(item.href)}"]`);
    const content = document.querySelector("[data-business-tour-content]");
    let frame = 0;

    function position() {
      if (!dialog || !panel) return;
      const width = dialog.clientWidth;
      const height = dialog.clientHeight;
      const anchor = visibleBox(link, width, height, 3);
      const pageHeading = matches(item, pathname)
        ? visibleBox(content?.querySelector("main h1") ?? null, width, height, 4)
          ?? visibleBox(content?.querySelector("[data-business-tour-heading]") ?? null, width, height, 4)
        : null;
      dialog.style.setProperty("--tour-mask", `path(evenodd, "${boxPath({ left: 0, top: 0, right: width, bottom: height })} ${boxPath(anchor)} ${boxPath(pageHeading)}")`);
      if (anchor) {
        dialog.style.setProperty("--spotlight-left", `${anchor.left}px`);
        dialog.style.setProperty("--spotlight-top", `${anchor.top}px`);
        dialog.style.setProperty("--spotlight-width", `${anchor.right - anchor.left}px`);
        dialog.style.setProperty("--spotlight-height", `${anchor.bottom - anchor.top}px`);
      }
      dialog.dataset.anchored = String(Boolean(anchor));

      const edge = 12;
      const nextToAnchor = anchor && width - anchor.right >= panel.offsetWidth + edge * 2;
      const left = nextToAnchor ? anchor.right + edge : (width - panel.offsetWidth) / 2;
      const nearTop = anchor ? anchor.top : (height - panel.offsetHeight) / 2;
      const maxTop = Math.max(edge, height - panel.offsetHeight - edge);
      const overlapsHeading = pageHeading
        && left < pageHeading.right && left + panel.offsetWidth > pageHeading.left
        && nearTop < pageHeading.bottom && nearTop + panel.offsetHeight > pageHeading.top;
      const preferredTop = overlapsHeading ? pageHeading.bottom + edge : nearTop;
      const top = Math.min(Math.max(edge, preferredTop), maxTop);
      dialog.style.setProperty("--tour-panel-position", `translate(${left}px, ${top}px)`);
    }

    function schedulePosition() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(position);
    }

    link?.scrollIntoView({ block: "nearest", inline: "nearest" });
    position();
    const resize = new ResizeObserver(schedulePosition);
    resize.observe(dialog);
    resize.observe(panel);
    if (link) resize.observe(link);
    if (content) resize.observe(content);
    document.addEventListener("scroll", schedulePosition, true);
    return () => {
      document.removeEventListener("scroll", schedulePosition, true);
      cancelAnimationFrame(frame);
      resize.disconnect();
    };
  }, [item, pathname]);

  useEffect(() => {
    let frame = 0;
    function acknowledge() {
      cancelAnimationFrame(frame);
      if (document.visibilityState !== "visible") return;
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          if (!dialogRef.current?.open || document.visibilityState !== "visible") return;
          document.removeEventListener("visibilitychange", acknowledge);
          void markBusinessTourSeen(tenantId).catch(() => {
            // A failed write leaves the tour eligible for the next visit.
          });
        });
      });
    }
    acknowledge();
    document.addEventListener("visibilitychange", acknowledge);
    return () => {
      document.removeEventListener("visibilitychange", acknowledge);
      cancelAnimationFrame(frame);
    };
  }, [tenantId]);

  function visit(index: number) {
    if (navigating) return;
    dialogRef.current?.setAttribute("data-moving", "");
    setStep(index);
    const destination = steps[index].href;
    if (destination !== pathname) startNavigation(() => router.push(destination));
  }

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby={headingId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className={styles.scrim} aria-hidden="true" />
      <div className={styles.spotlight} aria-hidden="true" />
      <div ref={panelRef} className={styles.panel}>
        <div aria-live="polite" aria-atomic="true">
          <p className="text-xs text-neutral-600">Recorrido · {step + 1} de {steps.length}</p>
          <h2 id={headingId} className="my-1 text-lg font-semibold">{item.label}</h2>
          <p id={descriptionId} className="text-sm">
            {descriptions[item.href.slice(`/admin/${tenantId}/`.length)]}
          </p>
          {onboarding && step === 0 && catalog >= 0 && (
            <p className="mt-2 text-sm">
              Publicá tu primer producto para activar el negocio. Para cobrar online necesitás conectar Mercado Pago.
            </p>
          )}
        </div>
        <div className={styles.actions}>
          <button type="button" className={styles.secondary} onClick={onClose}>Cerrar</button>
          {onboarding && step === 0 && catalog > 0 && (
            <button type="button" className={styles.secondary} aria-disabled={navigating} onClick={() => visit(catalog)}>
              Subir primer producto
            </button>
          )}
          {step > 0 && (
            <button type="button" className={styles.secondary} aria-disabled={navigating} onClick={() => visit(step - 1)}>Anterior</button>
          )}
          <button ref={nextButtonRef} type="button" className={styles.primary} aria-disabled={navigating} onClick={() => {
            if (navigating) return;
            if (step + 1 < steps.length) visit(step + 1);
            else onClose();
          }}>
            {step + 1 < steps.length ? "Siguiente" : "Finalizar"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
