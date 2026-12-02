import { RiGoogleFill } from "@remixicon/react";
import { ButtonLink } from "@/components/base/buttons/button";

export function GoogleLoginButton() {
  return (
    <ButtonLink href="/api/v1/auth/google" variant="secondary" leadingIcon={RiGoogleFill} className="h-10 w-full">
      Continuar con Google
    </ButtonLink>
  );
}
