import { cookies } from "next/headers";
import BusinessRegistrationWizard from "@/features/identity/web/BusinessRegistrationWizard";
import { adminRenderSession } from "@/features/identity/web/admin-render-session";
import { SESSION_COOKIE_NAME } from "@/features/identity/web/session-cookie";

export default async function RegisterPage() {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  let authenticatedAccount: string | undefined;
  if (token) {
    try {
      const session = await adminRenderSession.resolve(token);
      authenticatedAccount = session.username ?? session.email ?? undefined;
    } catch {
      // Expired or invalid session proceeds to register
    }
  }

  return <BusinessRegistrationWizard authenticatedAccount={authenticatedAccount} />;
}
