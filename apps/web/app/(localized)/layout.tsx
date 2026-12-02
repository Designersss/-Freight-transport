import "../globals.css";

import { isLocale, messages } from "@freight/i18n";
import { parseTheme, SkipLink, themeCookie, UiProvider } from "@freight/ui";
import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import type { ReactNode } from "react";
import { PwaRuntime } from "../../components/pwa-runtime";
import { WebHeader } from "../../components/web-header";
import { hasPublicSessionCookie } from "../../lib/session-cookie";

export const metadata: Metadata = {
  title: "Orvano",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "Orvano",
    statusBarStyle: "default",
  },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "16x16 32x32 48x48" },
      { url: "/favicon.svg", sizes: "any", type: "image/svg+xml" },
    ],
    apple: [
      { url: "/pwa/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#141414",
};

interface LayoutProps {
  children: ReactNode;
}

export default async function RootLayout({ children }: LayoutProps) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const browserCookies = await cookies();
  const theme = parseTheme(browserCookies.get(themeCookie)?.value);

  return (
    <html data-theme={theme} lang={locale}>
      <body>
        <UiProvider locale={locale}>
          <PwaRuntime locale={locale}>
            <SkipLink label={messages[locale].common.skip} />
            <WebHeader
              hideOnWorkspace
              initialTheme={theme}
              locale={locale}
              hasSessionCookie={hasPublicSessionCookie(browserCookies)}
            />
            {children}
          </PwaRuntime>
        </UiProvider>
      </body>
    </html>
  );
}
