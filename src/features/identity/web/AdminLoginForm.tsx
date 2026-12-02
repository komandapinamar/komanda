import Link from "next/link";
import { GoogleLoginButton } from "./GoogleLoginButton";
import { Divider } from "@/components/base/divider/divider";
import AdminLoginCredentialsForm from "@/features/identity/web/AdminLoginCredentialsForm";

export default function AdminLoginForm({ google }: { google?: string }) {
  return (
    <section aria-labelledby="login-title" className="flex w-full max-w-md flex-col gap-6 rounded-2xl bg-background-secondary-default p-6 shadow-xl sm:p-8">
      <div className="flex flex-col items-center gap-2 text-center">
        <div className="mb-2 flex w-full items-center justify-center">
          <span className="komanda-logo font-sans text-2xl font-normal tracking-tighter text-white normal-case">
            Komanda Business
          </span>
        </div>
        <h1 id="login-title" className="text-3xl font-semibold tracking-tight text-text-primary">
          Iniciar sesión
        </h1>
        <p className="text-body-regular text-text-primary/75">
          Ingresá con tu cuenta para administrar catálogo, pedidos y analíticas.
        </p>
      </div>

      {google === "link" && (
        <p role="status" className="rounded-lg bg-background-tertiary-default p-3 text-sm text-text-primary">
          Confirmá tu email y contraseña para vincular tu cuenta con Google.
        </p>
      )}
      {(google === "failed" || google === "unavailable") && (
        <p role="alert" className="rounded-lg bg-status-rose-background p-3 text-sm text-status-rose-text">
          {google === "failed"
            ? "No se completó el acceso con Google. Podés volver a intentarlo."
            : "El acceso con Google no está disponible por el momento."}
        </p>
      )}
      <AdminLoginCredentialsForm linkGoogle={google === "link"} />

      <div className="flex flex-col gap-3">
        <Divider>o</Divider>
        <GoogleLoginButton />
      </div>

      <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center">
        <span className="text-body-2-regular text-text-primary/75">
          ¿Querés abrir tu propio local?
        </span>
        <Link
          href="/register"
          className="text-body-2-semibold text-accent-400 hover:underline"
        >
          Registrá tu negocio
        </Link>
      </div>
    </section>
  );
}
