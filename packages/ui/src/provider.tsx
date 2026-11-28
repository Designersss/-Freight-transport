"use client";

import { type Locale, messages } from "@freight/i18n";
import { NextIntlClientProvider } from "next-intl";
import { type ReactNode, useEffect } from "react";

interface UiProviderProps {
  children: ReactNode;
  locale: Locale;
}

export function UiProvider({ children, locale }: UiProviderProps) {
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  return (
    <NextIntlClientProvider
      locale={locale}
      messages={messages[locale]}
      timeZone="UTC"
    >
      {children}
    </NextIntlClientProvider>
  );
}
