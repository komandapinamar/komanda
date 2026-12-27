import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { acceptanceEnabled, arrangeTenantPair, createPublishedCatalog } from "./support/acceptance";

test("drops a large product image and a video, then saves the uploaded assets", async ({ page }) => {
  test.skip(!acceptanceEnabled || !process.env.OBJECT_STORAGE_BUCKET, "Requires isolated test storage and database.");
  test.slow();
  const { tenantA: tenant } = await arrangeTenantPair(page.request, "media");
  await createPublishedCatalog(page.request, tenant, "Multimedia");
  await page.goto(`/admin/businesses/${tenant.slug}/catalog`);
  await page.locator("dialog[open]").getByRole("button", { name: "Cerrar" }).click();
  await page.getByRole("button", { name: "+ Nuevo producto" }).click();
  const dialog = page.getByRole("dialog", { name: "Nuevo producto" });
  const image = dialog.getByRole("group", { name: "Imagen" });
  const video = dialog.getByRole("group", { name: "Video corto" });
  const save = dialog.getByRole("button", { name: "Guardar producto" });
  await dialog.getByLabel("Nombre").fill("Producto con foto y video");
  await dialog.getByLabel("Precio").fill("1500");

  const preview = image.getByRole("img");
  const chooser = page.waitForEvent("filechooser");
  await image.getByRole("button", { name: "Seleccionar imagen" }).click();
  await (await chooser).setFiles("public/videos/directory-bg-poster.webp");
  await expect(preview).toBeVisible({ timeout: 15_000 });

  const png = await sharp({
    create: { width: 2400, height: 1200, channels: 4, background: "#33996680" },
  }).png({ compressionLevel: 0 }).toBuffer();
  expect(png.length).toBeGreaterThan(10 * 1024 * 1024);
  const upload = () => page.waitForRequest(`**/tenants/${tenant.id}/media/uploads`);
  const photoRequest = upload();
  await preview.drop({ files: { name: "foto.png", mimeType: "image/png", buffer: png } });
  const photo = (await photoRequest).postDataJSON();
  expect(photo).toMatchObject({ fileName: "foto.webp", mimeType: "image/webp" });
  expect(photo.byteSize).toBeLessThan(10 * 1024 * 1024);
  await expect(preview).toHaveJSProperty("naturalWidth", 1600);
  await expect(preview).toHaveJSProperty("naturalHeight", 800);

  const clip = {
    name: "video.webm",
    mimeType: "video/webm",
    buffer: await readFile("public/videos/directory-bg.webm"),
  };
  await preview.drop({ files: clip });
  await expect(image.getByRole("alert")).toContainText("JPG, PNG o WebP");
  await expect(preview).toBeVisible();
  const videoRequest = upload();
  await video.drop({ files: clip });
  expect((await videoRequest).postDataJSON()).toMatchObject({
    fileName: clip.name,
    mimeType: clip.mimeType,
    byteSize: clip.buffer.length,
    checksumSha256: createHash("sha256").update(clip.buffer).digest("hex"),
  });
  await expect(video.locator("video")).toBeVisible();

  const saved = page.waitForResponse((r) =>
    r.url().endsWith(`/tenants/${tenant.id}/catalog/items`) && r.request().method() === "POST",
  );
  await save.click();
  const response = await saved;
  expect(response.ok()).toBe(true);
  expect(response.request().postDataJSON()).toMatchObject({
    imageAssetId: expect.any(String),
    videoAssetId: expect.any(String),
  });
});
