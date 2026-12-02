import bcrypt from "bcrypt";
import { z, ZodError } from "zod";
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

const loginSchema = z
  .object({
    email: z.string().trim().email().max(320),
    password: z.string().min(8).max(128),
    linkGoogle: z.literal(true).optional(),
  })
  .strict();

export async function POST(request: Request) {
  const correlationId = correlationIdFromRequest(request);
  try {
    const credentials = loginSchema.parse(await request.json());
    const service = new SessionService(
      new DatabaseSessionRepository(),
      bcrypt.compare,
    );
    const userId = await service.verifyCredentials(credentials);
    if (credentials.linkGoogle) {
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
    if (credentials.linkGoogle) {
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
        detail: error.issues[0]?.message ?? "Formato de credenciales inválido",
        correlationId,
      });
    }

    if (error instanceof InvalidCredentialsError) {
      return problemResponse({
        status: 401,
        title: "Credenciales incorrectas",
        code: "INVALID_CREDENTIALS",
        detail: "El correo electrónico o la contraseña ingresada no son correctos.",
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
