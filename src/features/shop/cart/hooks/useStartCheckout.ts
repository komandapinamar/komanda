"use client";

import { useCallback, useRef } from "react";
import { useRouter } from "next/navigation";

import type { OfficialCart } from "@/types/types";

export type BeginCheckout = () => Promise<OfficialCart | null>;

/**
 * Entry point compartido por las superficies del storefront para iniciar el
 * checkout con un solo toque: sincroniza el carrito local con el backend y,
 * si eso tiene éxito, navega a la pantalla de pago.
 */
export function useStartCheckout(beginCheckout?: BeginCheckout) {
  const router = useRouter();
  const isStartingRef = useRef(false);

  return useCallback(async () => {
    if (!beginCheckout || isStartingRef.current) return;
    isStartingRef.current = true;
    try {
      const cart = await beginCheckout();
      if (!cart) return;
      router.push("/checkout/pay");
    } finally {
      isStartingRef.current = false;
    }
  }, [beginCheckout, router]);
}
