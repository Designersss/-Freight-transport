import { isLocale } from "@freight/i18n";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import type { ReactNode } from "react";
import { SignupFlow } from "../../../components/auth/signup-flow";
import { redirectAuthenticatedGuest } from "../../../lib/cabinet-access";

export const metadata: Metadata = {
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default async function Layout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  await redirectAuthenticatedGuest();
  return <SignupFlow locale={locale}>{children}</SignupFlow>;
}
