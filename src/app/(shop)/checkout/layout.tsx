import type { Metadata } from "next";
import type { ReactNode } from "react";
import { noIndex } from "@/lib/config/public-seo";

export const metadata: Metadata = { robots: noIndex };

export default function CheckoutLayout({ children }: { children: ReactNode }) {
  return children;
}
