import {
  catalogImportRowSchema,
  maxImportProducts,
  type CatalogImportRow,
} from "@/features/catalog/domain/catalog-import";
import { normalizeMoneyInput } from "./catalog-client";

const maxFileSize = 2 * 1024 * 1024;
const columns = {
  category: ["categoria", "category"],
  name: ["producto", "nombre", "name", "product"],
  price: ["precio", "price"],
  description: ["descripcion", "description"],
};

function columnIndexes(header: unknown[]) {
  const names = header.map((value) => String(value ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, ""));
  const findColumn = (aliases: string[]) =>
    names.findIndex((name) => aliases.includes(name));
  return {
    category: findColumn(columns.category),
    name: findColumn(columns.name),
    price: findColumn(columns.price),
    description: findColumn(columns.description),
  };
}

function menuRowsFromSheet(sheet: unknown[][]): CatalogImportRow[] {
  const headersAt = sheet.findIndex((row) => row.some((value) => String(value ?? "").trim()));
  const header = sheet[headersAt] ?? [];
  const indexes = columnIndexes(header);
  if (indexes.category < 0 || indexes.name < 0 || indexes.price < 0) {
    throw new Error("La primera fila con datos debe incluir las columnas Categoría, Producto y Precio.");
  }

  const rows: CatalogImportRow[] = [];
  for (let index = headersAt + 1; index < sheet.length; index++) {
    const row = sheet[index];
    if (row.every((value) => !String(value ?? "").trim())) continue;
    if (row.length > header.length) {
      throw new Error(`Fila ${index + 1}: hay más columnas que en el encabezado.`);
    }
    if (rows.length === maxImportProducts) {
      throw new Error(`Podés importar hasta ${maxImportProducts} productos por archivo.`);
    }
    const priceCell = row[indexes.price];
    const result = catalogImportRowSchema.safeParse({
      category: row[indexes.category],
      name: row[indexes.name],
      price: typeof priceCell === "number"
        ? (/^\d+(\.\d{1,2})?$/.test(String(priceCell)) ? priceCell.toFixed(2) : null)
        : normalizeMoneyInput(String(priceCell ?? "")),
      description: row[indexes.description],
    });
    if (!result.success) {
      const field = result.error.issues[0].path[0];
      const problems: Record<string, string> = {
        category: "indicá una categoría de hasta 120 caracteres",
        name: "indicá un producto de hasta 160 caracteres",
        price: "indicá un precio mayor a cero, con hasta dos decimales y diez dígitos enteros",
        description: "usá una descripción de hasta 2000 caracteres",
      };
      throw new Error(`Fila ${index + 1}: ${problems[String(field)]}.`);
    }
    rows.push(result.data);
  }
  if (!rows.length) throw new Error("El archivo no tiene productos para importar.");
  return rows;
}

async function readCsv(file: File): Promise<unknown[][]> {
  const text = await file.text();
  const { CsvError, parse } = await import("csv-parse/browser/esm/sync");
  const firstLine = text.split(/\r\n|\r|\n/).find((line) => line.trim()) ?? "";
  for (const delimiter of [";", ",", "\t"]) {
    let header: string[];
    try {
      [header] = parse(firstLine, { delimiter, bom: true });
    } catch {
      continue;
    }
    const indexes = columnIndexes(header ?? []);
    if (indexes.category < 0 || indexes.name < 0 || indexes.price < 0) continue;
    try {
      return parse(text, { delimiter, bom: true, relax_column_count: true });
    } catch (error) {
      if (error instanceof CsvError) {
        throw new Error(`No se pudo leer la línea ${error.lines} del CSV. Revisá los separadores y las comillas.`);
      }
      throw error;
    }
  }
  throw new Error("El CSV debe incluir las columnas Categoría, Producto y Precio, separadas por coma, punto y coma o tabulación.");
}

export async function readMenuFile(file: File) {
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension !== "csv" && extension !== "xlsx") {
    throw new Error("Elegí un archivo Excel (.xlsx) o CSV.");
  }
  if (file.size > maxFileSize) throw new Error("El archivo no puede superar los 2 MB.");

  let sheet;
  if (extension === "csv") {
    sheet = await readCsv(file);
  } else {
    try {
      const { readSheet } = await import("read-excel-file/browser");
      sheet = await readSheet(file);
    } catch {
      throw new Error("No se pudo leer el archivo Excel. Revisá que sea un .xlsx válido.");
    }
  }
  return menuRowsFromSheet(sheet);
}
