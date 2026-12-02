"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { TenantAdminNavItem } from "@/app/(admin)/admin/businesses/[tenantSlug]/TenantAdminNav";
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

type Box = { left: number; top: number; right: number; bottom: number };

function boxPath({ left, top, right, bottom }: Box) {
  return `M ${left} ${top} H ${right} V ${bottom} H ${left} Z`;
}

export function BusinessWelcome({ tenantId, items }: {
  tenantId: string;
  items: TenantAdminNavItem[];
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
    <BusinessTour tenantId={tenantId} items={items} onClose={() => setVisible(false)} />
  );
}

function BusinessTour({ tenantId, items, onClose }: {
  tenantId: string;
  items: TenantAdminNavItem[];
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
  const [areaIndex, setAreaIndex] = useState(0);
  const [areas, setAreas] = useState<HTMLElement[]>([]);
  const [navigating, startNavigation] = useTransition();
  const item = steps[step];
  const currentRoute = matches(item, pathname);
  const index = areaIndex < 0 ? Math.max(0, areas.length - 1) : areaIndex;
  const area = currentRoute ? areas[index] : undefined;
  const hasNextArea = currentRoute && index + 1 < areas.length;
  const hasNext = hasNextArea || step + 1 < steps.length;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    nextButtonRef.current?.focus({ preventScroll: true });
    return () => dialog.close();
  }, []);

  useLayoutEffect(() => {
    const content = document.querySelector("[data-business-tour-content]");
    if (!content) return;
    let frame = 0;
    function readAreas() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const found = currentRoute && content
          ? Array.from(content.querySelectorAll<HTMLElement>("[data-business-tour-area]"))
            .filter((element) => element.getClientRects().length > 0)
          : [];
        setAreas((previous) =>
          previous.length === found.length && previous.every((entry, i) => entry === found[i])
            ? previous
            : found,
        );
      });
    }
    const observer = new MutationObserver(readAreas);
    observer.observe(content, { childList: true, subtree: true });
    readAreas();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [currentRoute, pathname]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const panel = panelRef.current;
    if (!dialog || !panel) return;

    const content = document.querySelector("[data-business-tour-content]");
    const target = currentRoute
      ? area ?? content?.querySelector("main > header, main h1") ?? content?.querySelector("[data-business-tour-heading]")
      : null;
    let frame = 0;

    function position() {
      if (!dialog || !panel) return;
      const width = dialog.clientWidth;
      const height = dialog.clientHeight;
      const edge = 12;
      const maxTop = Math.max(edge, height - panel.offsetHeight - edge);
      const bounds = target?.getBoundingClientRect();
      let cutout = { left: 0, right: 0, top: 0, bottom: 0 };
      let left = (width - panel.offsetWidth) / 2;
      let top = (height - panel.offsetHeight) / 2;
      if (bounds && bounds.width > 2 && bounds.height > 2) {
        cutout = {
          left: Math.max(0, bounds.left - 4),
          right: Math.min(width, bounds.right + 4),
          top: Math.max(0, bounds.top - 4),
          bottom: Math.min(height, bounds.bottom + 4),
        };
        const freeRight = width - cutout.right;
        if (freeRight >= panel.offsetWidth + 2 * edge) {
          left = cutout.right + edge;
          top = cutout.top;
        } else {
          left = Math.min(width - panel.offsetWidth - edge, Math.max(edge, cutout.left));
          const above = cutout.top - panel.offsetHeight - edge;
          const below = cutout.bottom + edge;
          if (below <= maxTop) top = below;
          else if (above >= edge) top = above;
          else {
            top = maxTop;
            cutout.bottom = Math.min(cutout.bottom, top - edge);
          }
        }
        if (cutout.bottom <= cutout.top || cutout.right <= cutout.left) {
          cutout = { left: 0, right: 0, top: 0, bottom: 0 };
        }
      }
      dialog.style.setProperty("--tour-mask", `path(evenodd, "${boxPath({ left: 0, top: 0, right: width, bottom: height })} ${boxPath(cutout)}")`);
      dialog.style.setProperty("--tour-panel-position", `translate(${left}px, ${Math.min(Math.max(edge, top), maxTop)}px)`);
    }

    function schedulePosition() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(position);
    }

    if (area) {
      area.scrollIntoView({
        block: area.getBoundingClientRect().height > dialog.clientHeight - panel.offsetHeight - 32 ? "start" : "center",
        inline: "nearest",
      });
    }
    position();
    const resize = new ResizeObserver(schedulePosition);
    resize.observe(dialog);
    resize.observe(panel);
    if (target) resize.observe(target);
    document.addEventListener("scroll", schedulePosition, true);
    return () => {
      document.removeEventListener("scroll", schedulePosition, true);
      cancelAnimationFrame(frame);
      resize.disconnect();
    };
  }, [area, currentRoute, pathname]);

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

  function visit(nextStep: number, nextArea: number) {
    if (navigating) return;
    dialogRef.current?.setAttribute("data-moving", "");
    setAreaIndex(nextArea);
    if (nextStep === step) return;
    setAreas([]);
    setStep(nextStep);
    const destination = steps[nextStep].href;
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
      <div ref={panelRef} className={styles.panel}>
        <div aria-live="polite" aria-atomic="true">
          <p className="text-xs text-neutral-600">
            {item.label} · {step + 1} de {steps.length}
            {areas.length > 1 && ` · Área ${index + 1} de ${areas.length}`}
          </p>
          <h2 id={headingId} className="my-1 text-lg font-semibold">{area?.dataset.businessTourArea ?? item.label}</h2>
          <p id={descriptionId} className="text-sm">
            {area?.dataset.businessTourDescription ??
              descriptions[item.href.slice(items[0].href.length + 1)]}
          </p>
        </div>
        <div className={styles.actions}>
          <button type="button" className={styles.secondary} onClick={onClose}>Cerrar</button>
          {(step > 0 || index > 0) && (
            <button type="button" className={styles.secondary} aria-disabled={navigating} onClick={() => {
              if (index > 0) visit(step, index - 1);
              else visit(step - 1, -1);
            }}>Anterior</button>
          )}
          <button ref={nextButtonRef} type="button" className={styles.primary} aria-disabled={navigating} onClick={() => {
            if (navigating) return;
            if (hasNextArea) visit(step, index + 1);
            else if (hasNext) visit(step + 1, 0);
            else onClose();
          }}>
            {hasNext ? "Siguiente" : "Finalizar"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
