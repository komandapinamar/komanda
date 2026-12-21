import "server-only";

/** Opt in per resolved tenant ID, so a reused slug never inherits an owner. */
export function publicOwnerNotice(tenant: { id: string; name: string }) {
  const key = tenant.id.replaceAll("-", "_").toUpperCase();
  const owner = process.env[`KOMANDA_PUBLIC_OWNER_${key}`]?.trim();
  if (!owner) return undefined;

  const name = tenant.name.trim();
  return `Titular de ${name.charAt(0).toUpperCase()}${name.slice(1)}: ${owner}`;
}
