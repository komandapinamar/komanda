type Section = { href: string; label: string };
type Suggestion = Section & { hint?: string };

const hints: Record<string, string> = {
  analytics: "Facturación, demanda y hora pico",
  orders: "Comandas o número de pedido",
  catalog: "Nombre o código de barras de un producto",
  discounts: "Nombre o código de promoción",
  settings: "Ubicación, horarios y medios de pago",
  members: "Nombre de usuario o rol de un miembro",
};

const intents = {
  analytics:
    "estadisticas reportes facturacion ventas ingresos recaudacion ganancia rendimiento conversion demanda hora pico ticket promedio exportar csv",
  orders:
    "pedidos ventas ordenes comandas cocina caja cobro mostrador pendientes historial kiosk",
  catalog:
    "productos menu carta articulos precios categoria inventario stock mercaderia",
  discounts: "descuentos cupones ofertas promociones codigos rebajas",
  settings:
    "configuracion ajustes negocio tienda direccion ubicacion horarios activar ventas editar datos",
  members:
    "usuarios equipo empleados personal permisos roles miembros acceso invitar",
} as const;

const subpages = {
  orders: [
    {
      path: "orders/new",
      label: "Nuevo pedido",
      description:
        "crear venta cargar pedido registrar venta cobrar en mostrador",
    },
  ],
  settings: [
    {
      path: "settings#mercado-pago",
      label: "Mercado Pago",
      description:
        "conectar mercadopago pagos online credenciales integraciones",
    },
    {
      path: "integrations/printing",
      label: "Impresión",
      description:
        "imprimir ticket comandera impresora recibo agente impresion",
    },
    {
      path: "onboarding",
      label: "Puesta en marcha",
      description:
        "primeros pasos configurar alta activacion completar requisitos",
    },
  ],
} as const;

const ignored = new Set([
  "a",
  "al",
  "como",
  "con",
  "de",
  "del",
  "donde",
  "el",
  "en",
  "es",
  "la",
  "las",
  "los",
  "para",
  "puedo",
  "que",
  "quiero",
  "un",
  "una",
  "ver",
]);
function words(text: string) {
  return (
    text
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase()
      .match(/[a-z0-9]+/g) ?? []
  );
}
function root(word: string) {
  if (word === "mercadopago") return "mercadopago";
  if (/^impr(?:im|es)/.test(word)) return "imprimir";
  if (/^invit/.test(word)) return "invitar";
  if (/^factur/.test(word)) return "facturacion";
  return word.length > 4
    ? word.replace(/(?:ciones|cion|mente|es|s)$/, (match) =>
        match === "ciones" || match === "cion" ? "cion" : "",
      )
    : word;
}

export function searchBackoffice(items: Section[], query: string): Suggestion[] {
  const hasQuery = Boolean(query.trim());
  const normalizedQuery = query.replace(/mercado\s+pago/gi, "mercadopago");
  const tokens = [
    ...new Set(
      words(normalizedQuery)
        .filter((word) => !ignored.has(word))
        .map(root),
    ),
  ];
  const entries = items.flatMap((item) => {
    const section = item.href.split("/").at(-1) ?? "";
    const description =
      intents[section as keyof typeof intents] ??
      "inicio home dashboard resumen panel";
    const children = hasQuery ? (subpages[section as keyof typeof subpages] ?? []) : [];
    const base = item.href.slice(0, item.href.lastIndexOf("/"));
    return [
      { ...item, description, hint: hints[section] },
      ...children.map((child) => ({
        href: `${base}/${child.path}`,
        label: child.label,
        description: child.description,
      })),
    ];
  });
  if (!hasQuery) return entries;
  return entries
    .map((entry) => {
      const labels = words(entry.label).map(root);
      const keywords = words(entry.description).map(root);
      const score = tokens.reduce(
        (total, token) =>
          total +
          (labels.includes(token)
            ? 4
            : keywords.includes(token)
              ? 2
              : token.length >= 2 &&
                  [...labels, ...keywords].some((word) => word.startsWith(token))
                ? 1
                : 0),
        0,
      );
      return { entry, score };
    })
    .filter((result) => result.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((result) => result.entry);
}
