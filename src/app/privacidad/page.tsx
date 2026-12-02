import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { permanentRedirect } from "next/navigation";
import { platformUrl, publicPageMetadata } from "@/lib/config/public-seo";

export function generateMetadata(): Metadata {
  return publicPageMetadata(
    platformUrl("/privacidad"),
    "Política de privacidad | Komanda Business",
    "Cómo Komanda Business usa y protege los datos de tu cuenta, incluido el acceso con Google.",
  );
}

export default async function PrivacyPage() {
  if ((await headers()).has("x-komanda-tenant-slug")) {
    permanentRedirect(platformUrl("/privacidad"));
  }

  return (
    <main className="min-h-screen bg-black px-6 py-12 text-[#f4f3f1] sm:px-8">
      <article className="mx-auto max-w-2xl space-y-8 leading-relaxed">
        <header className="space-y-4">
          <Link className="underline" href="/">Komanda</Link>
          <h1 className="text-3xl font-semibold sm:text-4xl">Política de privacidad de Komanda Business</h1>
          <p>Esta política explica cómo Komanda trata los datos de las cuentas que administran comercios en kda.ar.</p>
        </header>

        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Datos que usamos</h2>
          <p>Usamos tu correo electrónico para identificar tu cuenta, y guardamos los datos que ingresás al administrar tu comercio, como el catálogo y los pedidos, para que puedas acceder a ellos desde Komanda Business.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Acceso con Google</h2>
          <p>Si elegís Continuar con Google, recibimos tu dirección de correo, la confirmación de que Google la verificó y un identificador de tu cuenta de Google. Usamos esos datos para iniciar sesión, crear una cuenta de Komanda o vincular tu cuenta existente. No solicitamos acceso a Gmail, Drive ni tus contactos, ni usamos estos datos para publicidad.</p>
          <p>El uso de la información que recibimos de Google cumple con la <a className="underline" href="https://developers.google.com/terms/api-services-user-data-policy">Política de Datos del Usuario de los Servicios de las APIs de Google</a>, incluidos sus requisitos de uso limitado.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Proveedores y seguridad</h2>
          <p>Usamos proveedores de autenticación, alojamiento y bases de datos para prestar el servicio. Protegemos el acceso a los datos mediante conexiones HTTPS y controles de acceso. Ningún método de transmisión o almacenamiento garantiza seguridad absoluta.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Conservación y eliminación</h2>
          <p>Conservamos los datos mientras sean necesarios para mantener tu cuenta y prestar el servicio, o durante el plazo exigido por ley. Si querés consultar, corregir o solicitar la eliminación de tus datos o tu cuenta, escribinos a <a className="break-all underline" href="mailto:komandabusiness.tech@gmail.com">komandabusiness.tech@gmail.com</a>.</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-xl font-semibold">Menores y cambios en esta política</h2>
          <p>Komanda Business no está dirigido a menores de 13 años. Si descubrimos que un menor de esa edad nos proporcionó datos personales, los eliminaremos. Publicaremos en esta página los cambios a esta política.</p>
        </section>
      </article>
    </main>
  );
}
