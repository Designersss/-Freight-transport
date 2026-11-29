import { isLocale } from "@freight/i18n";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { SignupWizard } from "../../../../components/auth/signup-wizard";
import { redirectAuthenticatedGuest } from "../../../../lib/cabinet-access";

export const metadata: Metadata = {
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default async function Page() {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  await redirectAuthenticatedGuest();
  return <SignupWizard locale={locale} confirmEntry />;
}
