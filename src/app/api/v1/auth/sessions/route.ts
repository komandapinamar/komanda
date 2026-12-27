import bcrypt from "bcrypt";
import { ZodError } from "zod";
import { webLoginSchema } from "@/features/identity/domain/credentials";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { googleCookie, googleLink, readGoogleCookie } from "@/features/identity/web/google-oauth";
import { linkGoogleAccount } from "@/features/identity/infrastructure/google-account";
import {
  InvalidCredentialsError,
  SessionService,
} from "@/features/identity/application/session.service";
import { DatabaseSessionRepository } from "@/features/identity/infrastructure/session.repository";
import {
  SESSION_COOKIE_NAME,
  sessionCookieOptions,
} from "@/features/identity/web/session-cookie";
import { correlationIdFromRequest } from "@/lib/observability/request-context";
import { logUnexpectedError } from "@/lib/observability/unexpected-error";
import { problemResponse } from "@/lib/http/problem";

export async function POST(request: Request) {
  const correlationId = correlationIdFromRequest(request);
  try {
    const credentials = webLoginSchema.parse(await request.json());
    const linkGoogle = "linkGoogle" in credentials && credentials.linkGoogle;
    const service = new SessionService(
      new DatabaseSessionRepository(),
      bcrypt.compare,
    );
    const userId = await service.verifyCredentials(credentials);
    if (linkGoogle) {
      const cookie = (await cookies()).get(googleCookie("link").name);
      const proof = await readGoogleCookie("link", cookie?.value).catch(() => null);
      const link = googleLink.safeParse(proof);
      if (!link.success || link.data.userId !== userId || !await linkGoogleAccount(userId, link.data.subject)) {
        return problemResponse({
          status: 403, title: "No se pudo vincular Google", code: "GOOGLE_LINK_FAILED",
          detail: "Volvé a continuar con Google y confirmá con la cuenta correspondiente.", correlationId,
        });
      }
    }
    const session = await service.issueVerifiedSession(userId, {
      userAgent: request.headers.get("user-agent")?.slice(0, 200) ?? null,
    });
    const response = new NextResponse(null, {
      status: 204,
      headers: { "X-Correlation-Id": correlationId },
    });
    response.cookies.set(
      SESSION_COOKIE_NAME,
      session.token,
      sessionCookieOptions(),
    );
    if (linkGoogle) {
      const { name, options } = googleCookie("link");
      response.cookies.set(name, "", { ...options, maxAge: 0 });
    }
    return response;
  } catch (error) {
    if (error instanceof ZodError) {
      return problemResponse({
        status: 422,
        title: "Validation failed",
        code: "VALIDATION_FAILED",
        detail: "Ingresá un usuario o correo válido y una contraseña de al menos 8 caracteres.",
        correlationId,
      });
    }

    if (error instanceof InvalidCredentialsError) {
      return problemResponse({
        status: 401,
        title: "Credenciales incorrectas",
        code: "INVALID_CREDENTIALS",
        detail: "Revisá el usuario o correo y la contraseña.",
        correlationId,
      });
    }

    logUnexpectedError(correlationId, "auth.login", error);
    return problemResponse({
      status: 500,
      title: "Error al iniciar sesión",
      code: "INTERNAL_ERROR",
      correlationId,
    });
  }
}
