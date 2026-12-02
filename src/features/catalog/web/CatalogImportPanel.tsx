"use client";

import { useState, type FormEvent } from "react";
import { maxImportProducts, type CatalogImportRow } from "@/features/catalog/domain/catalog-import";
import styles from "./CatalogLayout.module.css";
import { readMenuFile } from "./read-menu-file";

const template = "Categoría;Producto;Precio;Descripción\r\nBebidas;Limonada;3500,00;Limonada casera\r\n";

export function CatalogImportPanel({
  importRows, notify,
}: {
  notify: (message: string) => void;
  importRows: (rows: CatalogImportRow[]) => Promise<{ imported: number; skipped: number }>;
}) {
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const file = new FormData(form).get("menu");
    if (!(file instanceof File) || !file.size) {
      notify("Elegí un archivo con productos para importar.");
      return;
    }
    setBusy(true);

    try {
      const { imported, skipped } = await importRows(await readMenuFile(file));
      notify(`Productos importados como borrador: ${imported}. Omitidos por nombre repetido: ${skipped}.`);
      form.reset();
    } catch (error) {
      notify(error instanceof Error ? error.message : "No se pudo importar el menú.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="rounded-lg border border-separator-border px-4 py-2"
      onKeyDown={event => {
        if (event.key === "Escape" && event.currentTarget.open) {
          event.currentTarget.open = false;
          event.currentTarget.querySelector("summary")?.focus();
        }
      }}>
      <summary className="cursor-pointer text-sm font-semibold text-text-primary">
        Importar menú
      </summary>
      <form onSubmit={submit} className={`${styles.importForm} space-y-3 text-sm`}>
        <p className="text-pretty text-text-secondary">
          Subí un archivo Excel (.xlsx) o CSV con hasta {maxImportProducts} productos.
          Usá las columnas Categoría, Producto y Precio en pesos. Descripción es opcional.
          Los productos nuevos quedan como borradores.
        </p>
        <a
          className="inline-block text-text-primary underline"
          download="plantilla-menu.csv"
          href={`data:text/csv;charset=utf-8,${encodeURIComponent("\uFEFF" + template)}`}
        >
          Descargar plantilla CSV
        </a>
        <div className="flex flex-wrap items-center gap-3">
          <input
            aria-label="Archivo del menú"
            type="file"
            name="menu"
            accept=".csv,.xlsx"
            required
            disabled={busy}
            className="min-w-0 max-w-full text-text-primary file:mr-3 file:cursor-pointer"
          />
          <button
            type="submit"
            disabled={busy}
            className="button-press-motion cursor-pointer rounded-lg bg-button-primary px-3 py-2 font-semibold text-text-white disabled:cursor-wait disabled:opacity-60"
          >
            {busy ? "Importando…" : "Importar productos"}
          </button>
        </div>
      </form>
    </details>
  );
}
