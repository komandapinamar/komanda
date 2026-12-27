import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test.skip(process.env.DATABASE_TEST_INTEGRATION !== "1", "Requires an isolated, migrated test database.");
test.beforeEach(async ({ page }) => {
  test.setTimeout(90_000);
  const closeTour = page.getByRole("dialog").getByRole("button", { name: "Cerrar", exact: true });
  await page.addLocatorHandler(closeTour, () => closeTour.click());
});

test("an owner adds a member by username and the member signs in without an email", async ({ page }) => {
  const suffix = randomUUID().slice(0, 8);
  const username = `caja.${suffix}`;
  const password = "member-test-password";
  const email = `owner.${suffix}@example.test`;
  const registration = await page.request.post("/api/v1/auth/register", {
    data: {
      email,
      password: "owner-test-password",
      businessName: "Café del Mar",
      slug: `cafe-${suffix}`,
      location: { lat: -37.1075, lng: -56.8614 },
    },
  });
  expect(registration.status()).toBe(201);
  const { tenantId, redirectUrl } = await registration.json();
  const membersPath = `/api/v1/tenants/${tenantId}/members`;

  await page.goto(`${redirectUrl}/members`);
  await expect(page.getByRole("cell", { name: email })).toBeVisible();
  const form = page.locator("main form");
  const name = form.getByLabel("Nombre de usuario");
  await expect(name).toHaveAttribute("type", "text");
  await expect(form.locator('input[type="email"]')).toHaveCount(0);
  await name.fill(email);
  await form.getByLabel("Contraseña inicial").fill(password);
  await form.getByRole("button", { name: "Agregar miembro" }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText("nombre de usuario");
  await name.fill(`  ${username.toUpperCase()}  `);
  const posted = page.waitForResponse((res) =>
    res.url().endsWith(membersPath) && res.request().method() === "POST",
  );
  await form.getByRole("button", { name: "Agregar miembro" }).click();
  const response = await posted;
  expect(response.status()).toBe(201);
  expect(response.request().postDataJSON()).toEqual({ username, password, role: "employee" });
  const created = await response.json();
  expect(created).toMatchObject({ username, email: null, role: "employee" });
  expect(created).not.toHaveProperty("password");
  await expect(name).toHaveValue("");
  await expect(form.getByLabel("Contraseña inicial")).toHaveValue("");
  await page.reload();
  await expect(page.getByRole("cell", { name: username, exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Usuario existente" }).click();
  await expect(form.getByLabel("Contraseña inicial")).toHaveCount(0);
  await name.fill(username);
  await form.getByRole("button", { name: "Agregar miembro" }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText("ya es miembro");
  await expect(page.getByRole("cell", { name: username, exact: true })).toHaveCount(1);

  await page.goto(`${redirectUrl}/search?q=${username}`);
  await expect(page.getByRole("link", { name: `${username} Miembro` })).toBeVisible();

  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Usuario o correo electrónico").fill(username.toUpperCase());
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  await expect(page).toHaveURL(redirectUrl, { timeout: 30_000 });
  await expect(page.getByLabel(`Cuenta de ${username}`)).toBeAttached();
  await page.goto("/register");
  await expect(page.getByText(`Vas a usar la cuenta ${username}.`)).toBeVisible();
  expect((await page.request.post(membersPath, {
    data: { username, existing: true, role: "admin" },
  })).status()).toBe(404);
  const ownBusiness = await page.request.post("/api/v1/auth/register", {
    data: {
      businessName: "Nuevo café",
      slug: `nuevo-cafe-${suffix}`,
      location: { lat: -37.1075, lng: -56.8614 },
    },
  });
  expect(ownBusiness.status()).toBe(201);
});

test("linking an existing username is explicit and preserves the original credentials", async ({ page, request }) => {
  const suffix = randomUUID().slice(0, 8);
  const username = `turno_${suffix}`;
  const password = "original-member-password";
  const owner = { email: `${username}@example.test`, password: "owner-test-password" };
  const business = {
    businessName: "Café del Mar",
    slug: `turno-${suffix}`,
    location: { lat: -37.1075, lng: -56.8614 },
  };
  const first = await page.request.post("/api/v1/auth/register", { data: { ...business, ...owner } });
  expect(first.status()).toBe(201);
  const { tenantId } = await first.json();
  const api = `/api/v1/tenants/${tenantId}`;
  expect((await page.request.post(`${api}/members`, {
    data: { ...owner, role: "admin" },
  })).status()).toBe(422);
  expect((await page.request.post(`${api}/members`, {
    data: { username, password, role: "employee" },
  })).status()).toBe(201);

  const second = await page.request.post("/api/v1/auth/register", {
    data: { ...business, slug: `${business.slug}-dos` },
  });
  expect(second.status()).toBe(201);
  const other = await second.json();
  const otherApi = `/api/v1/tenants/${other.tenantId}`;
  const conflict = await page.request.post(`${otherApi}/members`, {
    data: { username, password: "another-password", role: "admin" },
  });
  expect(conflict.status()).toBe(409);
  expect(await conflict.json()).toMatchObject({ code: "USERNAME_TAKEN" });
  const credentials = { username, password };
  expect((await request.post(`${otherApi}/auth/verify-staff`, { data: credentials })).status()).toBe(403);

  await page.goto(`${other.redirectUrl}/members`);
  await page.getByRole("button", { name: "Usuario existente" }).click();
  await page.getByLabel("Nombre de usuario").fill(username);
  const posted = page.waitForResponse((res) => res.url().endsWith(`${otherApi}/members`));
  await page.getByRole("button", { name: "Agregar miembro" }).click();
  const response = await posted;
  expect(response.status()).toBe(201);
  expect(response.request().postDataJSON()).toEqual({ username, role: "employee", existing: true });
  await expect(page.getByRole("cell", { name: username, exact: true })).toBeVisible();

  for (const data of [credentials, { email: username, password }]) {
    expect((await request.post("/api/v1/auth/mobile/sessions", { data })).status()).toBe(200);
    const staff = await request.post(`${otherApi}/auth/verify-staff`, { data });
    expect(staff.status()).toBe(200);
    expect(await staff.json()).toMatchObject({ authorized: true, role: "employee" });
  }
  expect((await request.post("/api/v1/auth/sessions", {
    data: { username, password: "another-password" },
  })).status()).toBe(401);
  expect((await request.post("/api/v1/auth/sessions", { data: owner })).status()).toBe(204);
});
