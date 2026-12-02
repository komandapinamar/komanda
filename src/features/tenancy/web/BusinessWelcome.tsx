"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { claimBusinessWelcome } from "./claim-business-welcome";

const descriptions: Record<string, string> = {
  "": "Consultá el resumen de actividad de tu negocio.",
  analytics: "Explorá tus ventas y compará resultados por período.",
  orders: "Revisá las operaciones y seguí el estado de cada pedido.",
  catalog: "Creá categorías y publicá los productos que ofrecés.",
  discounts: "Configurá descuentos y promociones para tus clientes.",
  settings: "Gestioná los datos del negocio, los horarios y las integraciones de cobro.",
  members: "Administrá las personas que tienen acceso al negocio y sus roles.",
};

export function BusinessWelcome({ tenantId, items, onboarding }: {
  tenantId: string;
  items: { href: string; label: string }[];
  onboarding: boolean;
}) {
  const router = useRouter();
  const claim = useRef<Promise<boolean> | null>(null);
  const [step, setStep] = useState<number | "welcome" | null>(null);
  useEffect(() => {
    let mounted = true;
    claim.current ??= claimBusinessWelcome(tenantId);
    claim.current.then(first => {
      if (mounted && first) setStep("welcome");
    }).catch(() => {});
    return () => { mounted = false; };
  }, [tenantId]);

  if (step === null) return null;
  const catalog = items.find(item => item.href.endsWith("/catalog"));
  const activate = onboarding && catalog;
  const item = typeof step === "number" ? items[step] : null;
  function visit(index: number) {
    setStep(index);
    router.push(items[index].href);
  }
  const button = "rounded-lg px-3 py-2 font-semibold hover:bg-neutral-100";
  return (
    <aside aria-label="Recorrido de Komanda Business" className="fixed inset-x-3 bottom-4 z-50 mx-auto max-w-sm rounded-2xl border border-neutral-200 bg-white p-5 text-neutral-900 shadow-xl sm:left-auto sm:right-6 sm:bottom-6">
      <div aria-live="polite" aria-atomic="true">
        {item && typeof step === "number" && <p className="text-xs text-neutral-600">Recorrido · {step + 1} de {items.length}</p>}
        <h2 className="my-1 text-lg font-semibold">{item?.label ?? (activate ? "Completa tu cuenta para activar tu cuenta" : "Bienvenido a Komanda Business")}</h2>
        <p className="text-sm">{item ? descriptions[item.href.slice(('/admin/' + tenantId).length + 1)] : activate
          ? "Publicá tu primer producto para activar el negocio. Para cobrar online necesitás conectar Mercado Pago."
          : "Conocé las secciones que podés usar en tu negocio."}</p>
      </div>
      <div className="mt-4 flex flex-wrap gap-1 text-sm">
        {step === "welcome" && activate && <button className={button} onClick={() => visit(items.indexOf(catalog))}>Subir primer producto</button>}
        {typeof step === "number" && step > 0 && <button className={button} onClick={() => visit(step - 1)}>Anterior</button>}
        <button className="rounded-lg bg-neutral-900 px-3 py-2 font-semibold text-white" onClick={() => {
          if (step === "welcome") visit(0);
          else if (step + 1 < items.length) visit(step + 1);
          else setStep(null);
        }}>{step === "welcome" ? "Iniciar recorrido" : step + 1 === items.length ? "Finalizar" : "Siguiente"}</button>
        <button className={button} onClick={() => setStep(null)}>Cerrar</button>
      </div>
    </aside>
  );
}
