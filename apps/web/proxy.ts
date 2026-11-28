import { profileLocaleInput } from "@freight/auth/contracts";
import { isLocale } from "@freight/i18n";
import { routing } from "@freight/i18n/routing";
import { type NextRequest, NextResponse } from "next/server";
import createMiddleware from "next-intl/middleware";
import { forwardAuth } from "./lib/auth-proxy";
import { hasPublicSessionCookie } from "./lib/session-cookie";

const localize = createMiddleware(routing);

export default async function proxy(request: NextRequest) {
  if (hasPublicSessionCookie(request.cookies)) {
    try {
      // The cookie is only a hint to perform a server-side lookup.
      // It never establishes a session or grants access.
      const result = await forwardAuth(
        new Request("http://localhost/api/auth/profile/locale", {
          headers: request.headers,
        }),
        "profile/locale",
      );
      if (result.ok) {
        const preferred = profileLocaleInput.parse(await result.json()).locale;
        const url = request.nextUrl.clone();
        const [, prefix] = url.pathname.split("/");
        if (prefix !== preferred) {
          const path =
            prefix && isLocale(prefix)
              ? url.pathname.slice(prefix.length + 1)
              : url.pathname;
          url.pathname = `/${preferred}${path === "/" ? "" : path}`;
          const response = NextResponse.redirect(url);
          response.headers.set("cache-control", "private, no-store");
          return response;
        }
      }
    } catch {
      // Locale failure is not an authorization decision. Page guards remain
      // authoritative, and the request retains its guest locale.
    }
  }
  return localize(request);
}

export const config = {
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
