export function backofficePath(tenantSlug: string) {
  return `/admin/businesses/${encodeURIComponent(tenantSlug)}`;
}
