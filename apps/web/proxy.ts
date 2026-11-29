import { isLocale } from "@freight/i18n";
import { routing } from "@freight/i18n/routing";
import { type NextRequest, NextResponse } from "next/server";
import createMiddleware from "next-intl/middleware";

const localize = createMiddleware(routing);

export default function proxy(request: NextRequest) {
  const segment = request.nextUrl.pathname.split("/")[1];
  // Explicit locale-prefixed links still canonicalize through next-intl.
  // Normal requests must keep a stable route tree when the cookie changes.
  const response =
    segment && isLocale(segment) ? localize(request) : NextResponse.next();
  response.headers.set("cache-control", "private, no-store");
  return response;
}

export const config = {
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
