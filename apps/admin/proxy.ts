import { profileLocaleInput } from "@freight/auth/contracts";
import { defaultLocale, isLocale } from "@freight/i18n";
import {
  localeCookieMaxAge,
  localeCookieName,
  routing,
} from "@freight/i18n/routing";
import type { NextRequest } from "next/server";
import createMiddleware from "next-intl/middleware";
import { forwardAdmin } from "./lib/admin-proxy";

const localize = createMiddleware(routing);

export default async function proxy(request: NextRequest) {
  const guest = request.cookies.get(localeCookieName)?.value;
  let preferred = guest && isLocale(guest) ? guest : defaultLocale;
  let authenticated = false;
  if (
    request.cookies.has("movaro-admin.session_token") ||
    request.cookies.has("__Secure-movaro-admin.session_token")
  ) {
    try {
      const result = await forwardAdmin(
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
      // The admin page and API retain their independent access checks.
    }
  }

  request.cookies.set(localeCookieName, preferred);
  const response = localize(request);
  response.headers.set("cache-control", "private, no-store");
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
