"use client";

import { FormEvent, useState } from "react";
import { RiUserAddLine, RiDeleteBinLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Chip } from "@/components/base/badges/chip";
import { usernameSchema } from "@/features/identity/domain/credentials";
import type { MemberOutput } from "@/features/members/domain/member.schemas";

type Member = Pick<MemberOutput, "id" | "username" | "email" | "role">;

export function MemberManager({
  tenantId,
  initialMembers,
}: {
  tenantId: string;
  initialMembers: Member[];
}) {
  const [members, setMembers] = useState<Member[]>(initialMembers);
  const [existing, setExisting] = useState(false);
  const [username, setUsername] = useState("");
  const [saving, setSaving] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [role, setRole] = useState<"admin" | "employee">("employee");
  const [error, setError] = useState<string | null>(null);

  async function addMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setAdded(null);
    const parsed = usernameSchema.safeParse(username);
    if (!parsed.success) {
      setError("Revisá el nombre de usuario. Debe empezar con una letra o un número y no puede incluir espacios ni @.");
      return;
    }

    setError(null);
    setSaving(true);
    try {
      const res = await fetch(`/api/v1/tenants/${tenantId}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: parsed.data,
          role,
          ...(existing ? { existing: true } : { password }),
        }),
      });
      if (!res.ok) {
        const body = await res.json();
        throw new Error(body.title ?? "Error al agregar miembro");
      }
      const member: Member = await res.json();
      setMembers((prev) => [...prev.filter((m) => m.id !== member.id), member]);
      setAdded(member.username);
      setUsername("");
      setPassword("");
      setShowPassword(false);
      setRole("employee");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error inesperado");
    } finally {
      setSaving(false);
    }
  }

  async function changeRole(membershipId: string, newRole: "owner" | "admin" | "employee") {
    setError(null);
    try {
      const res = await fetch(`/api/v1/tenants/${tenantId}/members`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ membershipId, role: newRole }),
      });
      if (!res.ok) {
        const body = await res.json();
        throw new Error(body.title ?? "Error al cambiar rol");
      }
      setMembers((prev) =>
        prev.map((m) => (m.id === membershipId ? { ...m, role: newRole } : m)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error inesperado");
    }
  }

  async function deleteMember(membershipId: string) {
    if (!window.confirm("¿Seguro que querés eliminar a este miembro del restaurante?")) {
      return;
    }
    setError(null);
    try {
      const res = await fetch(`/api/v1/tenants/${tenantId}/members`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ membershipId }),
      });
      if (!res.ok) {
        const body = await res.json();
        throw new Error(body.title ?? "Error al eliminar miembro");
      }
      setMembers((prev) => prev.filter((m) => m.id !== membershipId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error inesperado");
    }
  }

  const inputClass =
    "h-10 w-full min-w-0 rounded-2lg border border-border-button-default bg-background-tertiary-default px-3.5 py-2 text-body-regular text-text-primary placeholder:text-neutral-400";

  return (
    <div className="space-y-6">
      <span className="sr-only" role="status">{added && `Se agregó a ${added} al equipo.`}</span>
      {error ? (
        <p role="alert" className="rounded-2lg border border-red-500/30 bg-status-rose-background p-3.5 text-body-2-medium text-status-rose-text">
          {error}
        </p>
      ) : null}

      <section className="space-y-5 rounded-2xl border border-border-component-detail-container bg-background-secondary-default p-5 shadow-card sm:p-7" data-business-tour-area="Invitar a tu equipo" data-business-tour-description="Creá un usuario o agregá una cuenta existente y elegí su rol.">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-title-3-semibold text-text-primary">
            Agregar miembro
          </h2>
          <div role="group" aria-label="Tipo de cuenta" className="grid w-full grid-cols-2 gap-1 rounded-2lg bg-black/25 p-1 sm:w-auto">
            {([false, true] as const).map((useExisting) => (
              <button
                key={String(useExisting)}
                type="button"
                aria-pressed={existing === useExisting}
                disabled={saving}
                className={`cursor-pointer rounded-md px-1 py-1.5 text-xs font-medium transition sm:px-3 sm:text-sm ${existing === useExisting
                  ? "bg-white/15 text-text-primary shadow-xs"
                  : "text-neutral-400 hover:text-text-primary"}`}
                onClick={() => {
                  if (useExisting === existing) return;
                  setExisting(useExisting);
                  setAdded(null);
                  setPassword("");
                  setShowPassword(false);
                  setError(null);
                }}
              >
                {useExisting ? "Usuario existente" : "Crear usuario"}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={addMember} method="post" className="space-y-3">
          <fieldset
            disabled={saving}
            className={`grid min-w-0 gap-4 sm:grid-cols-2 sm:items-end ${existing
              ? "lg:grid-cols-[1fr_1fr_auto]"
              : "lg:grid-cols-[1fr_1fr_0.8fr_auto]"}`}
          >
            <label className="flex min-w-0 flex-col gap-1.5 text-body-medium text-text-primary">
              Nombre de usuario
              <input
                required
                type="text"
                name="username"
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                aria-describedby="username-help"
                value={username}
                onChange={(event) => {
                  setUsername(event.target.value);
                  setAdded(null);
                  setError(null);
                }}
                placeholder="Ej. lucia.caja"
                className={inputClass}
              />
            </label>

            {!existing && (
              <div className="flex min-w-0 flex-col gap-1.5">
                <label htmlFor="member-password" className="text-body-medium text-text-primary">
                  Contraseña inicial
                </label>
                <div className="relative flex items-center">
                  <input
                    required
                    id="member-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    minLength={8}
                    maxLength={128}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="Mínimo 8 caracteres"
                    className={`${inputClass} pr-16`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-3 cursor-pointer text-caption-1-semibold text-neutral-300 hover:text-text-primary"
                  >
                    {showPassword ? "Ocultar" : "Mostrar"}
                  </button>
                </div>
              </div>
            )}

            <label className="flex min-w-0 flex-col gap-1.5 text-body-medium text-text-primary">
              Rol
              <select
                value={role}
                name="role"
                onChange={(event) => setRole(event.target.value as "admin" | "employee")}
                className={inputClass}
              >
                <option value="admin">Administrador</option>
                <option value="employee">Empleado</option>
              </select>
            </label>

            <Button type="submit" className="h-10 px-4" leadingIcon={RiUserAddLine} aria-busy={saving}>
              {saving ? "Agregando…" : "Agregar miembro"}
            </Button>
          </fieldset>
          <p id="username-help" className="text-body-2-regular text-neutral-400">
            {existing
              ? "Verificá el nombre de usuario antes de darle acceso. La persona conserva su contraseña."
              : "Usá de 3 a 32 caracteres. Se permiten letras sin tildes, números, puntos, guiones y guiones bajos."}
          </p>
        </form>
      </section>

      <section className="space-y-4 rounded-2xl border border-border-component-detail-container bg-background-secondary-default p-5 shadow-card sm:p-7" data-business-tour-area="Accesos del equipo" data-business-tour-description="Revisá quién tiene acceso al negocio y qué rol tiene cada persona.">
        <div>
          <h2 className="text-title-3-semibold text-text-primary">
            Miembros activos
          </h2>
          <p className="mt-0.5 text-body-2-regular text-neutral-400">
            Administrá el rol de cada integrante o revocá su acceso al local.
          </p>
        </div>

        <div className="overflow-x-auto rounded-2lg border border-border-table bg-background-primary-default/50">
          <table className="bui-table">
            <thead className="max-sm:sr-only">
              <tr>
                <th className="text-neutral-400!">Usuario</th>
                <th className="text-neutral-400!">Rol</th>
                <th className="text-right! text-neutral-400!">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {members.length === 0 ? (
                <tr>
                  <td colSpan={3} className="px-5 py-8 text-center text-body-2-regular text-neutral-400">
                    No hay miembros registrados aún.
                  </td>
                </tr>
              ) : (
                members.map((member) => (
                  <tr key={member.id} className="hover:bg-background-primary-hover max-sm:grid max-sm:grid-cols-[1fr_auto] max-sm:items-center">
                    <td className="font-medium text-text-primary [overflow-wrap:anywhere] max-sm:col-span-2 max-sm:pb-0!">
                      {member.username ?? member.email}
                    </td>
                    <td>
                      {member.role === "owner" ? (
                        <Chip variant="caption" color="blue">
                          Propietario
                        </Chip>
                      ) : (
                        <select
                          aria-label={`Rol de ${member.username ?? member.email}`}
                          value={member.role}
                          onChange={(e) =>
                            changeRole(member.id, e.target.value as "owner" | "admin" | "employee")
                          }
                          className="rounded-lg border border-border-button-default bg-background-tertiary-default px-2.5 py-1 text-caption-1-semibold text-text-primary"
                        >
                          <option value="admin">Administrador</option>
                          <option value="employee">Empleado</option>
                        </select>
                      )}
                    </td>
                    <td className="text-right">
                      {member.role !== "owner" ? (
                        <Button
                          type="button"
                          aria-label={`Eliminar a ${member.username ?? member.email}`}
                          variant="danger"
                          size="xs"
                          leadingIcon={RiDeleteBinLine}
                          onClick={() => deleteMember(member.id)}
                        >
                          <span className="max-sm:hidden">Eliminar</span>
                        </Button>
                      ) : (
                        <span className="text-text-tertiary max-sm:hidden">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
