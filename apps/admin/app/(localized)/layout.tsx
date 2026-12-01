import "../globals.css";

import { adminPreviewAllowed } from "@freight/auth/proxy-ip";
import { isLocale, messages } from "@freight/i18n";
import { parseTheme, SkipLink, themeCookie, UiProvider } from "@freight/ui";
import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Orvano",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "16x16 32x32 48x48" },
      { url: "/favicon.svg", sizes: "any", type: "image/svg+xml" },
    ],
  },
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

interface LayoutProps {
  children: ReactNode;
}

export default async function RootLayout({ children }: LayoutProps) {
  if (!adminPreviewAllowed(await headers(), process.env)) notFound();
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const theme = parseTheme((await cookies()).get(themeCookie)?.value);

  return (
    <html data-theme={theme} lang={locale}>
      <body>
        <UiProvider locale={locale}>
          <SkipLink label={messages[locale].common.skip} />
          {children}
        </UiProvider>
      </body>
    </html>
  );
}
