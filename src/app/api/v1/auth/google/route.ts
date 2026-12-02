import { NextResponse } from "next/server";
import { googleCookie, startGoogle } from "@/features/identity/web/google-oauth";
import { publicBaseUrl } from "@/lib/config/public-site";

export async function GET() {
  try {
    const { url, cookie } = await startGoogle();
    const response = NextResponse.redirect(url);
    const { name, options } = googleCookie("flow");
    response.cookies.set(name, cookie, options);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch {
    const response = NextResponse.redirect(new URL("/login?google=unavailable", publicBaseUrl()));
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
