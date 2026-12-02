import { isLocale } from "@freight/i18n";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { AuthForm } from "../../../components/auth/auth-form";
import { redirectAuthenticatedGuest } from "../../../lib/cabinet-access";

export default async function Page() {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  await redirectAuthenticatedGuest();
  return <AuthForm mode="forgot" locale={locale} />;
}
