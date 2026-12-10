import Image from "next/image";
import Link from "next/link";
import type { CSSProperties } from "react";
import { DirectoryHeader } from "@/features/directory/web/DirectoryHeader";
import borderStyles from "./ViewportBorder.module.css";
import styles from "./About.module.css";

const manifesto = "En pleno servicio, tu equipo tiene que saber qué entró, qué falta y qué ya puede entregar.";

const chapters = [
  {
    label: "21:14",
    title: "Una fugazzeta sin aceitunas.",
    description:
      "Es viernes. Tomás el pedido en el mostrador, imprimís la comanda y la colgás en el pase. Entran dos pedidos más y el papel queda tapado detrás de otro.",
  },
  {
    label: "21:29",
    title: "«¿Ya salió la fugazzeta?»",
    description:
      "El cliente ya está en la puerta. Revisás el pase y la comanda no aparece. La cocina no sabe si arrancarla o si alguien ya la hizo. Si la vuelven a preparar, puede salir dos veces. Si esperan, el cliente también.",
  },
  {
    label: "Con Komanda",
    title: "El papel se puede perder. El pedido sigue en el tablero.",
    description:
      "Desde caja podés buscar la comanda y ver si ya la están preparando. La aclaración «sin aceitunas» sigue en el pedido. Cuando cocina lo marca como listo, el cliente puede verlo desde el teléfono.",
  },
];

const adoption = [
  { label: "Sistema de punto de venta en la nube", share: 76 },
  { label: "Sistema de punto de venta tradicional", share: 23 },
  { label: "Sin sistema de punto de venta", share: 1 },
];

export function AboutView() {
  return (
    <div className={styles.page} lang="es-AR">
      <a href="#contenido" className={styles.skipLink}>Saltar al contenido</a>
      <DirectoryHeader currentPage="about" />
      <div className={borderStyles.viewportBorder} aria-hidden="true" />

      <main id="contenido" tabIndex={-1} className={styles.frame}>
        <section className={styles.hero}>
          <div className={styles.photo}>
            <Image
              src="/images/about-service.webp"
              alt="Mostrador de una pizzería de noche, con estelas de luz en el pase de pedidos."
              fill
              sizes="100vw"
              preload
            />
          </div>
          <p className={`komanda-logo ${styles.heroBrand}`}>Komanda Business</p>
          <h1 className={styles.heroTitle}>
            <span>Encargate de lo importante,</span>{" "}
            <span>de las comandas nos encargamos nosotros</span>
          </h1>
          <a href="#el-pedido" className={`${styles.scrollLink} liquid-glass-pill`}>
            Seguí un pedido <span aria-hidden="true">↓</span>
          </a>
        </section>

        <section className={`${styles.wrap} ${styles.manifesto} ${styles.snapPanel}`} aria-labelledby="idea">
          <h2 id="idea">
            {manifesto.split(" ").map((word, index) => (
              <span key={index} style={{ "--word-index": index } as CSSProperties}>
                {word}{" "}
              </span>
            ))}
          </h2>
          <p className={styles.chapterCopy}>
            Entre recibir mercadería, cobrar y cubrir un faltazo, a quien lleva
            el local le queda poco tiempo para configurar un sistema. Por eso
            Komanda está pensado para empezar rápido: cargás lo que vendés,
            compartís tu carta por QR y podés empezar a recibir pedidos.
          </p>
        </section>

        <section
          className={`${styles.wrap} ${styles.journey}`}
          aria-labelledby="pedido-titulo"
        >
          <div id="el-pedido" className={`${styles.sectionHeading} ${styles.journeyHeading}`}>
            <h2 id="pedido-titulo">Del pedido al retiro</h2>
          </div>

          <div className={styles.journeyGrid}>
            <figure className={styles.ticketPhoto}>
              {/* Betül Üstün / Pexels, photo 37539842. */}
              <div className={styles.ticketScene}>
                <Image
                  src="/images/about-printed-orders.webp"
                  alt="Una mano coloca la comanda impresa en el riel de la cocina."
                  fill
                  sizes="(min-width: 896px) 48vw, 90vw"
                />
                <div aria-hidden="true" className={styles.ticketBackdrop} />
                <div aria-hidden="true" className={styles.ticketHand} />
              </div>
            </figure>

            <ol className={styles.chapters}>
              {chapters.map((chapter) => (
                <li key={chapter.label} className={styles.chapter}>
                  <div data-reveal>
                    <p className={styles.eyebrow}>{chapter.label}</p>
                    <h3>{chapter.title}</h3>
                    <p className={styles.chapterCopy}>{chapter.description}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className={`${styles.wrap} ${styles.beforeShift} ${styles.snapPanel}`} aria-labelledby="antes-de-abrir">
          <h2 id="antes-de-abrir">Antes de levantar la persiana</h2>
          <dl>
            <div>
              <dt>Dejá lista la carta</dt>
              <dd>Desde Business podés cambiar un precio, subir la foto del especial y marcar qué productos hay disponibles.</dd>
            </div>
            <div>
              <dt>Decidí qué sale en papel</dt>
              <dd>La cocina necesita las cantidades y las aclaraciones. El mostrador, el comprobante. Podés asignar una impresora para cada destino.</dd>
            </div>
            <div>
              <dt>Abrí la caja</dt>
              <dd>Registrá el efectivo con el que arrancás. Al cerrar el turno, comparás lo que quedó en el cajón con los movimientos de caja.</dd>
            </div>
          </dl>
        </section>

        <section className={`${styles.wrap} ${styles.adoption} ${styles.snapPanel}`} aria-labelledby="adopcion">
          <div>
            <h2 id="adopcion">La caja ya cambió en muchos locales.</h2>
            <p className={styles.chapterCopy}>
              En una encuesta a más de 600 responsables de restaurantes de
              servicio completo de Estados Unidos, el 76% usaba un sistema en
              la nube y el 23% seguía con uno tradicional. La encuesta no mide
              cuántos de esos locales imprimen comandas.
            </p>
          </div>
          <figure className={styles.adoptionChart}>
            <figcaption>Qué sistema de punto de venta usaban</figcaption>
            <dl>
              {adoption.map(({ label, share }) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd><strong>{share}%</strong><span aria-hidden="true" style={{ "--share": `${share}%` } as CSSProperties} /></dd>
                </div>
              ))}
            </dl>
            <p>
              <a href="https://marketingdev.touchbistro.com/wp-content/uploads/2024/01/2024-State-of-Restaurants-Report.pdf#page=41">
                TouchBistro y Maru/Matchbox, State of Restaurants 2024
              </a>{" "}· Encuesta realizada en junio de 2023.
            </p>
          </figure>
        </section>

        <section className={`${styles.wrap} ${styles.closing} ${styles.snapPanel}`} aria-labelledby="sumar-local">
          <div data-reveal>
            <h2 id="sumar-local">Empezá por tu carta.</h2>
            <p className="text-pretty text-lg">
              Cargá lo que vendés, armá tu menú y compartí el QR en el local.
            </p>
            <Link href="/register" prefetch={false} className={styles.primaryLink}>
              Sumar mi comercio <span aria-hidden="true">↗</span>
            </Link>
          </div>
        </section>
        <section className={`${styles.wrap} ${styles.pricing}`} aria-labelledby="precios">
          <h2 id="precios">Precios</h2>
          <p data-reveal><strong>3%</strong> del bruto registrado en caja.</p>
        </section>
      </main>

      <footer className={`${styles.wrap} ${styles.footer}`}>
        <Link href="/" className="komanda-logo text-2xl">Komanda</Link>
        <nav aria-label="Más de Komanda">
          <Link href="/">Ver comercios</Link>
          <Link href="/para-comercios">Para comercios</Link>
          <Link href="/login" prefetch={false}>Entrar a Business</Link>
        </nav>
      </footer>
    </div>
  );
}
