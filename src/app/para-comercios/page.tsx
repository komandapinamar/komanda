import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { headers } from "next/headers";
import { permanentRedirect } from "next/navigation";
import { DirectoryHeader } from "@/features/directory/web/DirectoryHeader";
import { platformUrl, publicPageMetadata } from "@/lib/config/public-seo";

const title = "Sistema de pedidos online para restaurantes en Argentina";
const description = "Con Komanda podés publicar tu carta QR, recibir pedidos, cobrar con Mercado Pago y enviar las comandas a cocina. Para restaurantes, cafés y bares.";

export function generateMetadata(): Metadata {
  const metadata = publicPageMetadata(platformUrl("/para-comercios"), `${title} | Komanda`, description);
  return {
    ...metadata,
    openGraph: {
      ...metadata.openGraph,
      images: [{ url: platformUrl("/images/about-service.webp"), alt: "Mostrador de un local gastronómico durante el servicio" }],
    },
  };
}

const orderSteps = [
  { title: "Publicá tu carta QR", detail: "Cargá los platos, precios y opciones de tu menú. Compartí el enlace de tu carta o mostrá el QR en el local." },
  { title: "Recibí el pedido y cobrá", detail: "El cliente elige desde el celular. Una vez conectado Mercado Pago, puede pagar el pedido online." },
  { title: "Mandá la comanda a cocina", detail: "El equipo ve qué preparar y marca el pedido como listo. El cliente puede seguir el estado desde su celular." },
];

const questions = [
  { question: "¿Mis clientes tienen que descargar una app?", answer: "Pueden abrir la carta desde el navegador del celular con un QR o un enlace directo." },
  { question: "¿Puedo recibir pedidos desde el mostrador?", answer: "Sí. Komanda tiene un punto de venta para que el equipo cargue pedidos en el mostrador." },
  { question: "¿Cómo cobro los pedidos online?", answer: "Conectá la cuenta de Mercado Pago de tu comercio desde Komanda Business para habilitar el cobro online." },
  { question: "¿Cómo le llega el pedido a cocina?", answer: "El pedido entra al tablero con los productos y sus opciones. Cocina puede actualizar el estado durante la preparación." },
  { question: "¿Puedo avisar cuándo está listo el pedido?", answer: "El cliente puede abrir su enlace de seguimiento para ver cuándo el pedido está listo para retirar." },
  { question: "¿Puedo cambiar los precios y las opciones de la carta?", answer: "Sí. Desde Komanda Business podés actualizar los precios, las categorías y las opciones de tus productos." },
];

export default async function ForBusinessesPage() {
  if ((await headers()).has("x-komanda-tenant-slug")) {
    permanentRedirect(platformUrl("/para-comercios"));
  }

  return (
    <div className="min-h-screen bg-black text-[#f4f3f1]">
      <a href="#contenido" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-black focus:p-4">
        Saltar al contenido
      </a>
      <DirectoryHeader />
      <main id="contenido" tabIndex={-1} className="mx-auto max-w-7xl px-6 md:px-8">
        <section className="grid items-center gap-8 pb-16 pt-12 lg:grid-cols-2 lg:py-24" aria-labelledby="titulo">
          <div>
            <h1 id="titulo" className="max-w-2xl text-balance text-4xl font-semibold tracking-tight md:text-5xl">
              {title}
            </h1>
            <p className="mt-4 max-w-2xl text-pretty text-lg text-[#c2c2cc]">
              Conectá tu carta QR con el mostrador y la cocina para seguir cada pedido desde que entra hasta que se entrega.
            </p>
            <Link href="/register" prefetch={false} className="mt-6 inline-block rounded-xl bg-white px-3 py-2 text-base font-semibold text-black focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
              Creá la carta de tu local
            </Link>
          </div>
          <Image
            src="/images/about-service.webp"
            alt="Mostrador de un local gastronómico durante el servicio"
            width={800}
            height={600}
            sizes="(min-width: 1024px) 50vw, 100vw"
            className="aspect-[4/3] w-full rounded-3xl object-cover"
          />
        </section>

        <section className="rounded-3xl bg-[#181818] p-6 md:p-8" aria-labelledby="como-funciona">
          <h2 id="como-funciona" className="text-balance text-3xl font-semibold">Cómo funciona un pedido</h2>
          <ol className="mt-6 grid gap-6 md:grid-cols-3">
            {orderSteps.map(({ title, detail }) => (
              <li key={title}>
                <h3 className="text-xl font-semibold">{title}</h3>
                <p className="mt-2 text-pretty text-[#c2c2cc]">{detail}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="py-16 md:py-24" aria-label="Seguimiento de pedidos">
          <p className="max-w-2xl text-balance text-4xl font-semibold tracking-tight md:text-5xl">
            Cada pedido llega a cocina con sus opciones.<br />
            Desde caja ves cuándo está listo.
          </p>
        </section>

        <section className="pb-16 md:pb-24" aria-labelledby="preguntas">
          <h2 id="preguntas" className="text-3xl font-semibold">Preguntas sobre Komanda</h2>
          <dl className="mt-6 grid gap-6 md:grid-cols-2">
            {questions.map(({ question, answer }) => (
              <div key={question} className="rounded-3xl bg-[#181818] p-6">
                <dt className="text-lg font-semibold">{question}</dt>
                <dd className="mt-2 text-pretty text-[#c2c2cc]">{answer}</dd>
              </div>
            ))}
          </dl>
          <Link href="/register" prefetch={false} className="mt-8 inline-block rounded-xl bg-white px-3 py-2 text-base font-semibold text-black focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
            Creá la carta de tu local
          </Link>
        </section>
      </main>
      <footer className="mx-auto flex max-w-7xl flex-wrap gap-4 px-6 pb-8 text-sm text-[#c2c2cc] md:px-8">
        <Link href="/about" className="underline underline-offset-4">Sobre Komanda</Link>
        <Link href="/" className="underline underline-offset-4">Ver comercios</Link>
        <Link href="/login" prefetch={false} className="underline underline-offset-4">Entrar a Komanda Business</Link>
      </footer>
    </div>
  );
}
