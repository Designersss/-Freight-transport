import { defaultLocale, isLocale } from "@freight/i18n";
import { localeCookieName, routing } from "@freight/i18n/routing";
import type { NextRequest } from "next/server";
import createMiddleware from "next-intl/middleware";

const localize = createMiddleware(routing);

export default function proxy(request: NextRequest) {
  const guest = request.cookies.get(localeCookieName)?.value;
  if (!guest || !isLocale(guest))
    request.cookies.set(localeCookieName, defaultLocale);
  const response = localize(request);
  response.headers.set("cache-control", "private, no-store");
  return response;
}

export const config = {
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
