import { cookies } from "next/headers";
import BusinessRegistrationWizard from "@/features/identity/web/BusinessRegistrationWizard";
import { adminRenderSession } from "@/features/identity/web/admin-render-session";
import { SESSION_COOKIE_NAME } from "@/features/identity/web/session-cookie";

export default async function RegisterPage() {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  let authenticatedEmail: string | undefined;
  if (token) {
    try {
      authenticatedEmail = (await adminRenderSession.resolve(token)).email;
    } catch {
      // Expired or invalid session proceeds to register
    }
  }

  return <BusinessRegistrationWizard authenticatedEmail={authenticatedEmail} />;
}
