import Image from "next/image";
import type { ReactNode } from "react";

export default function AccessLayout({ children }: { children: ReactNode }) {
  return (
    <main className="relative isolate grid min-h-dvh place-items-center bg-background-full px-4 py-8 text-text-primary sm:px-8">
      <div aria-hidden className="pointer-events-none fixed inset-0 -z-10">
        <Image
          src="/images/business-access-bg.png"
          alt=""
          fill
          sizes="100vw"
          loading="eager"
          className="object-cover brightness-75"
        />
      </div>
      {children}
    </main>
  );
}
