import { profileLocaleInput } from "@freight/auth/contracts";
import { defaultLocale, isLocale } from "@freight/i18n";
import {
  localeCookieMaxAge,
  localeCookieName,
  routing,
} from "@freight/i18n/routing";
import type { NextRequest } from "next/server";
import createMiddleware from "next-intl/middleware";
import { forwardAuth } from "./lib/auth-proxy";
import { hasPublicSessionCookie } from "./lib/session-cookie";

const localize = createMiddleware(routing);

export default async function proxy(request: NextRequest) {
  const guest = request.cookies.get(localeCookieName)?.value;
  let preferred = guest && isLocale(guest) ? guest : defaultLocale;
  let authenticated = false;
  if (hasPublicSessionCookie(request.cookies)) {
    try {
      // Cookie presence triggers a lookup; only the verified API can
      // establish account ownership. Locale is not an authorization decision.
      const result = await forwardAuth(
        new Request("http://localhost/api/auth/profile/locale", {
          headers: request.headers,
        }),
        "profile/locale",
      );
      if (result.ok) {
        preferred = profileLocaleInput.parse(await result.json()).locale;
        authenticated = true;
      }
    } catch {
      // Keep guest preference when the locale service is unavailable.
    }
  }

  request.cookies.set(localeCookieName, preferred);
  const response = localize(request);
  response.headers.set("cache-control", "private, no-store");
  // An old explicitly prefixed URL is redirected by next-intl. On the
  // canonical request the verified profile wins over the browser preference.
  if (authenticated && guest !== preferred) {
    response.cookies.set(localeCookieName, preferred, {
      path: "/",
      sameSite: "lax",
      maxAge: localeCookieMaxAge,
      secure: request.nextUrl.protocol === "https:",
    });
  }
  return response;
}

export const config = {
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
