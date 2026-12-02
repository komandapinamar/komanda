import { z } from "zod";
import { catalogItemInputSchema, categoryInputSchema } from "./catalog.rules";

export const maxImportProducts = 200;

export const catalogImportRowSchema = catalogItemInputSchema
  .pick({ name: true, price: true, description: true })
  .extend({
    category: categoryInputSchema.shape.name,
    price: catalogItemInputSchema.shape.price.refine((price) => Number(price) > 0),
  })
  .superRefine((row, context) => {
    for (const field of ["category", "name", "description"] as const) {
      if (row[field]?.includes("\0")) {
        context.addIssue({ code: "custom", path: [field], message: "Unexpected null character." });
      }
    }
  });

export const catalogImportSchema = z
  .object({ rows: z.array(catalogImportRowSchema).min(1).max(maxImportProducts) })
  .strict();

export type CatalogImportRow = z.infer<typeof catalogImportRowSchema>;
