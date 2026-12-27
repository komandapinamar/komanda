"use client";

import { useState, type FormEvent } from "react";
import { RiDownloadLine, RiFileExcel2Line, RiUpload2Line } from "@remixicon/react";
import { Button, ButtonLink } from "@/components/base/buttons/button";
import { maxImportProducts, type CatalogImportRow } from "@/features/catalog/domain/catalog-import";
import { CatalogDialog } from "./CatalogDialog";
import { readMenuFile } from "./read-menu-file";

const template = "Categoría;Producto;Precio;Descripción\r\nBebidas;Limonada;3500,00;Limonada casera\r\n";

export function CatalogImportPanel({
  importRows, notify,
}: {
  notify: (message: string) => void;
  importRows: (rows: CatalogImportRow[]) => Promise<{ imported: number; skipped: number }>;
}) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function close() {
    setOpen(false);
    setError(null);
    setFile(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!file?.size) {
      setError("Elegí un archivo con productos para importar.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { imported, skipped } = await importRows(await readMenuFile(file));
      close();
      const result = imported === 1 ? "Se creó 1 borrador." : `Se crearon ${imported} borradores.`;
      const duplicates = skipped === 1 ? "Se omitió 1 producto repetido." : `Se omitieron ${skipped} productos repetidos.`;
      notify(skipped ? `${result} ${duplicates}` : result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo importar el menú.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="secondary" leadingIcon={RiUpload2Line} onClick={() => setOpen(true)}>
        Importar menú
      </Button>
      {open && (
        <CatalogDialog title="Importar menú" onClose={close} onSubmit={submit} busy={busy}
          error={error} submitLabel={busy ? "Importando…" : "Importar productos"}>
          <div className="space-y-3">
            <p className="text-body-regular text-neutral-400">
              Importá hasta {maxImportProducts} productos como borradores. Incluí las columnas Categoría, Producto y Precio en pesos. La descripción es opcional.
            </p>
            <ButtonLink
              variant="secondary"
              size="small"
              leadingIcon={RiDownloadLine}
              download="plantilla-menu.csv"
              href={`data:text/csv;charset=utf-8,${encodeURIComponent("\uFEFF" + template)}`}
            >
              Descargar plantilla CSV
            </ButtonLink>
          </div>
          <label className="relative flex flex-col items-center gap-1.5 rounded-2xl border border-dashed border-border-button-default bg-background-secondary-default px-4 py-6 text-center hover:border-border-button-hover focus-within:ring-2 focus-within:ring-border-focus-ring">
            <RiFileExcel2Line size={24} aria-hidden />
            <span className="max-w-full text-body-medium [overflow-wrap:anywhere]">{file?.name || "Elegí un archivo"}</span>
            <span className="text-body-2-regular text-neutral-400">Excel (.xlsx) o CSV · Hasta 2 MB</span>
            <input
              aria-label="Archivo del menú"
              type="file"
              name="menu"
              accept=".csv,.xlsx"
              required
              disabled={busy}
              onChange={event => {
                setFile(event.target.files?.[0] ?? null);
                setError(null);
              }}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
          </label>
        </CatalogDialog>
      )}
    </>
  );
}
