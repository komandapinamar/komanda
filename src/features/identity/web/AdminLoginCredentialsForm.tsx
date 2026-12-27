"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { RiArrowRightLine, RiLockPasswordLine, RiUser3Line } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";

export default function AdminLoginCredentialsForm({ linkGoogle = false }: { linkGoogle?: boolean }) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setMessage(null);
    setPending(true);
    const form = new FormData(event.currentTarget);
    const identifier = String(form.get("identifier")).trim();
    try {
      const response = await fetch("/api/v1/auth/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(identifier.includes("@") ? { email: identifier } : { username: identifier }),
          password: form.get("password"),
          ...(linkGoogle && { linkGoogle: true }),
        }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
          title?: string;
          detail?: string;
        };
        throw new Error(
          payload.detail ??
            payload.title ??
            "No se pudo iniciar sesión. Verificá tus credenciales.",
        );
      }
      router.push("/admin");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "No se pudo iniciar sesión.",
      );
      setPending(false);
    }
  }

  return (
    <form method="post" onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-4">
        <label className="flex flex-col gap-1.5 text-body-medium text-text-primary">
          <span>{linkGoogle ? "Correo electrónico" : "Usuario o correo electrónico"}</span>
          <div className="flex items-center gap-2 rounded-2lg border border-border-button-default bg-background-tertiary-default px-3 py-2 transition focus-within:border-accent-500">
            <RiUser3Line
              className="size-4 shrink-0 text-foreground-icon-secondary"
              aria-hidden
            />
            <input
              required
              type={linkGoogle ? "email" : "text"}
              name="identifier"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={linkGoogle ? "tu@negocio.com" : "Usuario o correo"}
              className="w-full !border-0 !bg-transparent p-0 text-body-regular text-text-primary placeholder:text-text-tertiary focus:!ring-0 focus:outline-none"
            />
          </div>
        </label>

        <label className="flex flex-col gap-1.5 text-body-medium text-text-primary">
          <div className="flex flex-wrap items-center justify-between gap-x-2">
            <span>Contraseña</span>
            <Link
              href="/forgot-password"
              className="text-caption-1-medium text-accent-400 hover:underline"
            >
              ¿Olvidaste tu contraseña?
            </Link>
          </div>
          <div className="flex items-center gap-2 rounded-2lg border border-border-button-default bg-background-tertiary-default px-3 py-2 transition focus-within:border-accent-500">
            <RiLockPasswordLine
              className="size-4 shrink-0 text-foreground-icon-secondary"
              aria-hidden
            />
            <input
              required
              type="password"
              name="password"
              autoComplete="current-password"
              placeholder="••••••••"
              className="w-full !border-0 !bg-transparent p-0 text-body-regular text-text-primary placeholder:text-text-tertiary focus:!ring-0 focus:outline-none"
            />
          </div>
        </label>
      </div>

      {message ? (
        <div
          aria-live="polite"
          className="rounded-2lg border border-red-500/30 bg-status-rose-background px-3.5 py-2.5 text-body-2-medium text-status-rose-text"
        >
          {message}
        </div>
      ) : null}

      <Button
        type="submit"
        disabled={pending}
        aria-busy={pending}
        trailingIcon={pending ? undefined : RiArrowRightLine}
        className="h-10 w-full disabled:text-white"
      >
        {pending && (
          <span aria-hidden className="mr-2 size-4 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin" />
        )}
        {pending ? "Iniciando sesión…" : linkGoogle ? "Vincular e iniciar sesión" : "Iniciar sesión"}
      </Button>
      <span role="status" className="sr-only">{pending && "Iniciando sesión…"}</span>
    </form>
  );
}
