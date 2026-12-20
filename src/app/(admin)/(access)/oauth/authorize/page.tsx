import { cookies } from "next/headers";
import { authorization, requestedScopes } from "@/features/agent/domain/oauth";
import { allowedScopes } from "@/features/agent/domain/permissions";
import { AgentConsent } from "@/features/agent/web/AgentConsent";
import { adminRenderSession } from "@/features/identity/web/admin-render-session";
import { SESSION_COOKIE_NAME } from "@/features/identity/web/session-cookie";
import AdminLoginCredentialsForm from "@/features/identity/web/AdminLoginCredentialsForm";

export const metadata = {
  title: "Conectar agente · Komanda",
  robots: { index: false, follow: false },
};

export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const parsed = authorization.safeParse(await searchParams);
  if (!parsed.success)
    return (
      <p role="alert">Solicitud inválida. Volvé a iniciar la conexión desde tu cliente UTCP.</p>
    );
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  const account = token ? await adminRenderSession.resolve(token).catch(() => null) : null;
  const businesses =
    account && token
      ? (await adminRenderSession.listTenants(token))
          .filter((store) => store.tenantStatus === "active")
          .map((store) => ({
            id: store.tenantId,
            name: store.tenantName,
            slug: store.tenantSlug,
            scopes: allowedScopes(store.role, requestedScopes(parsed.data)),
          }))
          .filter((store) => store.scopes.length)
      : [];
  return (
    <section className="grid w-full max-w-md gap-5 rounded-3xl bg-[#272629] p-6 text-white shadow-xl sm:p-8">
      <div>
        <p className="mb-2 text-sm font-semibold text-cyan-200">Komanda Business</p>
        <h1 className="text-2xl font-semibold tracking-tight">Conectar agente por UTCP</h1>
        <p className="mt-2 break-all text-sm text-white/80">
          Cliente <strong>{parsed.data.client_id}</strong> ·{" "}
          {new URL(parsed.data.redirect_uri).host}
        </p>
      </div>
      {account ? (
        <AgentConsent params={parsed.data} businesses={businesses} email={account.email} />
      ) : (
        <>
          <p className="text-sm text-white/80">
            Iniciá sesión en Komanda para elegir un negocio y revisar los permisos.
          </p>
          <AdminLoginCredentialsForm reloadOnSuccess />
          <a
            className="text-center text-sm underline"
            target="_blank"
            rel="noopener noreferrer"
            href="/api/v1/auth/google"
          >
            Iniciar con Google en otra pestaña
          </a>
          <a
            className="text-center text-sm text-cyan-200"
            href={"?" + new URLSearchParams(parsed.data).toString()}
          >
            Ya inicié con Google, continuar
          </a>
        </>
      )}
    </section>
  );
}
